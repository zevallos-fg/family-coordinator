import { SupabaseError, UserClient } from "./supabase";
// Money as integer cents, parsed without float error; debt-name matching.
import {
  MoneyError,
  aprPercentToBps,
  dollarsToCents,
  formatBps,
  formatCents,
  isCalendarDate,
  matchDebts,
} from "./finance";
import { BuildError, bottleFeed, breastFeed, citations, diaper, growth } from "./baby";
import { SLEEP_LOCATIONS } from "../../../lib/baby/locations";
import { spanProblem, startProblem } from "../../../lib/baby/plausible";
// Settling (Yenny's sleep log): same validation and pattern math as /baby/sleep/patterns.
import {
  APPLIES_VALUES,
  METHOD_VALUES,
  MOOD_VALUES,
  PUT_DOWN_VALUES,
  SettleError,
  WORKED_VALUES,
  appliesLabel,
  byMethod,
  byNap,
  compareTrial,
  methodLabel,
  notePayload,
  sleepRows,
  sleepSettleFields,
  trialPayload,
  trialsFrom,
  trueSleepPayload,
} from "../../../lib/baby/settle";
import { helpLabel, helpOf, putHelp, removeHelp } from "../../../lib/baby/help";
// Shared with the app so an event booked in chat starts with exactly the same
// sourced checklist as one added on the Plan screen.
import { starterItems } from "../../../lib/plan/events";
import { addDate, eventEnd, workStatus, zonedDate, zonedInstant, type Block, type FamilyEvent, type Import } from "../../../lib/calendar/schedule";
import type { EventKind } from "../../../lib/plan/templates";
// The same published thresholds and warning signs the app shows on /care.
import { BP_ACTION, bpBand, checkInWarnings, parseBp, type CheckIn } from "../../../lib/care/rules";
// Food and movement: the same sourced breastfeeding targets and the same
// validation as /care.
import {
  CALORIE_GUIDANCE,
  NUTRIENTS,
  NutritionError,
  SEAFOOD,
  SUPPLEMENT_NOTE,
  WEEKLY_MINUTES,
  RA_GUIDANCE,
  cleanNutrients,
  dayTotals,
  exerciseGate,
  foodPayload,
  localDate,
  localDayBounds,
  minutesSince,
  movePayload,
  progress,
  targetsFor,
  type FoodPayload,
  type MovePayload,
  type Nutrients,
} from "../../../lib/care/nutrition";
// Dr. Lyon and Dr. Sims, quoted from their own pages, kept apart from the defaults.
import {
  AFTER_CLEARANCE,
  BEFORE_CLEARANCE,
  NOT_APPLIED,
  PER_MEAL_NOTES,
  PER_MEAL_PROTEIN,
  PROTEIN_METHODS,
  proteinByMeal,
} from "../../../lib/care/experts";

export class ToolError extends Error {}

const WRITTEN_BY = "claude_chat";

const SUBJECT_TYPES = ["kid", "adult", "caregiver", "household", "place", "vendor", "pet", "other"];
const CERTAINTIES = ["observed", "told", "inferred"];
const CORRECTION_TYPES = ["fact", "preference", "tone", "scope", "person", "timing"];

function str(args: Record<string, unknown>, key: string, required = true): string {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolError(`${key} is required`);
    return "";
  }
  if (typeof v !== "string") throw new ToolError(`${key} must be a string`);
  return v.trim();
}

function oneOf(args: Record<string, unknown>, key: string, allowed: string[]): string {
  const v = str(args, key);
  if (!allowed.includes(v)) {
    throw new ToolError(`${key} must be one of: ${allowed.join(", ")} (got "${v}")`);
  }
  return v;
}

/**
 * A caller-supplied timestamp, never defaulted.
 *
 * The column comment on memory_facts.observed_at is the reason: it records WHEN
 * THE FACT BECAME TRUE, not when it was typed. Substituting now() would destroy
 * the only timing signal the row carries, so a missing value is an error and the
 * model is told to go and ask rather than guess.
 */
function requiredTimestamp(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    throw new ToolError(
      `${key} is required and is deliberately not defaulted to now(). It records when ` +
        `the thing actually happened, which is information only the user has. Ask them ` +
        `for it rather than substituting the current time.`
    );
  }
  if (typeof v !== "string") throw new ToolError(`${key} must be an ISO-8601 string`);
  const parsed = Date.parse(v);
  if (Number.isNaN(parsed)) throw new ToolError(`${key} is not a valid ISO-8601 timestamp: "${v}"`);
  return new Date(parsed).toISOString();
}

function optionalTimestamp(args: Record<string, unknown>, key: string): string | null {
  const v = args[key];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") throw new ToolError(`${key} must be an ISO-8601 string`);
  const parsed = Date.parse(v);
  if (Number.isNaN(parsed)) throw new ToolError(`${key} is not a valid ISO-8601 timestamp: "${v}"`);
  return new Date(parsed).toISOString();
}

/** Resolve a person's name to a user id inside the caller's family, or fail loudly. */
async function resolveFamilyUser(db: UserClient, name: string): Promise<string> {
  // users RLS already limits this to people sharing a family with the caller.
  const people = await db.select<{ id: string; full_name: string | null }>(
    "users",
    "select=id,full_name"
  );
  const wanted = name.trim().toLowerCase();
  const hits = people.filter((p) => (p.full_name ?? "").trim().toLowerCase() === wanted);
  if (hits.length === 1) return hits[0].id;

  const known = people.map((p) => p.full_name).filter(Boolean).join(", ") || "(nobody visible)";
  if (hits.length === 0) {
    throw new ToolError(`no family member named "${name}". Known members: ${known}`);
  }
  throw new ToolError(`"${name}" matches more than one family member`);
}

/** Resolve a child's name inside the caller's family, or fail loudly with the names that exist. */
async function resolveKid(
  db: UserClient,
  familyId: string,
  name: string
): Promise<{ id: string; name: string; birth_date: string | null }> {
  const kids = await db.select<{ id: string; name: string; birth_date: string | null }>(
    "kids",
    `select=id,name,birth_date&family_id=eq.${familyId}`
  );
  const wanted = name.trim().toLowerCase();
  const hits = kids.filter((k) => k.name.trim().toLowerCase() === wanted);
  if (hits.length === 1) return hits[0];
  const known = kids.map((k) => k.name).join(", ") || "(no children recorded)";
  throw new ToolError(
    hits.length === 0 ? `no child named "${name}". Children: ${known}` : `"${name}" matches more than one child`
  );
}

/** A family member by first or full name, case-insensitive. */
async function resolvePerson(db: UserClient, name: string): Promise<{ id: string; name: string }> {
  const people = await db.select<{ id: string; full_name: string | null }>("users", "select=id,full_name");
  const wanted = name.trim().toLowerCase();
  const full = people.filter((p) => (p.full_name ?? "").trim().toLowerCase() === wanted);
  const firstName = people.filter((p) => (p.full_name ?? "").trim().toLowerCase().split(/\s+/)[0] === wanted);
  const hits = full.length ? full : firstName;
  if (hits.length === 1) return { id: hits[0].id, name: hits[0].full_name ?? name };
  const known = people.map((p) => p.full_name).filter(Boolean).join(", ") || "(nobody visible)";
  throw new ToolError(hits.length ? `"${name}" matches more than one person` : `no family member named "${name}". Known: ${known}`);
}

/** Builders throw BuildError for bad input; the model should see it as a tool error it can fix. */
function build<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof BuildError) throw new ToolError(e.message);
    throw e;
  }
}

const KID = { type: "string", description: "The child's first name, e.g. 'Evaluna'." };
const WHEN = (what: string) => ({
  type: "string",
  description: `ISO-8601 with offset. ${what} Required; ask if the user did not say. "Just now" means the current time.`,
});

export const TOOL_DEFINITIONS = [
  {
    name: "remember_fact",
    description:
      "Record something that is true about a person, place or the household. " +
      "observed_at must be when the fact became true, not now.",
    inputSchema: {
      type: "object",
      properties: {
        subject_type: { type: "string", enum: SUBJECT_TYPES },
        subject_label: { type: "string", description: "Who or what this is about, e.g. 'Mateo'" },
        fact_key: { type: "string", description: "Short stable key, e.g. 'shoe_size'" },
        fact_value: { type: "string" },
        observed_at: {
          type: "string",
          description:
            "ISO-8601. When the fact became true. Required; ask the user, never assume now.",
        },
        certainty: { type: "string", enum: CERTAINTIES },
        note: { type: "string" },
      },
      required: [
        "subject_type",
        "subject_label",
        "fact_key",
        "fact_value",
        "observed_at",
        "certainty",
      ],
    },
  },
  {
    name: "remember_decision",
    description: "Record a decision the family made. decided_at must be when it was decided.",
    inputSchema: {
      type: "object",
      properties: {
        decision: { type: "string" },
        context: { type: "string" },
        decided_at: { type: "string", description: "ISO-8601. Required; when it was decided." },
        due_at: { type: "string", description: "ISO-8601, optional." },
        owner: { type: "string", description: "Full name of the family member who owns it." },
      },
      required: ["decision", "decided_at"],
    },
  },
  {
    name: "define_term",
    description: "Define a household term so it is not misread later.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string" },
        means: { type: "string" },
        never_assume: { type: "string", description: "The failure mode in words." },
        why_it_matters: { type: "string" },
      },
      required: ["term", "means"],
    },
  },
  {
    name: "record_correction",
    description:
      "Record that something believed was wrong. occurred_at is when the correction happened.",
    inputSchema: {
      type: "object",
      properties: {
        what_was_said: { type: "string" },
        what_is_true: { type: "string" },
        correction_type: { type: "string", enum: CORRECTION_TYPES },
        occurred_at: { type: "string", description: "ISO-8601. Required." },
      },
      required: ["what_was_said", "what_is_true", "correction_type", "occurred_at"],
    },
  },
  {
    name: "recall",
    description: "Search the family's memory: facts, decisions, terms and corrections.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "remember_task",
    description:
      "Record a one-off thing that has to be done by a date. Use this when there " +
      "is a date; use remember_decision when the family has settled on something " +
      "but nothing is scheduled. 'Book the dentist by Friday' is a task; " +
      "'we're switching Mateo to the later nap' is a decision.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The thing to be done, in a few words." },
        description: { type: "string", description: "Anything needed to actually do it." },
        due_at: {
          type: "string",
          description:
            "ISO-8601. When it is due. Required — a task without a date is a decision.",
        },
        owner: { type: "string", description: "Full name of the family member who owns it." },
        remind_at: {
          type: "string",
          description:
            "ISO-8601, optional. When to send a phone notification. Only when the user asked to be reminded at a time.",
        },
      },
      required: ["title", "due_at"],
    },
  },
  {
    name: "whats_due",
    description: "Everything currently due for the family: chores, tasks and dated decisions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "add_grocery",
    description: "Add an item to the family's grocery list.",
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string" },
        quantity: { type: "string", description: "Free text, e.g. '2 boxes'." },
        store: { type: "string", description: "Existing store name. Omit if unknown." },
      },
      required: ["item"],
    },
  },
  {
    name: "add_chore",
    description: "Add a recurring household chore.",
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string" },
        cadence_days: { type: "integer", minimum: 1, description: "Repeat interval in days." },
      },
      required: ["item", "cadence_days"],
    },
  },
  {
    name: "mark_done",
    description:
      "Tick off something on the family's list when someone says it is done: a chore " +
      "(schedules the next one), a task, or a dated decision. The same action as tapping " +
      "it on the Now screen. Name it with `item` (matched against what is due, e.g. " +
      "'R2D2 dirty water') or pass `id` (source_id from whats_due). If more than one " +
      "thing matches, nothing is changed and the matches are returned — ask which.",
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string", description: "Words from the item's name, e.g. 'dirty water'." },
        id: { type: "string", description: "source_id from whats_due. Use instead of item when known." },
        done_at: {
          type: "string",
          description:
            "ISO-8601 with offset. When it was actually done — a chore's next due date counts " +
            "from this. 'Done!' in the moment means the time they said it.",
        },
      },
      required: ["done_at"],
    },
  },
  {
    name: "finance_brief",
    description:
      "The household's money picture in one read: total debt now and its change vs last month, " +
      "the top 3 debts to pay off (highest APR first), bills due in the next 14 days with paid/unpaid, " +
      "this month's spending vs limit per budget group, and check flags (stale bank feeds, unmatched " +
      "pension pass-through transfers). Call this before answering any question about debt, bills or " +
      "the budget. Every number is computed by the database; report them as given, do not recompute them.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "log_debt_balance",
    description:
      "Record a debt's balance on a date (a manual snapshot), e.g. from a statement. Name the debt " +
      "as the family calls it; if it matches no debt or more than one, nothing is saved and the " +
      "candidates are returned — ask which. Optionally update the debt's APR at the same time.",
    inputSchema: {
      type: "object",
      properties: {
        debt: { type: "string", description: "The debt's name, e.g. 'Cap One-Venture' or 'LendingClub'." },
        balance: {
          type: "number",
          description: "The balance owed, in dollars, e.g. 4210.37. 0 when paid off. Never negative.",
        },
        as_of: {
          type: "string",
          description:
            "YYYY-MM-DD. The date the balance is as of (the statement date, or the day they looked). " +
            "Required; ask if the user did not say. Never assume today.",
        },
        apr_percent: { type: "number", description: "Optional. The APR in percent, e.g. 24.99. Updates the debt." },
      },
      required: ["debt", "balance", "as_of"],
    },
  },
  {
    name: "add_bill",
    description:
      "Add a recurring bill (a monthly obligation with a due day) so it shows in bills due. " +
      "If an active bill with the same name exists, nothing is added and it is returned.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "e.g. 'FPL', 'Rent', 'Cap One-Venture minimum'." },
        owner_label: { type: "string", description: "Whose bill it is, e.g. 'Fernando' or 'Yenny'." },
        due_day: { type: "integer", minimum: 1, maximum: 31, description: "Day of the month it is due, 1-31." },
        amount: { type: "number", description: "Optional. Expected amount in dollars. Omit when it varies." },
        autopay: { type: "boolean", description: "True when it is paid automatically. Default false." },
        match_text: {
          type: "string",
          description: "Optional. Text that identifies the payment in bank transactions, e.g. 'FPL DIRECT'.",
        },
      },
      required: ["name", "owner_label", "due_day"],
    },
  },
  {
    name: "budget_categories",
    description:
      "The household's budget categories: each one's key, name, monthly limit, spent so far this month and what's left, plus the " +
      "categories kept out of the budget (transfers, income, ignored). Use the names exactly when filing transactions or adding rules.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "find_transactions",
    description:
      "Search the family's bank and card transactions. Filter by text in the description (e.g. 'amazon'), date range, category " +
      "(name or key), only ones that still need a category, or amount range. Newest first, up to 200. Amounts: positive is money " +
      "out, negative is money in. Each row has an id to pass to file_transactions.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Words in the bank description, e.g. 'amazon', 'zelle renato'. Commas mean either: 'amazon,amzn'." },
        from: { type: "string", description: "YYYY-MM-DD, inclusive." },
        to: { type: "string", description: "YYYY-MM-DD, inclusive." },
        category: { type: "string", description: "A category name or key from budget_categories." },
        needs_category: { type: "boolean", description: "Only transactions not filed yet." },
        min_amount: { type: "number", description: "Dollars, money out; e.g. 50." },
        max_amount: { type: "number", description: "Dollars, money out." },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: "file_transactions",
    description:
      "Put transactions in budget categories, as a person would in the app (a manual choice rules never override). Give up to 200 " +
      "items of {id, category}, ids from find_transactions, category by name or key from budget_categories. 'Ignored' takes a " +
      "transaction out of the budget and cash flow. Reports how many were filed and which failed, with why.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: 200,
          items: {
            type: "object",
            properties: { id: { type: "string" }, category: { type: "string" }, note: { type: "string" } },
            required: ["id", "category"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "add_money_rule",
    description:
      "Teach the app to file a merchant automatically from now on: transactions whose bank description contains match_text go to " +
      "the category. Optional amount makes it exact (e.g. VENMO at 86.97 is AT&T). Runs the rules over unfiled and rule-filed " +
      "transactions straight away; never overrides a person's choice.",
    inputSchema: {
      type: "object",
      properties: {
        match_text: { type: "string", description: "Text from the bank description, e.g. 'COTERIE'. Spacing doesn't matter." },
        category: { type: "string" },
        amount: { type: "number", description: "Dollars; only this exact amount matches." },
        note: { type: "string" },
      },
      required: ["match_text", "category"],
    },
  },
  {
    name: "add_budget_category",
    description:
      "Add a budget category (e.g. 'Christmas 2026') or change a category's monthly limit. Give the name; give monthly_limit in " +
      "dollars to set or change the limit, or 0 for none. An existing name is updated, not duplicated.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        monthly_limit: { type: "number", description: "Dollars per month." },
      },
      required: ["name"],
    },
  },
  {
    name: "baby_log",
    description:
      "A child's raw log over the last N days (default 7, up to 31): every sleep, settling attempt, feed, diaper, note, medicine " +
      "dose and growth entry, oldest first, with local start and end times, minutes, and the details recorded. Use it when the " +
      "summary in sleep_patterns isn't enough, e.g. to study how feeds, awake windows and settling relate night by night. Report " +
      "what the log shows and how much data it covers; these are observations, not medical advice.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        days: { type: "integer", minimum: 1, maximum: 31 },
        kinds: {
          type: "array",
          items: { type: "string", enum: ["sleep", "settle", "feed", "diaper", "note", "medicine", "growth"] },
          description: "Only these kinds; default all.",
        },
      },
      required: ["kid"],
    },
  },
  {
    name: "save_purchases",
    description:
      "Save items bought online (Amazon first) from order, shipping and delivery emails, each with the date its return window " +
      "closes. Use the return-by date the email or order page states; if none is stated, use 30 days after delivery (or after " +
      "the order date if not delivered yet) and set return_by_estimated true. The same item from the same order updates the " +
      "existing row (e.g. a delivery date arriving later). Optionally give category (a budget category name) and the matching " +
      "transaction_id from find_transactions. Up to 100 items.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: 100,
          items: {
            type: "object",
            properties: {
              merchant: { type: "string", description: "Defaults to Amazon." },
              order_number: { type: "string" },
              item: { type: "string", description: "Short item name." },
              amount: { type: "number", description: "Dollars, the item's price incl. tax if known." },
              ordered_on: { type: "string", description: "YYYY-MM-DD" },
              delivered_on: { type: "string", description: "YYYY-MM-DD" },
              return_by: { type: "string", description: "YYYY-MM-DD" },
              return_by_estimated: { type: "boolean" },
              category: { type: "string" },
              transaction_id: { type: "string" },
              note: { type: "string" },
            },
            required: ["item"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "returns_due",
    description:
      "Items whose return window is still open (or being returned), soonest first, with days left and money at stake; also any " +
      "that closed in the last 7 days. Use it for 'what can we still return?' and to remind before a window shuts.",
    inputSchema: { type: "object", properties: { within_days: { type: "integer", minimum: 1, maximum: 120, description: "Default 30." } } },
  },
  {
    name: "update_purchase",
    description: "Change an item's status: open, returning (sent back), returned, refunded, kept. Give its id from returns_due.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["open", "returning", "returned", "refunded", "kept"] },
        note: { type: "string" },
      },
      required: ["id", "status"],
    },
  },
  {
    name: "wiki_index",
    description:
      "The family wiki: every page (goals, habits, routines, preferences, people, principles, plans, topics) with its title, kind, " +
      "when it last changed, and the pages it links to and from. Read this at the start of any conversation where knowing the " +
      "family's goals, habits or preferences would change your answer, then wiki_read the pages that matter.",
    inputSchema: { type: "object", properties: { kind: { type: "string" } } },
  },
  {
    name: "wiki_read",
    description:
      "Read wiki pages in full: by slug (one or several), or by searching titles and text. Returns each page's Markdown, version, " +
      "who wrote it and when, and the pages linking to it.",
    inputSchema: {
      type: "object",
      properties: {
        slugs: { type: "array", items: { type: "string" }, maxItems: 10 },
        query: { type: "string" },
      },
    },
  },
  {
    name: "wiki_write",
    description:
      "Create or update a wiki page. Write the WHOLE page in Markdown (read it first with wiki_read when it exists); it becomes " +
      "the new version and the old one is kept. Link related pages with [[slug]]. Use it for what should shape future answers: " +
      "goals with targets and dates, habits being built or broken, routines, preferences, how a person likes things done, and " +
      "lessons learned. Keep facts that change often (balances, sizes) in their own tools, and only reference them here. " +
      "status 'retired' keeps a page's history but drops it from the active set.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "lowercase-with-dashes, e.g. 'goal-q1-2027-debt'." },
        title: { type: "string" },
        kind: { type: "string", enum: ["goal", "habit", "routine", "preference", "person", "principle", "plan", "topic"] },
        body: { type: "string", description: "The whole page, Markdown." },
        change_note: { type: "string", description: "One line: what changed and why." },
        status: { type: "string", enum: ["active", "retired"] },
      },
      required: ["slug", "title", "kind", "body"],
    },
  },
  {
    name: "family_brief",
    description:
      "The family's current state in one read: each child's age, last-24h feeds/diapers/sleep, " +
      "last feed and diaper times, growth history, medicines with next dose due, the next " +
      "checkups and milestone checklists by age, everything due this week, and recently saved " +
      "evidence. Call this before answering any question about how a child is doing or what is " +
      "coming up. All numbers are computed by the database; report them, do not recompute them.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "log_feed",
    description:
      "Record a feed in the baby log (not in memory). Breast: give left_minutes and/or " +
      "right_minutes and which side came first; total is Left + Right. Bottle: give " +
      "bottle_amount and bottle_unit (ml, oz or g).",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        started_at: WHEN("When the feed started."),
        method: { type: "string", enum: ["breast", "bottle"] },
        left_minutes: { type: "number" },
        right_minutes: { type: "number" },
        first_side: { type: "string", enum: ["L", "R"] },
        bottle_amount: { type: "number" },
        bottle_unit: { type: "string", enum: ["ml", "oz", "g"] },
        contents: { type: "string", description: "Bottle contents, e.g. 'Breast Milk', 'Formula'." },
        note: { type: "string" },
      },
      required: ["kid", "started_at", "method"],
    },
  },
  {
    name: "log_diaper",
    description: "Record a diaper change in the baby log.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        at: WHEN("When it was changed."),
        contents: { type: "string", enum: ["pee", "poo", "mixed", "dry"] },
        pee_size: { type: "string", enum: ["little", "medium", "big"] },
        poo_size: { type: "string", enum: ["little", "medium", "big"] },
        consistency: { type: "string", description: "Only if the user said, e.g. 'loose', 'solid'." },
        rash: { type: "boolean" },
        note: { type: "string" },
      },
      required: ["kid", "at", "contents"],
    },
  },
  {
    name: "log_sleep",
    description: "Record a sleep in the baby log. Omit ended_at only if the child is asleep right now.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        started_at: WHEN("When the sleep started."),
        ended_at: { type: "string", description: "ISO-8601. When they woke. Omit if still asleep." },
        location: { type: "string", enum: SLEEP_LOCATIONS, description: "Where they slept, if said. 'co-sleep' = with a parent." },
        settle_started_at: {
          type: "string",
          description: "ISO-8601. When settling began (started trying to put them down). started_at is when they actually fell asleep.",
        },
        tried: { type: "array", items: { type: "string", enum: METHOD_VALUES }, description: "Everything tried to settle them, in order." },
        worked: { type: "string", enum: WORKED_VALUES, description: "What finally worked, only if they said. 'own' = fell asleep on their own with no help: never assume it. 'unknown' = they don't know." },
        mood: { type: "string", enum: MOOD_VALUES, description: "How they went down." },
        put_down: { type: "string", enum: PUT_DOWN_VALUES, description: "How they were when laid down: asleep, drowsy or awake." },
        note: { type: "string" },
      },
      required: ["kid", "started_at"],
    },
  },
  {
    name: "log_night_help",
    description:
      "Record that a parent helped the child back to sleep in the middle of a sleep ('10:30, I rocked her'). It goes inside the " +
      "sleep that covers that time, running or finished; the sleep is not ended or split. Leave back_asleep_at out if they " +
      "didn't say: never guess it. Calling again with the same `at` corrects that entry, keeping what you leave out; " +
      "remove: true deletes it.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        at: WHEN("When the child needed help."),
        did: { type: "string", enum: METHOD_VALUES, description: "What was done, if said. breastfeed = fed." },
        back_asleep_at: { type: "string", description: "ISO-8601. When they were asleep again, only if said." },
        remove: { type: "boolean" },
      },
      required: ["kid", "at"],
    },
  },
  {
    name: "log_settle_attempt",
    description:
      "Record a settling attempt that was stopped without sleep (they didn't go down). Successful settling goes on log_sleep " +
      "(settle_started_at, tried, worked, mood) instead.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        started_at: WHEN("When settling began."),
        ended_at: { type: "string", description: "ISO-8601. When they stopped trying." },
        tried: { type: "array", items: { type: "string", enum: METHOD_VALUES } },
        mood: { type: "string", enum: MOOD_VALUES },
      },
      required: ["kid", "started_at", "ended_at"],
    },
  },
  {
    name: "add_sleep_trial",
    description:
      "Start a sleep trial: something the parents decided to try, e.g. 'crib for the first nap', 'swaddle, put down asleep'. " +
      "sleep_patterns then compares the sleeps it applies to against the week before it started. Log each night's or nap's " +
      "observations with add_sleep_note.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        title: { type: "string", description: "What they're trying, in their words." },
        applies_to: { type: "string", enum: APPLIES_VALUES, description: "nap1 = first nap, naps, bedtime = night, all." },
        details: { type: "string" },
        started_on: { type: "string", description: "YYYY-MM-DD; defaults to today." },
      },
      required: ["kid", "title"],
    },
  },
  {
    name: "end_sleep_trial",
    description: "Stop a sleep trial (they're no longer trying it). Give its id from sleep_patterns.",
    inputSchema: { type: "object", properties: { kid: KID, trial_id: { type: "string" } }, required: ["kid", "trial_id"] },
  },
  {
    name: "add_sleep_note",
    description:
      "Add a sleep note in the parent's words, e.g. 'today: swaddled, put in crib asleep for nap 1, woke after 20 min'. " +
      "Attach it to a trial with trial_id when it's about one.",
    inputSchema: {
      type: "object",
      properties: { kid: KID, text: { type: "string" }, trial_id: { type: "string" }, at: { type: "string", description: "ISO-8601; defaults to now." } },
      required: ["kid", "text"],
    },
  },
  {
    name: "sleep_patterns",
    description:
      "A child's settling and nap patterns over the last N days (default 14): each sleep with its nap number (Nap 1 = first " +
      "sleep starting 7am-7pm), awake window before (from the last wake to the start of settling), minutes to settle, length, " +
      "what was tried and what worked, and mood; medians by nap and by method; stopped attempts; and the family's own " +
      "reference notes (e.g. from Leo's sleep plan). Read this before answering any question about naps, settling or " +
      "sleep associations. Describe what the log shows and how much data it rests on; these are observations, not advice.",
    inputSchema: {
      type: "object",
      properties: { kid: KID, days: { type: "integer", minimum: 1, maximum: 60 } },
      required: ["kid"],
    },
  },
  {
    name: "log_growth",
    description:
      "Record a weight/length/head measurement in the baby log's Growth (US units). Use this — " +
      "not remember_fact — for any weight or measurement of a child.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        measured_at: WHEN("When it was measured."),
        weight_lb: { type: "number" },
        weight_oz: { type: "number", description: "0 to 15.9" },
        length_in: { type: "number" },
        head_in: { type: "number" },
        note: { type: "string", description: "e.g. 'at the pediatrician'." },
      },
      required: ["kid", "measured_at"],
    },
  },
  {
    name: "add_medication",
    description:
      "Start tracking a medicine or supplement for a child. dose is exactly as on the label or as " +
      "the pediatrician said — never calculate or suggest a dose. every_hours only if a fixed interval was given.",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        name: { type: "string" },
        dose: { type: "string", description: "As written on the label or by the pediatrician." },
        every_hours: { type: "number" },
        notes: { type: "string" },
      },
      required: ["kid", "name"],
    },
  },
  {
    name: "log_medicine_dose",
    description: "Record that a tracked medicine was given. The medicine must exist (add_medication).",
    inputSchema: {
      type: "object",
      properties: {
        kid: KID,
        medicine: { type: "string", description: "Name as tracked." },
        given_at: WHEN("When it was given."),
        note: { type: "string" },
      },
      required: ["kid", "medicine", "given_at"],
    },
  },
  {
    name: "save_evidence",
    description:
      "Save a researched answer with its sources so it is not asked again. Citations are " +
      "required (title + https url, pmid when from PubMed). General information only — never a " +
      "diagnosis or a reading of this child's numbers; say what to ask the pediatrician instead.",
    inputSchema: {
      type: "object",
      properties: {
        kid: { type: "string", description: "Optional: the child it is about." },
        event_id: { type: "string", description: "Optional: the event (from list_events) this was researched for; it then shows on that event." },
        source_id: { type: "string", description: "Optional: the shared link (from save_source) the question came from." },
        question: { type: "string" },
        answer: { type: "string", description: "A short plain-language summary of what the sources say." },
        citations: {
          type: "array",
          items: {
            type: "object",
            properties: { title: { type: "string" }, url: { type: "string" }, pmid: { type: "string" } },
            required: ["title", "url"],
          },
        },
      },
      required: ["question", "answer", "citations"],
    },
  },
  {
    name: "find_evidence",
    description: "Search answers saved earlier with save_evidence. Check here before researching again.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "add_event",
    description:
      "Book something with a date on the family's Plan: a checkup, a school meeting, an activity. " +
      "A doctor visit or school meeting starts with a sourced prep checklist (questions to ask, " +
      "things to bring) chosen by the child's age on the day. starts_at must include the time and " +
      "the family's UTC offset, e.g. 2026-10-07T14:40:00-04:00. Ask for the date and time rather than guessing.",
    inputSchema: {
      type: "object",
      properties: {
        kid: { type: "string", description: "Optional: the child it is for." },
        title: { type: "string", description: "e.g. '1-month checkup', 'Parent-teacher meeting'" },
        kind: { type: "string", enum: ["medical", "school", "activity", "family", "other"] },
        starts_at: { type: "string", description: "ISO-8601 with offset." },
        ends_at: { type: "string", description: "Optional end, ISO-8601 with offset. Without it the event counts as an hour." },
        location: { type: "string" },
        with: { type: "string", description: "Doctor, clinic or teacher." },
        notes: { type: "string" },
      },
      required: ["title", "kind", "starts_at"],
    },
  },
  {
    name: "add_event_item",
    description:
      "Add to an event's prep or follow-up: a question to ask, something to bring or do, or (after) a " +
      "decision or follow-up. When it comes from research, include source_title and an https source_url. " +
      "Questions only — never a diagnosis or a reading of the child's numbers.",
    inputSchema: {
      type: "object",
      properties: {
        event_id: { type: "string" },
        kind: { type: "string", enum: ["question", "bring", "prep", "decision"] },
        text: { type: "string" },
        detail: { type: "string", description: "Why it's on the list, in a sentence." },
        source_title: { type: "string" },
        source_url: { type: "string" },
      },
      required: ["event_id", "kind", "text"],
    },
  },
  {
    name: "list_events",
    description:
      "The family's booked events with their checklists — questions (and answers written at the visit), " +
      "things to bring, decisions. Use it to prep for a visit or to follow up after one.",
    inputSchema: {
      type: "object",
      properties: {
        kid: { type: "string", description: "Optional: only this child's events." },
        include_past: { type: "boolean", description: "Also include the last 60 days." },
      },
    },
  },
  {
    name: "family_schedule",
    description:
      "The family calendar for a stretch of days: booked kids'/family events, events synced from their personal " +
      "Google calendars, and each parent's work time (busy-only). For every family event it says, per parent, " +
      "whether their work calendar already holds it, clashes with a meeting, or doesn't have it yet ('add_to_work'). " +
      "Use it for 'what's our week', 'do we clash', 'what do I need to put on my work calendar'. Kid events are " +
      "added to the work calendar by hand: give the person the event and its link, never invent a work meeting.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Optional YYYY-MM-DD; default today in the family's zone." },
        days: { type: "integer", description: "Optional, 1-31; default 7." },
      },
    },
  },
  {
    name: "add_schedule_blocks",
    description:
      "Store one person's outside calendar for a date range, replacing what was stored for that person, source and " +
      "range. source 'google': events read from their personal Google calendar (via the Google Calendar connector " +
      "or the phone's calendar); label and calendar name are kept. source 'work_photo': times read from a photo or " +
      "screenshot of a WORK calendar; busy only, titles are dropped and never stored. source 'manual': typed in. " +
      "from/to are ISO-8601 with offset and must cover every block (use whole days: midnight to midnight). " +
      "Days in the range with no blocks are recorded as read and empty. To sync Google: read both parents' " +
      "calendars for the range, then call this once per person.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string", description: "First or full name, e.g. 'Yenny'." },
        source: { type: "string", enum: ["google", "work_photo", "manual"] },
        from: { type: "string", description: "Range start, ISO-8601 with offset." },
        to: { type: "string", description: "Range end, ISO-8601 with offset. At most 62 days after from." },
        blocks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              starts_at: { type: "string" },
              ends_at: { type: "string" },
              all_day: { type: "boolean" },
              kind: { type: "string", enum: ["busy", "family_hold", "event"], description: "work_photo: busy or family_hold. google: event." },
              label: { type: "string", description: "google/manual only." },
              calendar: { type: "string", description: "google only: which calendar, e.g. 'Family'." },
              external_id: { type: "string", description: "google only: the event id, so a re-sync doesn't duplicate." },
            },
            required: ["starts_at", "ends_at"],
          },
        },
      },
      required: ["person", "source", "from", "to", "blocks"],
    },
  },
  {
    name: "save_source",
    description:
      "Record a link someone in the family shared (Instagram reel, TikTok, YouTube, web page) with what was read from it: " +
      "caption, transcript, how it was read, credits spent. Call it before saving what the link is about, and pass the " +
      "returned source_id to save_recipe / save_idea / log_kid_moment / save_evidence. Returns credits_used_total (Firecrawl credits " +
      "spent on intake so far). If the link was already shared, " +
      "it returns the earlier record (repeat: true) and fills in only what was missing, so a transcript is never paid for twice. " +
      "Never put anything about the children in a call to an outside service; this tool stores, it doesn't fetch.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The link as shared. Tracking parameters are removed before saving." },
        title: { type: "string" },
        author: { type: "string", description: "Creator or site, e.g. '@kem_glitch'." },
        caption: { type: "string" },
        transcript: { type: "string" },
        extraction_path: { type: "string", enum: ["caption", "oriane", "whisper", "page", "told"] },
        language: { type: "string", description: "e.g. 'es', 'en'." },
        duration_s: { type: "integer" },
        credits_spent: { type: "integer", description: "Firecrawl credits this read cost (65 for an Oriane hit, 0 on a miss)." },
        weak_points: { type: "string", description: "What's wrong or unverified in it, in a line or two." },
      },
      required: ["url"],
    },
  },
  {
    name: "pending_sources",
    description:
      "Shared videos (Instagram, TikTok, YouTube) saved without a transcript — usually because the computer's browser " +
      "wasn't reachable, so only the caption was read. Oldest first. Fill each one (Whisper plus any on-screen text) and " +
      "call save_source again with the same url and extraction_path 'whisper'; it fills in only what was missing. A video " +
      "with no speech: save transcript 'On screen: …' or '(no speech)' so it stops showing here. Read only.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", description: "Default 20, max 50." } } },
  },
  {
    name: "save_recipe",
    description:
      "Save a recipe to the family's recipes (it then shows on the Meals screen and in recall). Take it from the recipe " +
      "itself — the page or the reel's own words — never invent amounts. If a recipe with the same title or link exists, " +
      "it's returned instead of duplicated.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        source_id: { type: "string", description: "From save_source." },
        source_url: { type: "string" },
        description: { type: "string" },
        ingredients: { type: "array", items: { type: "string" }, description: "One line each, as written, e.g. '2 cups rice'." },
        steps: { type: "array", items: { type: "string" } },
        prep_time_min: { type: "integer" },
        cook_time_min: { type: "integer" },
        servings: { type: "integer" },
        cuisine: { type: "string" },
        tags: { type: "array", items: { type: "string" }, description: "e.g. 'toddler', 'quick', 'batch'." },
        notes: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "save_idea",
    description:
      "Keep something to try that isn't booked: a trip, an activity, a place, a gift, a purchase, a parenting approach, " +
      "a home project. Call recall first; if it's already saved, say so instead. When it gets booked, use update_idea with the event id.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["trip", "activity", "place", "gift", "purchase", "parenting", "home", "other"] },
        title: { type: "string" },
        summary: { type: "string", description: "What it is and why it's interesting, a few lines." },
        kid: { type: "string", description: "Optional: the child it's for." },
        source_id: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        details: { type: "object", description: "Anything structured: price, address, best season, age range, link." },
      },
      required: ["kind", "title"],
    },
  },
  {
    name: "update_idea",
    description: "Change an idea's status: planned (with the event id from add_event), done, dropped, or back to saved.",
    inputSchema: {
      type: "object",
      properties: {
        idea_id: { type: "string" },
        status: { type: "string", enum: ["saved", "planned", "done", "dropped"] },
        event_id: { type: "string", description: "When planned: the family event it became." },
      },
      required: ["idea_id", "status"],
    },
  },
  {
    name: "list_ideas",
    description: "The family's saved ideas, newest first, optionally by kind or status (default: saved and planned).",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["trip", "activity", "place", "gift", "purchase", "parenting", "home", "other"] },
        status: { type: "string", enum: ["saved", "planned", "done", "dropped"] },
      },
    },
  },
  {
    name: "log_kid_moment",
    description:
      "Record something a child did or a parent noticed: kind 'moment' (an everyday thing: first time on the slide, a new word), " +
      "'milestone' (a developmental milestone), or 'insight' (what a parent noticed works or doesn't: 'calms down faster with " +
      "the white noise on'). observed_at is when it happened, never now unless it just happened; ask if unclear. " +
      "Record what was said — never a diagnosis or a judgment of the child's development.",
    inputSchema: {
      type: "object",
      properties: {
        kid: { type: "string" },
        kind: { type: "string", enum: ["moment", "milestone", "insight"] },
        note: { type: "string", description: "In the parent's words." },
        area: {
          type: "string",
          enum: ["motor_gross", "motor_fine", "language_speech", "cognitive", "social_emotional", "self_care", "physical_growth", "creative", "general"],
          description: "Optional; default general.",
        },
        observed_at: { type: "string", description: "ISO-8601 with offset." },
        source_id: { type: "string" },
      },
      required: ["kid", "kind", "note", "observed_at"],
    },
  },
  {
    name: "inbox_pending",
    description:
      "Links and questions the family added in the app for Claude to handle (oldest first), with who asked. " +
      "Handle each, then call answer_inbox so the answer shows in the app for the person who asked.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", description: "Default 10, max 25." } } },
  },
  {
    name: "answer_inbox",
    description:
      "Write the answer to an inbox item from inbox_pending; it shows in the app for whoever asked. Plain language, a few lines: " +
      "what you found, what you saved and where, anything that needs their yes. status 'failed' with a reason when it couldn't be done.",
    inputSchema: {
      type: "object",
      properties: {
        capture_id: { type: "string" },
        answer: { type: "string" },
        status: { type: "string", enum: ["answered", "failed"] },
      },
      required: ["capture_id", "answer"],
    },
  },
  {
    name: "draft_email",
    description:
      "Propose an email for a person to approve. It is NOT sent: it waits in the Family app under 'Waiting for your OK' " +
      "until Fernando or Yenny taps Approve there. Claude can never approve an email. Use it for anything that would go " +
      "to someone outside the family (a return request, a question to a school, a reply). In chat, show the person the " +
      "full draft (to, subject, body) and say it's waiting for their OK in the app.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Email addresses." },
        cc: { type: "array", items: { type: "string" } },
        subject: { type: "string" },
        body: { type: "string", description: "Plain text, in the sender's voice, signed with their name." },
        why: { type: "string", description: "One line on why this email, e.g. 'Coterie return: 30-day window ends Dec 14'." },
        send_from: { type: "string", enum: ["fernando", "yenny"], description: "Whose Gmail it goes out from. Only Fernando's is connected today." },
        reply_to_thread: { type: "string", description: "Optional Gmail thread id to reply in." },
        capture_id: { type: "string", description: "Optional: the inbox item this answers." },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "emails_to_send",
    description:
      "Emails a person has approved in the app and that haven't been sent yet. Send each one EXACTLY as stored (to, cc, " +
      "subject, body) with the Gmail connector's send_message, then call mark_email_sent with the Gmail message id. Never " +
      "send anything that isn't in this list.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "mark_email_sent",
    description: "Record that an approved email was sent, with the Gmail message id. Refused for an email that wasn't approved.",
    inputSchema: {
      type: "object",
      properties: { draft_id: { type: "string" }, gmail_message_id: { type: "string" } },
      required: ["draft_id", "gmail_message_id"],
    },
  },
  {
    name: "care_status",
    description:
      "A grown-up's recovery picture (e.g. Yenny after the birth): days since birth, the last blood pressure " +
      "readings with the published action for each (Preeclampsia Foundation: 160/110+ get care now, 140-159/90-109 " +
      "call the OB), medicines with next due times, the latest check-in and any warning signs it matched. Read this " +
      "before answering a health question about her, and repeat any action it returns plainly. Never interpret beyond it.",
    inputSchema: { type: "object", properties: { person: { type: "string", description: "First or full name, e.g. 'Yenny'." } }, required: ["person"] },
  },
  {
    name: "log_bp",
    description:
      "Record a blood pressure reading. taken_at is when it was measured (ask if unclear). Returns the published action " +
      "for the reading — tell the person immediately if it is anything other than 'Keep checking'.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        systolic: { type: "integer" },
        diastolic: { type: "integer" },
        pulse: { type: "integer" },
        taken_at: { type: "string", description: "ISO-8601 with offset." },
      },
      required: ["person", "systolic", "diastolic", "taken_at"],
    },
  },
  {
    name: "add_care_medication",
    description:
      "Track a grown-up's medicine. dose is exactly as on the label or prescription — never compute or suggest one. " +
      "interval_hours makes the app remind when the next dose is due.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        name: { type: "string" },
        dose: { type: "string" },
        interval_hours: { type: "number" },
        purpose: { type: "string" },
      },
      required: ["person", "name"],
    },
  },
  {
    name: "log_care_dose",
    description: "Record that a tracked medicine was taken. taken_at is when it was taken.",
    inputSchema: {
      type: "object",
      properties: { person: { type: "string" }, medicine: { type: "string" }, taken_at: { type: "string" } },
      required: ["person", "medicine", "taken_at"],
    },
  },
  {
    name: "log_checkin",
    description:
      "Record a recovery check-in. Scores are 0-10. Returns any POST-BIRTH warning signs matched (with the latest BP) — " +
      "relay them plainly and first.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        at: { type: "string" },
        headache: { type: "integer" },
        headache_lying: { type: "string", enum: ["better", "same", "unsure"] },
        headache_after_meds: { type: "string", enum: ["better", "not_better"] },
        vision_changes: { type: "boolean" },
        pain: { type: "integer" },
        temp_f: { type: "number" },
        bleeding: { type: "string", enum: ["light", "moderate", "soaking"] },
        incision: { type: "string", enum: ["fine", "red", "draining", "not_healing"] },
        leg: { type: "boolean" },
        mood: { type: "string", enum: ["good", "ok", "low"] },
        urgent: { type: "array", items: { type: "string", enum: ["chest_pain", "breathing", "seizure", "harm_thoughts"] } },
        note: { type: "string" },
      },
      required: ["person", "at"],
    },
  },
  {
    name: "add_care_note",
    description: "Save a note to a grown-up's care page — a question for the doctor, something to remember, a decision made.",
    inputSchema: {
      type: "object",
      properties: { person: { type: "string" }, text: { type: "string" }, at: { type: "string" } },
      required: ["person", "text"],
    },
  },
  {
    name: "log_food",
    description:
      "Record what a grown-up ate (e.g. Yenny), with nutrient totals for the amount eaten. When you estimate the numbers " +
      "from a description, set estimated: true — the app marks the entry 'est.'; set false only when the numbers come from " +
      "a label or the person gave them. Include whichever of these you can: " +
      NUTRIENTS.map((n) => `${n.key} (${n.unit})`).join(", ") +
      ". Returns today's totals against her targets — mention what is still short, briefly, without moralizing.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string", description: "First or full name, e.g. 'Yenny'." },
        name: { type: "string", description: "What was eaten, e.g. 'Greek yogurt with berries and granola'." },
        eaten_at: { type: "string", description: "ISO-8601 with offset. When it was eaten; ask if unclear." },
        meal: { type: "string", enum: ["breakfast", "lunch", "dinner", "snack"] },
        servings: { type: "number" },
        nutrients: {
          type: "object",
          description: "Totals for what was eaten (already multiplied by servings).",
          properties: Object.fromEntries(NUTRIENTS.map((n) => [n.key, { type: "number", description: `${n.label}, ${n.unit}` }])),
        },
        estimated: { type: "boolean", description: "true when the numbers are your estimate." },
        seafood_oz: { type: "number", description: "Ounces of fish or shellfish in it, if any." },
      },
      required: ["person", "name", "eaten_at", "nutrients", "estimated"],
    },
  },
  {
    name: "log_activity",
    description:
      "Record movement for a grown-up: a walk, stretching, pelvic floor exercises, PT, etc. Minutes are what she did. After " +
      "a cesarean, do not suggest an exercise target until care_status/nutrition_today shows she's been cleared by her OB.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        activity: { type: "string", enum: ["walk", "stretch", "pelvic_floor", "strength", "pt", "yoga", "swim", "bike", "other"] },
        minutes: { type: "number" },
        at: { type: "string", description: "ISO-8601 with offset — when it happened." },
        steps: { type: "integer" },
        note: { type: "string" },
      },
      required: ["person", "activity", "minutes", "at"],
    },
  },
  {
    name: "nutrition_today",
    description:
      "A grown-up's food for a day against her targets — protein, fiber, calories, vitamins and minerals — with how many " +
      "foods carried each number (a total from 1 of 5 foods is a floor, say so), seafood this week, movement minutes and " +
      "whether exercise is cleared, plus the sourced guidance. Targets are the published breastfeeding intakes (NIH/National " +
      "Academies) when she's breastfeeding; calories have no default because the sources disagree (DGA/CDC +330–400 vs " +
      "ACOG/MedlinePlus +450–500) — use only a goal she set. Read this before answering a food or movement question about her.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD in the family's time zone; defaults to today." },
      },
      required: ["person"],
    },
  },
  {
    name: "set_food_goal",
    description:
      "Save a personal food goal the person stated — a daily calorie goal, or a different target for a nutrient — usually " +
      "from her OB, rheumatologist or a dietitian, or a protein goal she chose from Dr. Lyon's or Dr. Sims's method " +
      "(nutrition_today lists both; ask for the weight each one needs). Never propose a calorie number yourself. Put where " +
      "it came from in note, starting 'Protein — ' for a protein goal, e.g. 'Protein — Dr. Lyon: 1 g/lb × 140 lb goal weight'. " +
      "Takes effect from start_date (default today); earlier goals stay in the history.",
    inputSchema: {
      type: "object",
      properties: {
        person: { type: "string" },
        kcal: { type: "integer", description: "Daily calories. Omit to keep the current one; 0 clears it." },
        targets: {
          type: "object",
          description: "Per-nutrient targets that replace the defaults, same keys as log_food nutrients.",
        },
        start_date: { type: "string", description: "YYYY-MM-DD." },
        note: { type: "string", description: "Who set it, e.g. 'from the dietitian'." },
      },
      required: ["person"],
    },
  },
];

type Handler = (
  db: UserClient,
  userId: string,
  familyId: string,
  args: Record<string, unknown>
) => Promise<unknown>;

export const HANDLERS: Record<string, Handler> = {
  async remember_fact(db, userId, familyId, args) {
    const row = await db.insert<{ id: string }>("memory_facts", {
      family_id: familyId,
      subject_type: oneOf(args, "subject_type", SUBJECT_TYPES),
      subject_label: str(args, "subject_label"),
      fact_key: str(args, "fact_key"),
      fact_value: str(args, "fact_value"),
      observed_at: requiredTimestamp(args, "observed_at"),
      certainty: oneOf(args, "certainty", CERTAINTIES),
      note: str(args, "note", false) || null,
      recorded_by_user_id: userId,
      written_by: WRITTEN_BY,
      source: "chat",
    });
    return { recorded: "fact", id: row.id };
  },

  async remember_decision(db, userId, familyId, args) {
    const ownerName = str(args, "owner", false);
    const row = await db.insert<{ id: string }>("memory_decisions", {
      family_id: familyId,
      decision: str(args, "decision"),
      context: str(args, "context", false) || null,
      decided_at: requiredTimestamp(args, "decided_at"),
      due_at: optionalTimestamp(args, "due_at"),
      owner_user_id: ownerName ? await resolveFamilyUser(db, ownerName) : null,
      // This table's actor column is decided_by_user_id; there is no
      // recorded_by_user_id on it. Same meaning, different name.
      decided_by_user_id: userId,
      written_by: WRITTEN_BY,
      source: "chat",
    });
    return { recorded: "decision", id: row.id };
  },

  async define_term(db, userId, familyId, args) {
    const row = await db.insert<{ id: string }>("memory_lexicon", {
      family_id: familyId,
      term: str(args, "term"),
      means: str(args, "means"),
      never_assume: str(args, "never_assume", false) || null,
      why_it_matters: str(args, "why_it_matters", false) || null,
      // last_confirmed_at is NOT NULL with no default. Unlike observed_at it is not
      // "when did this become true" but a confirmation clock, and defining the term
      // is the act of confirming it — so now() is the correct value, not a guess.
      last_confirmed_at: new Date().toISOString(),
      confirmed_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "term", id: row.id };
  },

  async record_correction(db, userId, familyId, args) {
    const row = await db.insert<{ id: string }>("memory_corrections", {
      family_id: familyId,
      what_was_said: str(args, "what_was_said"),
      what_is_true: str(args, "what_is_true"),
      correction_type: oneOf(args, "correction_type", CORRECTION_TYPES),
      occurred_at: requiredTimestamp(args, "occurred_at"),
      recorded_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "correction", id: row.id };
  },

  async recall(db, _userId, familyId, args) {
    return db.rpc("fn_memory_recall", {
      target_family_id: familyId,
      p_query: str(args, "query"),
    });
  },

  async remember_task(db, userId, familyId, args) {
    const ownerName = str(args, "owner", false);
    const row = await db.insert<{ id: string }>("tasks", {
      family_id: familyId,
      title: str(args, "title"),
      description: str(args, "description", false) || null,
      // Required, and for the same reason observed_at is on remember_fact: a
      // task is the shape that HAS a date. Defaulting it would quietly turn
      // every undated intention into something claiming to be due now, and
      // v_whats_due only shows tasks whose due_at is set — so a defaulted value
      // would be both wrong and invisible.
      due_at: requiredTimestamp(args, "due_at"),
      owner_user_id: ownerName ? await resolveFamilyUser(db, ownerName) : null,
      // Only sent when given, so the tool keeps working against a database
      // that predates the column.
      ...(optionalTimestamp(args, "remind_at") ? { remind_at: optionalTimestamp(args, "remind_at") } : {}),
      status: "open",
      created_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "task", id: row.id };
  },

  async whats_due(db, _userId, familyId) {
    // Only what a reader uses: the family id, table name and owner id on every
    // row were a third of the result and said nothing (2026-12-12 usage check).
    // source_id stays: mark_done takes it.
    return db.select(
      "v_whats_due",
      `select=kind,source_id,item,detail,due_on,days_until,bucket,recurring&family_id=eq.${familyId}&order=due_on.asc`
    );
  },

  async add_grocery(db, _userId, familyId, args) {
    const storeName = str(args, "store", false);
    let storeId: string | null = null;

    if (storeName) {
      const stores = await db.select<{ id: string; name: string }>(
        "stores",
        `select=id,name&family_id=eq.${familyId}`
      );
      const hit = stores.find((s) => s.name.trim().toLowerCase() === storeName.toLowerCase());
      if (!hit) {
        // Better to refuse than to file the item under no store and say nothing.
        const known = stores.map((s) => s.name).join(", ") || "(none yet)";
        throw new ToolError(`no store named "${storeName}". Known stores: ${known}`);
      }
      storeId = hit.id;
    }

    const row = await db.insert<{ id: string }>("grocery_items", {
      family_id: familyId,
      name: str(args, "item"),
      quantity: str(args, "quantity", false) || null,
      store_id: storeId,
    });
    return { recorded: "grocery_item", id: row.id };
  },

  async add_chore(db, _userId, familyId, args) {
    const cadence = args.cadence_days;
    if (typeof cadence !== "number" || !Number.isInteger(cadence) || cadence < 1) {
      throw new ToolError("cadence_days must be a whole number of days, 1 or more");
    }
    const row = await db.insert<{ id: string; next_due_at: string }>("maintenance", {
      family_id: familyId,
      item: str(args, "item"),
      cadence_days: cadence,
    });
    return { recorded: "chore", id: row.id, next_due_at: row.next_due_at };
  },

  // Ticking something off from chat. Each kind is closed exactly the way the
  // Now screen closes it (components/now/ChoreRow.tsx): fn_chore_done and
  // fn_task_done are SECURITY INVOKER, so RLS binds them to this user; a
  // decision is closed append-only, by a superseding 'done' row (lib/decisions.ts).
  async mark_done(db, userId, familyId, args) {
    const doneAt = requiredTimestamp(args, "done_at");
    if (Date.parse(doneAt) > Date.now() + 5 * 60_000) {
      throw new ToolError("done_at is in the future — mark it done once it has actually been done");
    }
    const target = await findDoneTarget(db, familyId, str(args, "id", false), str(args, "item", false));
    if ("matches" in target) return target;

    if (target.kind === "chore") {
      const tz = await familyTz(db, familyId);
      const doneOn = localDate(Date.parse(doneAt), tz);
      const rows = await db.rpc<{ item: string; done_on: string; next_due_at: string }[]>("fn_chore_done", {
        p_chore_id: target.id,
        p_done_on: doneOn,
      });
      const r = rows[0];
      return { done: "chore", id: target.id, item: r?.item ?? target.item, done_on: r?.done_on ?? doneOn, next_due_on: r?.next_due_at ?? null };
    }

    if (target.kind === "task") {
      // fn_task_done stamps completed_at itself; it has no backdating argument.
      const rows = await db.rpc<{ title: string; completed_at: string }[]>("fn_task_done", { p_task_id: target.id });
      return { done: "task", id: target.id, item: rows[0]?.title ?? target.item, completed_at: rows[0]?.completed_at ?? null };
    }

    const originals = await db.select<{
      id: string;
      decision: string;
      context: string | null;
      owner_user_id: string | null;
    }>("memory_decisions", `select=id,decision,context,owner_user_id&id=eq.${target.id}&family_id=eq.${familyId}`);
    const original = originals[0];
    if (!original) throw new ToolError(`decision ${target.id} not found or not visible to you`);
    const row = await db.insert<{ id: string }>("memory_decisions", {
      family_id: familyId,
      decision: original.decision,
      context: original.context,
      owner_user_id: original.owner_user_id,
      decided_at: new Date().toISOString(),
      lifecycle_state: "done",
      lifecycle_at: doneAt,
      supersedes_decision_id: original.id,
      decided_by_user_id: userId,
      written_by: WRITTEN_BY,
      source: "chat",
    });
    return { done: "decision", id: original.id, item: original.decision, closed_by: row.id };
  },

  // The finance module's read side. Every figure comes from a security_invoker
  // view (docs/finance/CONTRACT.md), so RLS binds it to this user's family and
  // the arithmetic lives in one place: the database. This handler only selects,
  // formats cents as dollars, and labels.
  async finance_brief(db, _userId, familyId) {
    const tz = await familyTz(db, familyId);
    const today = localDate(Date.now(), tz);
    const month = `${today.slice(0, 7)}-01`;
    const fam = `family_id=eq.${familyId}`;

    const [summary, payoff, bills, groups, stale, unmatched] = await Promise.all([
      db.select<{
        as_of_month: string;
        total_balance_cents: number | null;
        prev_total_balance_cents: number | null;
        change_cents: number | null;
        interest_cents: number | null;
        late_fee_cents: number | null;
      }>(
        "v_fin_debt_summary",
        `select=as_of_month,total_balance_cents,prev_total_balance_cents,change_cents,interest_cents,late_fee_cents` +
          `&${fam}&as_of_month=lte.${month}&order=as_of_month.desc&limit=1`
      ),
      db.select<{ name: string; apr_bps: number | null; balance_cents: number | null; min_payment_cents: number | null; rank: number }>(
        "v_fin_payoff_order",
        `select=name,apr_bps,balance_cents,min_payment_cents,rank&${fam}&order=rank.asc&limit=3`
      ),
      db.select<{ name: string; owner_label: string; due_on: string; amount_cents: number | null; autopay: boolean; paid: boolean }>(
        "v_fin_bills_due",
        `select=name,owner_label,due_on,amount_cents,autopay,paid&${fam}&order=due_on.asc,name.asc`
      ),
      db.select<{ group_key: string; label: string; is_household: boolean; spent_cents: number | null; limit_cents: number | null }>(
        "v_fin_monthly_by_group",
        `select=group_key,label,is_household,spent_cents,limit_cents&${fam}&month=eq.${month}&order=label.asc`
      ),
      db.select<{ name: string; owner_label: string; institution_name: string | null; last_txn_on: string | null; last_synced_at: string | null }>(
        "v_fin_account_coverage",
        `select=name,owner_label,institution_name,last_txn_on,last_synced_at&${fam}&is_stale=is.true&order=name.asc`
      ),
      db.select<{ txn_id: string }>("v_fin_pass_through_unmatched", `select=txn_id&${fam}`),
    ]);

    const s = summary[0];
    const debt = s
      ? {
          as_of_month: s.as_of_month,
          total: money(s.total_balance_cents),
          last_month: money(s.prev_total_balance_cents),
          change_vs_last_month: money(s.change_cents, { signed: true }),
          direction:
            s.change_cents === null || s.change_cents === undefined
              ? "no previous month to compare"
              : Number(s.change_cents) < 0
                ? "falling"
                : Number(s.change_cents) > 0
                  ? "rising"
                  : "flat",
          interest_in_month: money(s.interest_cents),
          late_fees_in_month: money(s.late_fee_cents),
          note:
            s.as_of_month.slice(0, 10) < month
              ? `No balances logged for this month yet; these are as of ${s.as_of_month.slice(0, 7)}.`
              : undefined,
        }
      : { note: "No debt balances logged yet. Add debts and log a balance for each to see the total." };

    const spendRow = (g: (typeof groups)[number]) => ({
      group: g.label,
      spent: money(g.spent_cents) ?? "$0.00",
      limit: money(g.limit_cents) ?? "no limit set",
      over_limit:
        g.limit_cents === null || g.limit_cents === undefined ? null : Number(g.spent_cents ?? 0) > Number(g.limit_cents),
    });

    return {
      today,
      debt,
      payoff_order: payoff.length
        ? payoff.map((p) => ({
            rank: p.rank,
            name: p.name,
            apr: formatBps(p.apr_bps) ?? "unknown",
            balance: money(p.balance_cents),
            minimum_payment: money(p.min_payment_cents),
          }))
        : "No active debts recorded.",
      bills_due_next_14_days: bills.length
        ? bills.map((b) => ({
            name: b.name,
            owner: b.owner_label,
            due_on: b.due_on,
            amount: money(b.amount_cents) ?? "varies",
            autopay: b.autopay,
            paid: b.paid,
          }))
        : "No bills due in the next 14 days.",
      this_month: {
        month,
        household: groups.filter((g) => g.is_household).map(spendRow),
        outside_household_budget: groups.filter((g) => !g.is_household).map(spendRow),
        note: groups.length ? undefined : "No spending recorded for this month yet.",
      },
      checks: {
        stale_accounts: stale.map((a) => ({
          name: a.name,
          owner: a.owner_label,
          institution: a.institution_name,
          last_transaction_on: a.last_txn_on,
          last_synced_at: a.last_synced_at,
        })),
        unmatched_pass_through_count: unmatched.length,
      },
      note: "All figures come from the database. Report them as given; do not recompute.",
    };
  },

  // A manual balance snapshot. Insert-only on fin_debt_snapshots; the one
  // update is the debt's APR, and only when apr_percent is given.
  async log_debt_balance(db, _userId, familyId, args) {
    const query = str(args, "debt");
    if (args.balance === undefined || args.balance === null || args.balance === "") {
      throw new ToolError("balance is required (dollars, e.g. 4210.37; 0 when paid off)");
    }
    const balanceCents = cents(() => dollarsToCents(args.balance, "balance"));
    const asOf = requiredDate(args, "as_of");
    const tz = await familyTz(db, familyId);
    if (asOf > localDate(Date.now(), tz)) {
      throw new ToolError("as_of is in the future — a balance can only be as of today or earlier");
    }
    const aprGiven = args.apr_percent !== undefined && args.apr_percent !== null && args.apr_percent !== "";
    const aprBps = aprGiven ? cents(() => aprPercentToBps(args.apr_percent)) : null;

    const debts = await db.select<{ id: string; name: string; owner_label: string; apr_bps: number | null; is_active: boolean }>(
      "fin_debts",
      `select=id,name,owner_label,apr_bps,is_active&family_id=eq.${familyId}&order=name.asc`
    );
    const matches = matchDebts(query, debts);
    if (matches.length !== 1) {
      const candidates = (matches.length ? matches : debts).map((d) => ({
        name: d.name,
        owner: d.owner_label,
        active: d.is_active,
      }));
      return {
        changed: false,
        candidates,
        note: matches.length
          ? `"${query}" matches more than one debt, so nothing was saved. Ask which one, then call again with its exact name.`
          : debts.length
            ? `No debt is named "${query}", so nothing was saved. These are the family's debts; ask which one is meant.`
            : "The family has no debts recorded yet, so nothing was saved. Add the debt in the app first.",
      };
    }
    const target = matches[0];

    // unique (debt_id, as_of, source): refuse a second manual balance for the
    // same day with a readable message, before anything is written.
    const existing = await db.select<{ balance_cents: number }>(
      "fin_debt_snapshots",
      `select=balance_cents&family_id=eq.${familyId}&debt_id=eq.${target.id}&as_of=eq.${asOf}&source=eq.manual`
    );
    if (existing.length) {
      throw new ToolError(
        `${target.name} already has a manual balance as of ${asOf} (${money(existing[0].balance_cents)}). ` +
          "Nothing was changed. Use a different as_of date, or correct it in the app."
      );
    }

    const row = await db.insert<{ id: string }>("fin_debt_snapshots", {
      family_id: familyId,
      debt_id: target.id,
      as_of: asOf,
      balance_cents: balanceCents,
      source: "manual",
    });
    const result: Record<string, unknown> = {
      recorded: "debt_balance",
      id: row.id,
      debt: target.name,
      as_of: asOf,
      balance: money(balanceCents),
    };

    if (aprBps !== null) {
      if (aprBps === target.apr_bps) {
        result.apr = { unchanged: formatBps(aprBps) };
      } else {
        try {
          const changed = await db.update("fin_debts", `id=eq.${target.id}&family_id=eq.${familyId}`, { apr_bps: aprBps });
          // Zero rows back means RLS refused it or the row is gone: not a success.
          if (!Array.isArray(changed) || changed.length === 0) {
            throw new SupabaseError("update changed no row (not found, or RLS refused it)", 403);
          }
          result.apr = { from: formatBps(target.apr_bps) ?? "unknown", to: formatBps(aprBps) };
        } catch (e) {
          // The balance is already saved; say exactly which half failed rather
          // than reporting the whole call as an error.
          if (!(e instanceof SupabaseError)) throw e;
          result.apr = { updated: false, error: `the balance was saved but the APR was not: ${e.message}` };
        }
      }
    }
    return result;
  },

  async add_bill(db, _userId, familyId, args) {
    const name = str(args, "name");
    const owner = str(args, "owner_label");
    const dueDay = args.due_day;
    if (typeof dueDay !== "number" || !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
      throw new ToolError("due_day must be a whole number from 1 to 31");
    }
    const amountGiven = args.amount !== undefined && args.amount !== null && args.amount !== "";
    const amountCents = amountGiven ? cents(() => dollarsToCents(args.amount, "amount")) : null;
    if (amountCents === 0) throw new ToolError("amount must be more than $0; omit it when the amount varies");
    if (args.autopay !== undefined && args.autopay !== null && typeof args.autopay !== "boolean") {
      throw new ToolError("autopay must be true or false");
    }
    const autopay = args.autopay === true;
    const matchText = str(args, "match_text", false) || null;

    // Adding the same bill twice would double it in bills due; refuse quietly.
    const active = await db.select<{ id: string; name: string; owner_label: string; due_day: number; amount_cents: number | null }>(
      "fin_bills",
      `select=id,name,owner_label,due_day,amount_cents&family_id=eq.${familyId}&is_active=is.true`
    );
    const same = active.find((b) => b.name.trim().toLowerCase() === name.toLowerCase());
    if (same) {
      return {
        changed: false,
        existing: { name: same.name, owner: same.owner_label, due_day: same.due_day, amount: money(same.amount_cents) ?? "varies" },
        note: `An active bill named "${same.name}" already exists, so nothing was added. Edit it in the app if it changed.`,
      };
    }

    const row = await db.insert<{ id: string }>("fin_bills", {
      family_id: familyId,
      name,
      owner_label: owner,
      due_day: dueDay,
      amount_cents: amountCents,
      autopay,
      match_text: matchText,
    });
    return {
      recorded: "bill",
      id: row.id,
      name,
      owner: owner,
      due_day: dueDay,
      amount: money(amountCents) ?? "varies",
      autopay,
    };
  },

  async budget_categories(db, _userId, familyId) {
    const tz = await familyTz(db, familyId);
    const month = `${localDate(Date.now(), tz).slice(0, 7)}-01`;
    const [groups, spent] = await Promise.all([
      db.select<{ key: string; label: string; is_excluded: boolean; is_household: boolean; monthly_limit_cents: number | null; sort: number }>(
        "fin_groups",
        `select=key,label,is_excluded,is_household,monthly_limit_cents,sort&family_id=eq.${familyId}&order=sort.asc`
      ),
      db.select<{ group_key: string; spent_cents: number }>(
        "v_fin_monthly_by_group",
        `select=group_key,spent_cents&family_id=eq.${familyId}&month=eq.${month}`
      ),
    ]);
    const s = new Map(spent.map((x) => [x.group_key, Number(x.spent_cents ?? 0)]));
    const budget = groups.filter((g) => !g.is_excluded);
    return {
      month: month.slice(0, 7),
      categories: budget.map((g) => {
        const used = s.get(g.key) ?? 0;
        return {
          key: g.key,
          name: g.label,
          in_household_budget: g.is_household,
          monthly_limit: money(g.monthly_limit_cents) ?? "no limit",
          spent_this_month: money(used) ?? "$0.00",
          left: g.monthly_limit_cents ? money(g.monthly_limit_cents - used, { signed: true }) : null,
        };
      }),
      outside_the_budget: groups.filter((g) => g.is_excluded).map((g) => ({ key: g.key, name: g.label })),
    };
  },

  async find_transactions(db, _userId, familyId, args) {
    const q: string[] = [
      "select=id,posted_on,amount_cents,description,counterparty,status,group_key,account_id",
      `family_id=eq.${familyId}`,
    ];
    const text = str(args, "text", false);
    if (text) {
      // Commas separate alternatives ("amazon,amzn": either one), so one call
      // covers what used to take two searches returning the same rows. Within an
      // alternative, words in any order, spacing ignored: each word must appear.
      const clean = (w: string) => w.replace(/[*,()."]/g, "");
      const alts = text.split(",").map((a) => a.split(/\s+/).map(clean).filter(Boolean).slice(0, 5)).filter((a) => a.length).slice(0, 5);
      if (alts.length === 1) {
        for (const w of alts[0]) q.push(`description=ilike.${encodeURIComponent(`*${w}*`)}`);
      } else if (alts.length > 1) {
        const branch = (ws: string[]) =>
          ws.length === 1 ? `description.ilike.*${ws[0]}*` : `and(${ws.map((w) => `description.ilike.*${w}*`).join(",")})`;
        q.push(`or=${encodeURIComponent(`(${alts.map(branch).join(",")})`)}`);
      }
    }
    const from = str(args, "from", false);
    const to = str(args, "to", false);
    if (from) q.push(`posted_on=gte.${isoDay(from, "from")}`);
    if (to) q.push(`posted_on=lte.${isoDay(to, "to")}`);
    if (args.needs_category === true) q.push("group_key=is.null");
    const cat = str(args, "category", false);
    if (cat) q.push(`group_key=eq.${(await resolveCategory(db, familyId, cat)).key}`);
    if (args.min_amount !== undefined) q.push(`amount_cents=gte.${cents(() => dollarsToCents(args.min_amount, "min_amount"))}`);
    if (args.max_amount !== undefined) q.push(`amount_cents=lte.${cents(() => dollarsToCents(args.max_amount, "max_amount"))}`);
    const limit = Number.isInteger(args.limit) ? Math.min(200, Math.max(1, args.limit as number)) : 50;
    q.push("order=posted_on.desc,id.asc", `limit=${limit}`);
    const [rows, accounts, groups] = await Promise.all([
      db.select<{ id: string; posted_on: string; amount_cents: number; description: string; counterparty: string | null; status: string; group_key: string | null; account_id: string }>(
        "fin_transactions",
        q.join("&")
      ),
      db.select<{ id: string; name: string; last_four: string | null }>("fin_accounts", `select=id,name,last_four&family_id=eq.${familyId}`),
      db.select<{ key: string; label: string }>("fin_groups", `select=key,label&family_id=eq.${familyId}`),
    ]);
    const acct = new Map(accounts.map((a) => [a.id, `${a.name.replace(/\s*-\s*\d{3,4}\s*\(\d{3,4}\)\s*$/, "")}${a.last_four ? ` ••${a.last_four}` : ""}`]));
    const label = new Map(groups.map((g) => [g.key, g.label]));
    return {
      count: rows.length,
      more_may_exist: rows.length === limit,
      transactions: rows.map((r) => ({
        id: r.id,
        date: r.posted_on,
        description: r.description.replace(/\s+/g, " ").trim(),
        merchant: r.counterparty ?? undefined,
        amount: money(Math.abs(r.amount_cents)),
        direction: r.amount_cents < 0 ? "money in" : "money out",
        pending: r.status === "pending" || undefined,
        account: acct.get(r.account_id),
        category: r.group_key ? label.get(r.group_key) ?? r.group_key : "needs a category",
      })),
    };
  },

  async file_transactions(db, _userId, familyId, args) {
    const items = args.items;
    if (!Array.isArray(items) || items.length === 0) throw new ToolError("items is required: [{id, category}, ...]");
    if (items.length > 200) throw new ToolError("at most 200 items at a time");
    const cache = new Map<string, { key: string; label: string }>();
    const filed: Array<{ id: string; category: string }> = [];
    const failed: Array<{ id: string; reason: string }> = [];
    for (const raw of items as Array<Record<string, unknown>>) {
      const id = typeof raw?.id === "string" ? raw.id.trim() : "";
      const catName = typeof raw?.category === "string" ? raw.category.trim() : "";
      if (!UUID.test(id)) {
        failed.push({ id, reason: "not a transaction id from find_transactions" });
        continue;
      }
      try {
        let cat = cache.get(catName.toLowerCase());
        if (!cat) {
          cat = await resolveCategory(db, familyId, catName);
          cache.set(catName.toLowerCase(), cat);
        }
        await db.rpc("fn_fin_set_group", { p_txn_id: id, p_group_key: cat.key });
        filed.push({ id, category: cat.label });
      } catch (e) {
        failed.push({ id, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    return { filed: filed.length, failed, by_category: countBy(filed.map((f) => f.category)) };
  },

  async add_money_rule(db, _userId, familyId, args) {
    const match = str(args, "match_text").replace(/\s+/g, " ");
    if (match.length < 3) throw new ToolError("match_text needs at least 3 characters, or it would match too much");
    const cat = await resolveCategory(db, familyId, str(args, "category"));
    const amount = args.amount === undefined || args.amount === null ? null : cents(() => dollarsToCents(args.amount, "amount"));
    const existing = await db.select<{ id: string; group_key: string; amount_cents: number | null }>(
      "fin_rules",
      `select=id,group_key,amount_cents&family_id=eq.${familyId}&match_text=ilike.${encodeURIComponent(match.replace(/[*,()]/g, ""))}`
    );
    const same = existing.find((r) => (r.amount_cents ?? null) === amount);
    if (same) {
      if (same.group_key !== cat.key) await db.update("fin_rules", `id=eq.${same.id}`, { group_key: cat.key });
    } else {
      await db.insert("fin_rules", {
        family_id: familyId,
        priority: amount === null ? 100 : 90,
        match_text: match,
        amount_cents: amount,
        group_key: cat.key,
        note: str(args, "note", false) || "added from chat",
      });
    }
    const changed = await db.rpc<number>("fn_fin_apply_rules", { p_family_id: familyId });
    return { rule: { match_text: match, amount: money(amount) ?? "any", category: cat.label }, updated: !!same, transactions_refiled: changed };
  },

  async add_budget_category(db, _userId, familyId, args) {
    const name = str(args, "name");
    if (name.length > 40) throw new ToolError("name must be 40 characters or fewer");
    const limit = args.monthly_limit === undefined || args.monthly_limit === null ? undefined : cents(() => dollarsToCents(args.monthly_limit, "monthly_limit"));
    const groups = await db.select<{ key: string; label: string; sort: number }>("fin_groups", `select=key,label,sort&family_id=eq.${familyId}`);
    const hit = groups.find((g) => g.label.toLowerCase() === name.toLowerCase() || g.key === name.toLowerCase());
    if (hit) {
      if (limit === undefined) return { category: hit.label, key: hit.key, note: "already exists; give monthly_limit to change its limit" };
      await db.update("fin_groups", `family_id=eq.${familyId}&key=eq.${hit.key}`, { monthly_limit_cents: limit || null });
      return { category: hit.label, key: hit.key, monthly_limit: money(limit || null) ?? "no limit", updated: true };
    }
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "category";
    if (groups.some((g) => g.key === key)) throw new ToolError(`a category with key ${key} already exists`);
    const sort = Math.max(0, ...groups.filter((g) => g.sort < 140).map((g) => g.sort)) + 1;
    await db.insert("fin_groups", {
      family_id: familyId,
      key,
      label: name,
      is_household: true,
      is_excluded: false,
      sort,
      monthly_limit_cents: limit || null,
    });
    return { category: name, key, monthly_limit: money(limit || null) ?? "no limit", created: true };
  },

  async baby_log(db, _userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const days = Number.isInteger(args.days) ? Math.min(31, Math.max(1, args.days as number)) : 7;
    const tz = await familyTz(db, familyId);
    const KINDS = ["sleep", "settle", "feed", "diaper", "note", "medicine", "growth"];
    const kinds = Array.isArray(args.kinds) && args.kinds.length ? (args.kinds as unknown[]).map(String).filter((k) => KINDS.includes(k)) : KINDS;
    if (kinds.length === 0) throw new ToolError(`kinds must be any of: ${KINDS.join(", ")}`);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = await db.select<{ event_type: string; started_at: string; ended_at: string | null; payload: unknown }>(
      "baby_events",
      `select=event_type,started_at,ended_at,payload&kid_id=eq.${kid.id}&event_type=in.(${kinds.join(",")})` +
        `&started_at=gte.${encodeURIComponent(since)}&order=started_at.asc&limit=1000`
    );
    const local = (iso: string) =>
      new Date(iso).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    return {
      kid: kid.name,
      days,
      time_zone: tz,
      count: rows.length,
      truncated: rows.length === 1000 ? "Only the first 1,000 entries; ask for fewer days or kinds." : undefined,
      entries: rows.map((r) => ({
        kind: r.event_type,
        start: local(r.started_at),
        end: r.ended_at ? local(r.ended_at) : undefined,
        minutes: r.ended_at ? Math.round((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 60000) : undefined,
        details: ((p) => (Object.keys(p).length ? p : undefined))(
          // An old "own" the app filled in by itself is not something they said.
          r.event_type === "sleep" || r.event_type === "settle"
            ? trueSleepPayload(r.payload as Record<string, unknown> | null)
            : ((r.payload ?? {}) as Record<string, unknown>)
        ),
      })),
    };
  },

  async save_purchases(db, _userId, familyId, args) {
    const items = args.items;
    if (!Array.isArray(items) || items.length === 0) throw new ToolError("items is required");
    if (items.length > 100) throw new ToolError("at most 100 items at a time");
    const catCache = new Map<string, string>();
    let created = 0;
    let updated = 0;
    const failed: Array<{ item: string; reason: string }> = [];
    for (const raw of items as Array<Record<string, unknown>>) {
      const item = typeof raw?.item === "string" ? raw.item.trim().slice(0, 200) : "";
      try {
        if (!item) throw new ToolError("item is required");
        const day = (k: string) => {
          const v = typeof raw[k] === "string" ? (raw[k] as string).trim() : "";
          return v ? isoDay(v, k) : null;
        };
        let groupKey: string | null = null;
        if (typeof raw.category === "string" && raw.category.trim()) {
          const c = raw.category.trim().toLowerCase();
          if (!catCache.has(c)) catCache.set(c, (await resolveCategory(db, familyId, raw.category)).key);
          groupKey = catCache.get(c)!;
        }
        const txn = typeof raw.transaction_id === "string" && UUID.test(raw.transaction_id) ? raw.transaction_id : null;
        const row: Record<string, unknown> = {
          merchant: typeof raw.merchant === "string" && raw.merchant.trim() ? raw.merchant.trim().slice(0, 60) : "Amazon",
          order_number: typeof raw.order_number === "string" && raw.order_number.trim() ? raw.order_number.trim().slice(0, 60) : null,
          item,
        };
        const patch: Record<string, unknown> = {};
        if (raw.amount !== undefined && raw.amount !== null) patch.amount_cents = cents(() => dollarsToCents(raw.amount, "amount"));
        for (const k of ["ordered_on", "delivered_on", "return_by"]) {
          const v = day(k);
          if (v) patch[k] = v;
        }
        if (typeof raw.return_by_estimated === "boolean") patch.return_by_estimated = raw.return_by_estimated;
        if (groupKey) patch.group_key = groupKey;
        if (txn) patch.transaction_id = txn;
        if (typeof raw.note === "string" && raw.note.trim()) patch.note = raw.note.trim().slice(0, 300);
        const q =
          `select=id&family_id=eq.${familyId}&item=ilike.${encodeURIComponent(item.replace(/[*,()]/g, ""))}` +
          (row.order_number ? `&order_number=eq.${encodeURIComponent(row.order_number as string)}` : "&order_number=is.null");
        const existing = await db.select<{ id: string }>("fin_purchases", q);
        if (existing.length) {
          if (Object.keys(patch).length) await db.update("fin_purchases", `id=eq.${existing[0].id}`, { ...patch, updated_at: new Date().toISOString() });
          updated++;
        } else {
          await db.insert("fin_purchases", { family_id: familyId, ...row, ...patch });
          created++;
        }
      } catch (e) {
        failed.push({ item, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    return { created, updated, failed };
  },

  async returns_due(db, _userId, familyId, args) {
    const tz = await familyTz(db, familyId);
    const today = localDate(Date.now(), tz);
    const within = Number.isInteger(args.within_days) ? Math.min(120, Math.max(1, args.within_days as number)) : 30;
    const rows = await db.select<{
      id: string; merchant: string; order_number: string | null; item: string; amount_cents: number | null;
      ordered_on: string | null; delivered_on: string | null; return_by: string | null; return_by_estimated: boolean; status: string;
    }>(
      "fin_purchases",
      `select=id,merchant,order_number,item,amount_cents,ordered_on,delivered_on,return_by,return_by_estimated,status` +
        `&family_id=eq.${familyId}&status=in.(open,returning)&return_by=not.is.null&order=return_by.asc&limit=500`
    );
    const days = (d: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000);
    const open = rows.filter((r) => days(r.return_by!) >= 0 && days(r.return_by!) <= within);
    const lapsed = rows.filter((r) => days(r.return_by!) < 0 && days(r.return_by!) >= -7);
    const view = (r: (typeof rows)[number]) => ({
      id: r.id,
      item: r.item,
      merchant: r.merchant,
      order_number: r.order_number ?? undefined,
      amount: money(r.amount_cents),
      return_by: r.return_by,
      days_left: days(r.return_by!),
      estimated: r.return_by_estimated || undefined,
      status: r.status,
    });
    const sum = (xs: typeof rows) => xs.reduce((a, r) => a + Number(r.amount_cents ?? 0), 0);
    return {
      today,
      open_windows: open.map(view),
      at_stake: money(sum(open)) ?? "$0.00",
      closing_within_7_days: open.filter((r) => days(r.return_by!) <= 7).length,
      closed_in_last_7_days: lapsed.map(view),
    };
  },

  async update_purchase(db, _userId, familyId, args) {
    const id = str(args, "id");
    if (!UUID.test(id)) throw new ToolError("id must be a purchase id from returns_due");
    const status = oneOf(args, "status", ["open", "returning", "returned", "refunded", "kept"]);
    const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    const note = str(args, "note", false);
    if (note) patch.note = note.slice(0, 300);
    const rows = await db.update<{ item: string }>("fin_purchases", `id=eq.${id}&family_id=eq.${familyId}`, patch);
    if (!rows.length) throw new ToolError("no purchase with that id in this family");
    return { item: rows[0].item, status };
  },

  async wiki_index(db, _userId, familyId, args) {
    const kind = str(args, "kind", false);
    const [pages, links] = await Promise.all([
      db.select<{ slug: string; title: string; kind: string; status: string; version: number; created_at: string; links: string[] }>(
        "v_memory_pages_current",
        `select=slug,title,kind,status,version,created_at,links&family_id=eq.${familyId}&status=eq.active` +
          (kind ? `&kind=eq.${encodeURIComponent(kind)}` : "") +
          "&order=kind.asc,slug.asc"
      ),
      db.select<{ from_slug: string; to_slug: string }>("v_memory_page_links", `select=from_slug,to_slug&family_id=eq.${familyId}`),
    ]);
    const known = new Set(pages.map((p) => p.slug));
    return {
      count: pages.length,
      pages: pages.map((p) => ({
        slug: p.slug,
        title: p.title,
        kind: p.kind,
        version: p.version,
        updated: p.created_at.slice(0, 10),
        links_to: p.links,
        linked_from: links.filter((l) => l.to_slug === p.slug).map((l) => l.from_slug),
      })),
      missing_pages: [...new Set(links.map((l) => l.to_slug).filter((s) => !known.has(s)))],
    };
  },

  async wiki_read(db, _userId, familyId, args) {
    const slugs = Array.isArray(args.slugs) ? (args.slugs as unknown[]).map(String).filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 10) : [];
    const query = str(args, "query", false).replace(/[*,()]/g, " ").trim();
    if (!slugs.length && !query) throw new ToolError("give slugs or a query");
    let q = `select=slug,title,kind,status,body,links,version,written_by,created_at,change_note&family_id=eq.${familyId}`;
    if (slugs.length) q += `&slug=in.(${slugs.join(",")})`;
    else q += `&or=(title.ilike.*${encodeURIComponent(query)}*,body.ilike.*${encodeURIComponent(query)}*)&limit=10`;
    const [pages, links] = await Promise.all([
      db.select<{ slug: string; title: string; kind: string; status: string; body: string; links: string[]; version: number; written_by: string; created_at: string; change_note: string | null }>(
        "v_memory_pages_current",
        q
      ),
      db.select<{ from_slug: string; to_slug: string }>("v_memory_page_links", `select=from_slug,to_slug&family_id=eq.${familyId}`),
    ]);
    if (!pages.length) return { pages: [], note: slugs.length ? `no page with slug ${slugs.join(", ")}` : `nothing matches "${query}"` };
    return {
      pages: pages.map((p) => ({
        ...p,
        updated: p.created_at,
        linked_from: links.filter((l) => l.to_slug === p.slug).map((l) => l.from_slug),
      })),
    };
  },

  async wiki_write(db, _userId, familyId, args) {
    const slug = str(args, "slug").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) throw new ToolError("slug must be lowercase letters, digits and dashes, e.g. goal-q1-2027-debt");
    const title = str(args, "title").slice(0, 120);
    const kind = oneOf(args, "kind", ["goal", "habit", "routine", "preference", "person", "principle", "plan", "topic"]);
    const body = str(args, "body");
    if (body.length > 20000) throw new ToolError("body is over 20,000 characters; split it into linked pages");
    const status = args.status === "retired" ? "retired" : "active";
    const links = [...new Set([...body.matchAll(/\[\[([a-z0-9][a-z0-9-]{0,79})\]\]/g)].map((m) => m[1]))].filter((l) => l !== slug);
    const prev = await db.select<{ version: number; body: string }>(
      "memory_pages",
      `select=version,body&family_id=eq.${familyId}&slug=eq.${slug}&order=version.desc&limit=1`
    );
    if (prev.length && prev[0].body === body && status === "active") return { slug, version: prev[0].version, unchanged: true };
    const version = (prev[0]?.version ?? 0) + 1;
    await db.insert("memory_pages", {
      family_id: familyId,
      slug,
      title,
      kind,
      status,
      body,
      links,
      version,
      change_note: str(args, "change_note", false).slice(0, 300) || null,
      written_by: WRITTEN_BY,
    });
    return { slug, version, created: version === 1, links };
  },

  async family_brief(db, _userId, familyId) {
    return db.rpc("fn_family_brief", { p_family_id: familyId });
  },

  async log_feed(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const startedAt = requiredTimestamp(args, "started_at");
    const method = oneOf(args, "method", ["breast", "bottle"]);
    let payload: Record<string, unknown>;
    let endedAt: string;
    if (method === "breast") {
      const first = str(args, "first_side", false) === "R" ? "R" : "L";
      const feed = build(() => breastFeed(startedAt, args.left_minutes, args.right_minutes, first));
      payload = feed.payload;
      endedAt = feed.endedAt;
    } else {
      payload = build(() => bottleFeed(args.bottle_amount, args.bottle_unit, args.contents));
      // A bottle is an amount, not a span: finished the moment it is logged, so
      // no screen mistakes it for a nursing session still in progress.
      endedAt = startedAt;
    }
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "feed",
      started_at: startedAt,
      ended_at: endedAt,
      payload,
      note: str(args, "note", false) || null,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "feed", id: row.id, kid: kid.name, payload, ended_at: endedAt };
  },

  async log_diaper(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const payload = build(() => diaper(args as Parameters<typeof diaper>[0]));
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "diaper",
      started_at: requiredTimestamp(args, "at"),
      payload,
      note: str(args, "note", false) || null,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "diaper", id: row.id, kid: kid.name, payload };
  },

  async log_sleep(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const startedAt = requiredTimestamp(args, "started_at");
    const endedAt = optionalTimestamp(args, "ended_at");
    if (endedAt && Date.parse(endedAt) < Date.parse(startedAt)) {
      throw new ToolError("ended_at is before started_at");
    }
    // Same plausibility rule as the app (lib/baby/plausible.ts): no sleep runs past 16 hours.
    const implausible = endedAt ? spanProblem(startedAt, endedAt) : startProblem(startedAt, Date.now());
    if (implausible) throw new ToolError(implausible);
    if (!endedAt) {
      // An open sleep is a running timer; a second one would stack on the first.
      const open = await db.select<{ id: string }>(
        "baby_events",
        `select=id&kid_id=eq.${kid.id}&event_type=eq.sleep&ended_at=is.null&limit=1`
      );
      if (open.length) throw new ToolError(`${kid.name} already has a sleep running; give ended_at for it first`);
    }
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "sleep",
      started_at: startedAt,
      ended_at: endedAt,
      payload: {
        ...(args.location === undefined || args.location === null || args.location === "" ? {} : { location: oneOf(args, "location", SLEEP_LOCATIONS) }),
        ...settleFields(() =>
          sleepSettleFields({
            settleStartedAt: optionalTimestamp(args, "settle_started_at"),
            asleepAt: startedAt,
            tried: args.tried,
            worked: args.worked ?? (Array.isArray(args.tried) && args.tried.length ? args.tried[args.tried.length - 1] : undefined),
            mood: args.mood,
            putDown: args.put_down,
          })
        ),
      },
      note: str(args, "note", false) || null,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "sleep", id: row.id, kid: kid.name, running: !endedAt };
  },

  async log_night_help(db, _userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const at = requiredTimestamp(args, "at");
    const end = optionalTimestamp(args, "back_asleep_at");
    const found = await db.select<{ id: string; started_at: string; ended_at: string | null; payload: unknown }>(
      "baby_events",
      `select=id,started_at,ended_at,payload&kid_id=eq.${kid.id}&event_type=eq.sleep` +
        `&started_at=lte.${encodeURIComponent(at)}&order=started_at.desc&limit=1`
    );
    const sleep = found[0];
    if (!sleep || (sleep.ended_at && Date.parse(sleep.ended_at) < Date.parse(at))) {
      throw new ToolError(`no sleep of ${kid.name}'s covers that time; check the time, or log the sleep first`);
    }
    const help = helpOf(sleep.payload);
    // The app keeps seconds; people say minutes.
    const same = help.find((h) => Math.floor(Date.parse(h.at) / 60_000) === Math.floor(Date.parse(at) / 60_000));
    if (args.remove === true && !same) throw new ToolError("no help is recorded at that time");
    const did = str(args, "did", false) || same?.did || null;
    const next =
      args.remove === true
        ? removeHelp(help, same!.at)
        : settleFields(() =>
            putHelp(help, { at: same?.at ?? at, end: end ?? same?.end ?? null, did }, { startedAt: sleep.started_at, endedAt: sleep.ended_at }, Date.now(), same?.at)
          );
    await db.rpc("fn_baby_update", { p_id: sleep.id, p_payload: { ...((sleep.payload ?? {}) as object), help: next } });
    return { recorded: args.remove === true ? "night_help_removed" : "night_help", kid: kid.name, sleep_id: sleep.id, times_helped_this_sleep: next.length };
  },

  async log_settle_attempt(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const startedAt = requiredTimestamp(args, "started_at");
    const endedAt = requiredTimestamp(args, "ended_at");
    const problem = spanProblem(startedAt, endedAt);
    if (problem) throw new ToolError(problem);
    const fields = settleFields(() => sleepSettleFields({ asleepAt: endedAt, tried: args.tried, mood: args.mood }));
    const tried = ((fields.tried as string[] | undefined) ?? []).map((method) => ({ method, at: startedAt }));
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "settle",
      started_at: startedAt,
      ended_at: endedAt,
      payload: { tried, ...(fields.mood ? { mood: fields.mood } : {}), outcome: "stopped" },
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "settle_attempt", id: row.id, kid: kid.name };
  },

  async add_sleep_trial(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const payload = settleFields(() => trialPayload({ title: args.title, appliesTo: args.applies_to, details: args.details }));
    const tz = await familyTz(db, familyId);
    const startedOn = str(args, "started_on", false) || localDate(Date.now(), tz);
    const [start] = nutrition(() => localDayBounds(startedOn, tz));
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "note",
      started_at: new Date(start).toISOString(),
      payload,
      note: payload.title,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "sleep_trial", id: row.id, kid: kid.name, since: startedOn };
  },

  async end_sleep_trial(db, _userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const id = str(args, "trial_id");
    const found = await db.select<{ id: string }>(
      "baby_events",
      `select=id&id=eq.${encodeURIComponent(id)}&kid_id=eq.${kid.id}&event_type=eq.note&payload->>kind=eq.trial&ended_at=is.null`
    );
    if (!found.length) throw new ToolError("no running trial with that id for this child; read sleep_patterns for the ids");
    await db.rpc("fn_baby_update", { p_id: id, p_ended_at: new Date().toISOString() });
    return { recorded: "sleep_trial_stopped", id };
  },

  async add_sleep_note(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const trialId = str(args, "trial_id", false) || null;
    if (trialId) {
      const found = await db.select<{ id: string }>(
        "baby_events",
        `select=id&id=eq.${encodeURIComponent(trialId)}&kid_id=eq.${kid.id}&event_type=eq.note&payload->>kind=eq.trial`
      );
      if (!found.length) throw new ToolError("trial_id doesn't match a trial for this child");
    }
    const payload = settleFields(() => notePayload({ text: args.text, trialId }));
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "note",
      started_at: optionalTimestamp(args, "at") ?? new Date().toISOString(),
      payload,
      note: payload.text,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "sleep_note", id: row.id };
  },

  async sleep_patterns(db, _userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const days = Number.isInteger(args.days) ? Math.min(60, Math.max(1, args.days as number)) : 14;
    const tz = await familyTz(db, familyId);
    const now = Date.now();
    const from = now - days * 86_400_000;
    const trialEvents = await db.select<{ id: string; event_type: string; started_at: string; ended_at: string | null; payload: unknown }>(
      "baby_events",
      `select=id,event_type,started_at,ended_at,payload&kid_id=eq.${kid.id}&event_type=eq.note&payload->>kind=in.(trial,sleep_note)&order=started_at.desc&limit=500`
    );
    const { trials, notes: sleepNotes } = trialsFrom(trialEvents);
    // Far enough back to compare each recent trial with the week before it.
    const loadFrom = trials.filter((t) => t.start > now - 60 * 86_400_000).reduce((m, t) => Math.min(m, t.start - 8 * 86_400_000), from - 86_400_000);
    const [events, notes] = await Promise.all([
      db.select<{ id: string; event_type: string; started_at: string; ended_at: string | null; payload: unknown }>(
        "baby_events",
        `select=id,event_type,started_at,ended_at,payload&kid_id=eq.${kid.id}&event_type=in.(sleep,settle)` +
          `&started_at=gte.${encodeURIComponent(new Date(loadFrom).toISOString())}&order=started_at.asc&limit=3000`
      ),
      db.select<{ payload: { category?: string; text?: string; detail?: string | null; source?: string; position?: number } }>(
        "baby_events",
        `select=payload&family_id=eq.${familyId}&event_type=eq.note&payload->>kind=eq.reference&payload->>topic=eq.sleep`
      ),
    ]);
    const all = sleepRows(events, now, tz);
    const rows = all.rows.filter((r) => r.asleepAt >= from);
    const failed = all.failed.filter((f) => f.at >= from);
    const clock = (ms: number | null) =>
      ms === null ? null : new Date(ms).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    return {
      kid: kid.name,
      days,
      timezone: tz,
      sleeps_logged: rows.length,
      with_settling: rows.filter((r) => r.settleMin !== null).length,
      by_nap: byNap(rows).map((n) => ({
        nap: n.label,
        sleeps: n.sleeps,
        with_settling: n.settled,
        median_awake_before_min: n.awakeMed,
        median_minutes_to_settle: n.settleMed,
        median_slept_min: n.durationMed,
        moods: n.moods,
      })),
      by_method: byMethod(rows, failed).map((m) => ({
        method: methodLabel(m.method),
        worked: m.worked,
        tried: m.tried,
        median_minutes_to_settle_when_it_worked: m.settleMedWhenWorked,
      })),
      sleeps: rows.map((r) => ({
        date: r.date,
        nap: r.label,
        settling_from: clock(r.settleStart),
        asleep: clock(r.asleepAt),
        woke: clock(r.wokeAt),
        awake_before_min: r.awakeBeforeMin,
        minutes_to_settle: r.settleMin,
        slept_min: r.durationMin,
        tried: r.tried.map(methodLabel),
        worked: r.worked ? methodLabel(r.worked) : null,
        mood: r.mood,
        put_down: r.putDown,
        first_stretch_min: r.firstStretchMin,
        helped: r.help.map((h) => ({ at: clock(Date.parse(h.at)), did: helpLabel(h.did), back_asleep: h.end ? clock(Date.parse(h.end)) : null })),
        location: r.location,
      })),
      stopped_attempts: failed.map((f) => ({ at: new Date(f.at).toISOString(), minutes: f.minutes, tried: f.tried.map(methodLabel), mood: f.mood })),
      trials: trials
        .filter((t) => t.end === null || t.end >= from)
        .map((t) => {
          const c = compareTrial(t, all.rows, now);
          return {
            id: t.id,
            trying: t.title,
            details: t.details,
            applies_to: appliesLabel(t.appliesTo),
            since: new Date(t.start).toISOString(),
            stopped: t.end ? new Date(t.end).toISOString() : null,
            week_before: { sleeps: c.before.sleeps, median_minutes_to_settle: c.before.settleMed, median_slept_min: c.before.durationMed, fussy_or_crying: `${c.before.fussyPlus} of ${c.before.withMood}` },
            since_start: { sleeps: c.since.sleeps, median_minutes_to_settle: c.since.settleMed, median_slept_min: c.since.durationMed, fussy_or_crying: `${c.since.fussyPlus} of ${c.since.withMood}` },
            notes: sleepNotes.filter((n) => n.trialId === t.id).map((n) => ({ at: new Date(n.at).toISOString(), text: n.text })),
          };
        }),
      sleep_notes: sleepNotes.filter((n) => n.at >= from).map((n) => ({ at: new Date(n.at).toISOString(), text: n.text, trial_id: n.trialId })),
      reference_notes: notes
        .sort((a, b) => (a.payload.position ?? 0) - (b.payload.position ?? 0))
        .map((n) => ({ category: n.payload.category, text: n.payload.text, detail: n.payload.detail ?? null, source: n.payload.source })),
      definitions:
        "Awake before = from the previous wake to when settling began (to asleep if no settling was logged). Gaps over 12h are left " +
        "blank. First stretch = from falling asleep to the first time a parent helped or they woke. worked: null = nobody said. " +
        "Sleeps over 16h are excluded as entry errors. Reference notes were written for Leo at 7-15 months.",
    };
  },

  async log_growth(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const payload = build(() => growth(args));
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "growth",
      started_at: requiredTimestamp(args, "measured_at"),
      payload,
      note: str(args, "note", false) || null,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "growth", id: row.id, kid: kid.name, payload };
  },

  async add_medication(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const every = args.every_hours;
    if (every !== undefined && every !== null && (typeof every !== "number" || !(every > 0))) {
      throw new ToolError("every_hours must be a positive number of hours");
    }
    const row = await db.insert<{ id: string }>("medications", {
      family_id: familyId,
      kid_id: kid.id,
      name: str(args, "name"),
      dose: str(args, "dose", false) || null,
      interval_hours: typeof every === "number" ? every : null,
      notes: str(args, "notes", false) || null,
      created_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "medication", id: row.id, kid: kid.name };
  },

  async log_medicine_dose(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const wanted = str(args, "medicine").toLowerCase();
    const meds = await db.select<{ id: string; name: string; dose: string | null }>(
      "medications",
      `select=id,name,dose&kid_id=eq.${kid.id}&active=is.true`
    );
    const hits = meds.filter((m) => m.name.trim().toLowerCase() === wanted);
    if (hits.length !== 1) {
      const known = meds.map((m) => m.name).join(", ") || "(none tracked)";
      throw new ToolError(`no single active medicine "${args.medicine}" for ${kid.name}. Tracked: ${known}`);
    }
    const med = hits[0];
    const row = await db.insert<{ id: string }>("baby_events", {
      family_id: familyId,
      kid_id: kid.id,
      event_type: "medicine",
      started_at: requiredTimestamp(args, "given_at"),
      payload: { medication_id: med.id, name: med.name, ...(med.dose ? { dose: med.dose } : {}) },
      note: str(args, "note", false) || null,
      logged_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "medicine_dose", id: row.id, kid: kid.name, medicine: med.name };
  },

  async save_evidence(db, userId, familyId, args) {
    const kidName = str(args, "kid", false);
    const kid = kidName ? await resolveKid(db, familyId, kidName) : null;
    const cites = build(() => citations(args.citations));
    const ageDays =
      kid?.birth_date ? Math.floor((Date.now() - Date.parse(kid.birth_date)) / 86_400_000) : null;
    const eventId = str(args, "event_id", false) || null;
    const row = await db.insert<{ id: string }>("evidence_cards", {
      family_id: familyId,
      kid_id: kid?.id ?? null,
      event_id: eventId,
      source_id: str(args, "source_id", false) || null,
      question: str(args, "question"),
      answer: str(args, "answer"),
      citations: cites,
      child_age_days: ageDays,
      created_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "evidence", id: row.id };
  },

  async find_evidence(db, _userId, familyId, args) {
    const q = str(args, "query").replace(/[%,()*]/g, " ").trim();
    const pattern = encodeURIComponent(`*${q}*`);
    return db.select(
      "evidence_cards",
      `select=question,answer,citations,child_age_days,created_at&family_id=eq.${familyId}` +
        `&or=(question.ilike.${pattern},answer.ilike.${pattern})&order=created_at.desc&limit=10`
    );
  },
  async add_event(db, _userId, familyId, args) {
    const kidName = str(args, "kid", false);
    const kid = kidName ? await resolveKid(db, familyId, kidName) : null;
    const kind = oneOf(args, "kind", ["medical", "school", "activity", "family", "other"]) as EventKind;
    const startsAt = requiredTimestamp(args, "starts_at");
    const endsAt = optionalTimestamp(args, "ends_at");
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) throw new ToolError("ends_at must be after starts_at");
    const event = await db.insert<{ id: string }>("family_events", {
      family_id: familyId,
      kid_id: kid?.id ?? null,
      kind,
      title: str(args, "title"),
      starts_at: startsAt,
      ends_at: endsAt,
      location: str(args, "location", false) || null,
      with_whom: str(args, "with", false) || null,
      notes: str(args, "notes", false) || null,
      written_by: WRITTEN_BY,
    });
    const { name, rows } = starterItems(kind, kid?.birth_date, startsAt, { eventId: event.id, familyId });
    for (const r of rows) await db.insert("event_items", { ...r, written_by: WRITTEN_BY });
    return {
      recorded: "event",
      id: event.id,
      checklist: name,
      items: rows.length,
      link: `https://family-coordinator.vercel.app/plan/${event.id}`,
    };
  },
  async add_event_item(db, _userId, familyId, args) {
    const eventId = str(args, "event_id");
    const events = await db.select<{ id: string }>("family_events", `select=id&id=eq.${encodeURIComponent(eventId)}&family_id=eq.${familyId}`);
    if (events.length !== 1) throw new ToolError(`no event ${eventId} in this family; call list_events for ids`);
    const url = str(args, "source_url", false);
    if (url && !url.startsWith("https://")) throw new ToolError("source_url must be an https URL");
    const row = await db.insert<{ id: string }>("event_items", {
      event_id: eventId,
      family_id: familyId,
      kind: oneOf(args, "kind", ["question", "bring", "prep", "decision"]),
      body: str(args, "text"),
      detail: str(args, "detail", false) || null,
      source_title: str(args, "source_title", false) || null,
      source_url: url || null,
      position: 1000,
      written_by: WRITTEN_BY,
    });
    return { recorded: "event_item", id: row.id };
  },
  async list_events(db, _userId, familyId, args) {
    const kidName = str(args, "kid", false);
    const kid = kidName ? await resolveKid(db, familyId, kidName) : null;
    const since = new Date(Date.now() - (args.include_past === true ? 60 * 86_400_000 : 6 * 3600_000)).toISOString();
    return db.select(
      "family_events",
      `select=id,title,kind,starts_at,location,with_whom,status,outcome,kids(name),` +
        `event_items(kind,body,detail,done,answer,source_url)` +
        `&family_id=eq.${familyId}&starts_at=gte.${encodeURIComponent(since)}` +
        (kid ? `&kid_id=eq.${kid.id}` : "") +
        `&order=starts_at.asc&limit=20`
    );
  },
  async family_schedule(db, _userId, familyId, args) {
    const fam = await db.select<{ timezone: string | null }>("families", `select=timezone&id=eq.${familyId}`);
    const tz = fam[0]?.timezone ?? "America/New_York";
    const fromDate = str(args, "from", false) || zonedDate(Date.now(), tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) throw new ToolError("from must be YYYY-MM-DD");
    const days = args.days === undefined ? 7 : Number(args.days);
    if (!Number.isInteger(days) || days < 1 || days > 31) throw new ToolError("days must be a whole number from 1 to 31");
    const fromMs = zonedInstant(fromDate, "00:00", tz);
    const toMs = zonedInstant(addDate(fromDate, days), "00:00", tz);
    const from = encodeURIComponent(new Date(fromMs).toISOString());
    const to = encodeURIComponent(new Date(toMs).toISOString());
    const [members, kids, events, blocks, imports] = await Promise.all([
      db.select<{ user_id: string; users: { full_name: string | null } | null }>("family_members", `select=user_id,users(full_name)&family_id=eq.${familyId}`),
      db.select<{ id: string; name: string }>("kids", `select=id,name&family_id=eq.${familyId}`),
      db.select<FamilyEvent>(
        "family_events",
        `select=id,title,kind,starts_at,ends_at,kid_id,location,status&family_id=eq.${familyId}&status=neq.cancelled` +
          `&starts_at=gte.${from}&starts_at=lt.${to}&order=starts_at.asc&limit=200`
      ),
      db.select<Block>(
        "schedule_blocks",
        `select=id,person_user_id,source,kind,starts_at,ends_at,all_day,label,calendar&family_id=eq.${familyId}` +
          `&starts_at=lt.${to}&ends_at=gt.${from}&order=starts_at.asc&limit=1000`
      ),
      db.select<Import & { imported_at: string }>(
        "schedule_imports",
        `select=person_user_id,source,range_from,range_to,imported_at&family_id=eq.${familyId}&order=imported_at.desc&limit=200`
      ),
    ]);
    return familyScheduleView({ tz, fromMs, toMs, members, kids, events, blocks, imports });
  },
  async add_schedule_blocks(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const source = oneOf(args, "source", ["google", "work_photo", "manual"]);
    const from = requiredTimestamp(args, "from");
    const to = requiredTimestamp(args, "to");
    const blocks = scheduleBlocksInput(args.blocks, source, from, to, person.id);
    const saved = await db.rpc<number>("fn_replace_schedule_blocks", {
      p_family_id: familyId,
      p_person: person.id,
      p_source: source,
      p_from: from,
      p_to: to,
      p_blocks: blocks,
      p_written_by: WRITTEN_BY,
    });
    return {
      recorded: "schedule_blocks",
      person: person.name,
      source,
      saved,
      note: source === "work_photo" ? "Busy times only; no titles were stored." : undefined,
      link: "https://family-coordinator.vercel.app/calendar",
    };
  },
  async save_source(db, userId, familyId, args) {
    const url = cleanUrl(str(args, "url"));
    const fields = sourceFields(args);
    const existing = await db.select<Record<string, unknown> & { id: string }>(
      "shared_sources",
      `select=id,title,caption,transcript,extraction_path,credits_spent&family_id=eq.${familyId}&url=eq.${encodeURIComponent(url)}`
    );
    if (existing.length) {
      const prior = existing[0];
      // Fill in only what's missing (e.g. the transcript arrived after the caption); never overwrite what was read before.
      const patch: Record<string, unknown> = {};
      for (const k of ["title", "author", "caption", "transcript", "language", "duration_s", "weak_points"] as const) {
        if (fields[k] !== undefined && (prior[k] === null || prior[k] === undefined)) patch[k] = fields[k];
      }
      if (fields.extraction_path && ((fields.transcript && !prior.transcript) || !prior.extraction_path)) {
        patch.extraction_path = fields.extraction_path;
      }
      if (fields.credits_spent) patch.credits_spent = Number(prior.credits_spent ?? 0) + Number(fields.credits_spent);
      if (Object.keys(patch).length) {
        patch.updated_at = new Date().toISOString();
        await db.update("shared_sources", `id=eq.${prior.id}&family_id=eq.${familyId}`, patch);
      }
      return {
        recorded: "source",
        source_id: prior.id,
        repeat: true,
        filled_in: Object.keys(patch).filter((k) => k !== "updated_at"),
        credits_used_total: await creditsUsed(db, familyId),
      };
    }
    const row = await db.insert<{ id: string }>("shared_sources", {
      family_id: familyId,
      url,
      platform: platformOf(url),
      ...fields,
      shared_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "source", source_id: row.id, repeat: false, credits_used_total: await creditsUsed(db, familyId) };
  },
  async pending_sources(db, _userId, familyId, args) {
    const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20) || 20));
    const rows = await db.select<{
      id: string;
      url: string;
      platform: string;
      title: string | null;
      extraction_path: string | null;
      shared_at: string;
      users: { full_name: string | null } | null;
    }>(
      "shared_sources",
      `select=id,url,platform,title,extraction_path,shared_at,users:shared_by_user_id(full_name)` +
        `&family_id=eq.${familyId}&platform=in.(${VIDEO_PLATFORMS.join(",")})` +
        `&or=(transcript.is.null,extraction_path.eq.caption)&order=shared_at.asc&limit=${limit}`
    );
    return {
      pending: rows.map((r) => ({
        source_id: r.id,
        url: r.url,
        title: r.title,
        read_so_far: r.extraction_path ?? "nothing",
        saved_at: r.shared_at,
        shared_by: r.users?.full_name ?? null,
      })),
      count: rows.length,
    };
  },
  async save_recipe(db, userId, familyId, args) {
    const title = str(args, "title");
    const sourceUrl = str(args, "source_url", false) ? cleanUrl(str(args, "source_url")) : null;
    const dupes = await db.select<{ id: string; title: string }>(
      "recipes",
      `select=id,title&family_id=eq.${familyId}&or=(title.ilike.${encodeURIComponent(title.replace(/[%,()*]/g, " "))}` +
        (sourceUrl ? `,source_url.eq.${encodeURIComponent(sourceUrl)}` : "") +
        `)&limit=1`
    );
    if (dupes.length) return { recorded: "recipe", id: dupes[0].id, repeat: true, title: dupes[0].title };
    const lines = (k: string) => (Array.isArray(args[k]) ? (args[k] as unknown[]).map(String).map((x) => x.trim()).filter(Boolean) : []);
    const ingredients = lines("ingredients");
    const steps = lines("steps");
    const instructions = [
      ingredients.length ? "Ingredients:\n" + ingredients.map((x) => `- ${x}`).join("\n") : "",
      steps.length ? "Steps:\n" + steps.map((x, i) => `${i + 1}. ${x}`).join("\n") : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const int = (k: string) => (args[k] === undefined || args[k] === null ? null : Math.max(0, Math.round(Number(args[k]))) || null);
    const row = await db.insert<{ id: string }>("recipes", {
      family_id: familyId,
      title,
      description: str(args, "description", false) || null,
      instructions: instructions || null,
      prep_time_min: int("prep_time_min"),
      cook_time_min: int("cook_time_min"),
      servings: int("servings"),
      cuisine: str(args, "cuisine", false) || null,
      tags: lines("tags"),
      notes: str(args, "notes", false) || null,
      source_url: sourceUrl,
      source_id: str(args, "source_id", false) || null,
      created_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "recipe", id: row.id, repeat: false, link: "https://family-coordinator.vercel.app/meal-plans" };
  },
  async save_idea(db, userId, familyId, args) {
    const kidName = str(args, "kid", false);
    const kid = kidName ? await resolveKid(db, familyId, kidName) : null;
    const details = args.details && typeof args.details === "object" && !Array.isArray(args.details) ? args.details : {};
    const row = await db.insert<{ id: string }>("ideas", {
      family_id: familyId,
      kind: oneOf(args, "kind", IDEA_KINDS),
      title: str(args, "title").slice(0, 200),
      summary: str(args, "summary", false) || null,
      details,
      kid_id: kid?.id ?? null,
      source_id: str(args, "source_id", false) || null,
      tags: Array.isArray(args.tags) ? (args.tags as unknown[]).map(String).filter(Boolean).slice(0, 20) : [],
      created_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "idea", id: row.id, link: "https://family-coordinator.vercel.app/ideas" };
  },
  async update_idea(db, _userId, familyId, args) {
    const id = str(args, "idea_id");
    const status = oneOf(args, "status", ["saved", "planned", "done", "dropped"]);
    const eventId = str(args, "event_id", false) || null;
    if (eventId) {
      const ev = await db.select("family_events", `select=id&id=eq.${encodeURIComponent(eventId)}&family_id=eq.${familyId}`);
      if (ev.length !== 1) throw new ToolError(`no event ${eventId} in this family`);
    }
    const rows = await db.update<{ id: string; title: string }>(
      "ideas",
      `id=eq.${encodeURIComponent(id)}&family_id=eq.${familyId}&select=id,title`,
      { status, ...(eventId ? { planned_event_id: eventId } : {}), updated_at: new Date().toISOString() }
    );
    if (rows.length !== 1) throw new ToolError(`no idea ${id} in this family; call list_ideas for ids`);
    return { recorded: "idea_status", id, title: rows[0].title, status };
  },
  async list_ideas(db, _userId, familyId, args) {
    const kind = str(args, "kind", false);
    const status = str(args, "status", false);
    if (kind && !IDEA_KINDS.includes(kind)) throw new ToolError(`kind must be one of ${IDEA_KINDS.join(", ")}`);
    return db.select(
      "ideas",
      `select=id,kind,title,summary,tags,status,details,created_at,kids(name),shared_sources(url,author)` +
        `&family_id=eq.${familyId}` +
        (kind ? `&kind=eq.${kind}` : "") +
        (status ? `&status=eq.${encodeURIComponent(status)}` : `&status=in.(saved,planned)`) +
        `&order=created_at.desc&limit=50`
    );
  },
  async log_kid_moment(db, userId, familyId, args) {
    const kid = await resolveKid(db, familyId, str(args, "kid"));
    const kind = oneOf(args, "kind", ["moment", "milestone", "insight"]);
    const area = str(args, "area", false) || "general";
    if (!MOMENT_AREAS.includes(area)) throw new ToolError(`area must be one of ${MOMENT_AREAS.join(", ")}`);
    const observedAt = requiredTimestamp(args, "observed_at");
    if (Date.parse(observedAt) > Date.now() + 5 * 60_000) throw new ToolError("observed_at is in the future");
    const row = await db.insert<{ id: string }>("kid_milestones", {
      family_id: familyId,
      kid_id: kid.id,
      kind,
      milestone_type: area,
      notes: str(args, "note"),
      logged_at: observedAt,
      source_id: str(args, "source_id", false) || null,
      recorded_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return { recorded: "kid_moment", id: row.id, kid: kid.name };
  },
  async inbox_pending(db, _userId, familyId, args) {
    const limit = Math.min(25, Math.max(1, Number(args.limit ?? 10) || 10));
    return db.select(
      "captures",
      `select=id,kind,text,source_url,created_at,users:created_by_user_id(full_name)` +
        `&family_id=eq.${familyId}&kind=in.(link,question)&status=eq.new&completed_at=is.null` +
        `&order=created_at.asc&limit=${limit}`
    );
  },
  async answer_inbox(db, _userId, familyId, args) {
    const id = str(args, "capture_id");
    const answer = str(args, "answer").slice(0, 8000);
    const status = args.status === undefined ? "answered" : oneOf(args, "status", ["answered", "failed"]);
    const rows = await db.update<{ id: string }>(
      "captures",
      `id=eq.${encodeURIComponent(id)}&family_id=eq.${familyId}&kind=in.(link,question)&select=id`,
      { status, answer, answered_at: new Date().toISOString(), answered_by: WRITTEN_BY }
    );
    if (rows.length !== 1) throw new ToolError(`no inbox item ${id}; call inbox_pending for ids`);
    return { recorded: "inbox_answer", id, status };
  },
  async draft_email(db, userId, familyId, args) {
    const list = (k: string) => (Array.isArray(args[k]) ? (args[k] as unknown[]).map((x) => String(x).trim().toLowerCase()).filter(Boolean) : []);
    const to = list("to");
    const cc = list("cc");
    const bad = [...to, ...cc].filter((a) => !EMAIL_RE.test(a));
    if (!to.length) throw new ToolError("to needs at least one address");
    if (bad.length) throw new ToolError(`not an email address: ${bad.join(", ")}`);
    const sendFrom = args.send_from === undefined ? "fernando" : oneOf(args, "send_from", ["fernando", "yenny"]);
    const row = await db.insert<{ id: string }>("email_drafts", {
      family_id: familyId,
      to_addresses: to,
      cc_addresses: cc,
      subject: str(args, "subject").slice(0, 300),
      body: str(args, "body").slice(0, 20000),
      why: str(args, "why", false) || null,
      send_from: sendFrom,
      reply_to_thread: str(args, "reply_to_thread", false) || null,
      capture_id: str(args, "capture_id", false) || null,
      requested_by_user_id: userId,
      written_by: WRITTEN_BY,
    });
    return {
      recorded: "email_draft",
      id: row.id,
      status: "waiting for approval",
      sent: false,
      approve_in: "https://family-coordinator.vercel.app/home",
      note: "Not sent. A person approves it in the app; only then can it be sent.",
    };
  },
  async emails_to_send(db, _userId, familyId) {
    return db.select(
      "email_drafts",
      `select=id,to_addresses,cc_addresses,subject,body,send_from,reply_to_thread,approved_at,approver:approved_by_user_id(full_name)` +
        `&family_id=eq.${familyId}&status=eq.approved&order=approved_at.asc&limit=20`
    );
  },
  async mark_email_sent(db, _userId, familyId, args) {
    const id = str(args, "draft_id");
    const rows = await db.update<{ id: string }>(
      "email_drafts",
      `id=eq.${encodeURIComponent(id)}&family_id=eq.${familyId}&status=eq.approved&select=id`,
      { status: "sent", sent_at: new Date().toISOString(), gmail_message_id: str(args, "gmail_message_id").slice(0, 200) }
    );
    if (rows.length !== 1) throw new ToolError(`no approved, unsent email ${id}; only emails a person approved in the app can be marked sent`);
    return { recorded: "email_sent", id };
  },
  async care_status(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const [profile, logs, meds] = await Promise.all([
      db.select<{ delivered_on: string | null; delivery_type: string | null }>("care_profiles", `select=delivered_on,delivery_type&person_user_id=eq.${person.id}`),
      db.select<{ kind: string; at: string; payload: Record<string, unknown> }>(
        "care_logs",
        `select=kind,at,payload&person_user_id=eq.${person.id}&family_id=eq.${familyId}&at=gte.${encodeURIComponent(since)}&order=at.desc&limit=200`
      ),
      db.select("v_care_medication_status", `select=name,dose,interval_hours,last_dose_at,next_due_at&person_user_id=eq.${person.id}&active=eq.true`),
    ]);
    const readings = logs
      .filter((l) => l.kind === "bp")
      .slice(0, 10)
      .map((l) => {
        const s = Number(l.payload.systolic);
        const d = Number(l.payload.diastolic);
        const band = bpBand(s, d);
        return { at: l.at, reading: `${s}/${d}`, pulse: l.payload.pulse ?? null, band: BP_ACTION[band].label, action: BP_ACTION[band].action };
      });
    const checkin = logs.find((l) => l.kind === "checkin");
    const latest = readings[0] ? parseBp(String(logs.find((l) => l.kind === "bp")!.payload.systolic), String(logs.find((l) => l.kind === "bp")!.payload.diastolic)) : null;
    return {
      person: person.name,
      delivered_on: profile[0]?.delivered_on ?? null,
      delivery_type: profile[0]?.delivery_type ?? null,
      bp_readings: readings,
      medicines: meds,
      last_checkin: checkin ? { at: checkin.at, answers: checkin.payload } : null,
      warnings: checkin ? checkInWarnings(checkin.payload as CheckIn, latest) : [],
      notes: logs.filter((l) => l.kind === "note").slice(0, 10).map((l) => ({ at: l.at, text: l.payload.text })),
      sources_note: "Thresholds: Preeclampsia Foundation (blood pressure), AWHONN POST-BIRTH warning signs. General guidance, not a diagnosis.",
    };
  },
  async log_bp(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const bp = parseBp(String(args.systolic ?? ""), String(args.diastolic ?? ""));
    if (!bp) throw new ToolError("systolic and diastolic must be plausible whole numbers (top then bottom)");
    const pulse = Number.isInteger(args.pulse) ? (args.pulse as number) : null;
    const row = await db.insert<{ id: string }>("care_logs", {
      family_id: familyId,
      person_user_id: person.id,
      kind: "bp",
      at: requiredTimestamp(args, "taken_at"),
      payload: { ...bp, pulse },
      written_by: WRITTEN_BY,
    });
    const band = bpBand(bp.systolic, bp.diastolic);
    return { recorded: "bp", id: row.id, reading: `${bp.systolic}/${bp.diastolic}`, band: BP_ACTION[band].label, action: BP_ACTION[band].action, source: "https://www.preeclampsia.org/blood-pressure" };
  },
  async add_care_medication(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const interval = args.interval_hours === undefined || args.interval_hours === null ? null : Number(args.interval_hours);
    if (interval !== null && (!Number.isFinite(interval) || interval <= 0 || interval > 168)) throw new ToolError("interval_hours must be between 0 and 168");
    const row = await db.insert<{ id: string }>("care_medications", {
      family_id: familyId,
      person_user_id: person.id,
      name: str(args, "name"),
      dose: str(args, "dose", false) || null,
      interval_hours: interval,
      purpose: str(args, "purpose", false) || null,
      written_by: WRITTEN_BY,
    });
    return { recorded: "care_medication", id: row.id };
  },
  async log_care_dose(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const wanted = str(args, "medicine").toLowerCase();
    const meds = await db.select<{ id: string; name: string; dose: string | null }>(
      "care_medications",
      `select=id,name,dose&person_user_id=eq.${person.id}&active=eq.true`
    );
    const hits = meds.filter((m) => m.name.toLowerCase() === wanted || m.name.toLowerCase().startsWith(wanted));
    if (hits.length !== 1)
      throw new ToolError(hits.length ? `"${wanted}" matches more than one medicine` : `no tracked medicine "${wanted}". Tracked: ${meds.map((m) => m.name).join(", ") || "none"} — add it with add_care_medication`);
    const m = hits[0];
    const row = await db.insert<{ id: string }>("care_logs", {
      family_id: familyId,
      person_user_id: person.id,
      kind: "dose",
      at: requiredTimestamp(args, "taken_at"),
      payload: { medication_id: m.id, name: m.name, ...(m.dose ? { dose: m.dose } : {}) },
      written_by: WRITTEN_BY,
    });
    return { recorded: "dose", id: row.id, medicine: m.name };
  },
  async log_checkin(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const KEYS = ["headache", "headache_lying", "headache_after_meds", "vision_changes", "pain", "temp_f", "bleeding", "incision", "leg", "mood", "urgent", "note"];
    const answers = Object.fromEntries(Object.entries(args).filter(([k, v]) => KEYS.includes(k) && v !== undefined && v !== null)) as CheckIn;
    const row = await db.insert<{ id: string }>("care_logs", {
      family_id: familyId,
      person_user_id: person.id,
      kind: "checkin",
      at: requiredTimestamp(args, "at"),
      payload: answers,
      written_by: WRITTEN_BY,
    });
    const last = await db.select<{ payload: Record<string, unknown> }>(
      "care_logs",
      `select=payload&person_user_id=eq.${person.id}&kind=eq.bp&order=at.desc&limit=1`
    );
    const bp = last[0] ? parseBp(String(last[0].payload.systolic), String(last[0].payload.diastolic)) : null;
    return { recorded: "checkin", id: row.id, warnings: checkInWarnings(answers, bp) };
  },
  async add_care_note(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const row = await db.insert<{ id: string }>("care_logs", {
      family_id: familyId,
      person_user_id: person.id,
      kind: "note",
      at: optionalTimestamp(args, "at") ?? new Date().toISOString(),
      payload: { text: str(args, "text") },
      written_by: WRITTEN_BY,
    });
    return { recorded: "note", id: row.id };
  },
  async log_food(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    if (typeof args.estimated !== "boolean") throw new ToolError("estimated is required: true when you estimated the numbers");
    const payload = nutrition(() =>
      foodPayload({
        name: args.name,
        meal: args.meal,
        servings: args.servings,
        nutrients: args.nutrients,
        estimated: args.estimated,
        source: args.estimated ? "claude_estimate" : "label",
        seafood_oz: args.seafood_oz,
      })
    );
    const eatenAt = requiredTimestamp(args, "eaten_at");
    const row = await db.insert<{ id: string }>("care_logs", {
      family_id: familyId,
      person_user_id: person.id,
      kind: "food",
      at: eatenAt,
      payload,
      written_by: WRITTEN_BY,
    });
    const tz = await familyTz(db, familyId);
    const summary = await nutritionDay(db, familyId, person, localDate(Date.parse(eatenAt), tz), tz);
    return { recorded: "food", id: row.id, estimated: payload.estimated === true, today: summary.main, still_short: summary.still_short };
  },
  async log_activity(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const payload = nutrition(() =>
      movePayload({ activity: args.activity, minutes: args.minutes, steps: args.steps, note: args.note, source: "claude_chat" })
    );
    const row = await db.insert<{ id: string }>("care_logs", {
      family_id: familyId,
      person_user_id: person.id,
      kind: "move",
      at: requiredTimestamp(args, "at"),
      payload,
      written_by: WRITTEN_BY,
    });
    return { recorded: "activity", id: row.id, minutes: payload.minutes };
  },
  async nutrition_today(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const tz = await familyTz(db, familyId);
    const date = str(args, "date", false) || localDate(Date.now(), tz);
    return nutritionDay(db, familyId, person, date, tz);
  },
  async set_food_goal(db, _userId, familyId, args) {
    const person = await resolvePerson(db, str(args, "person"));
    const tz = await familyTz(db, familyId);
    const startDate = str(args, "start_date", false) || localDate(Date.now(), tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new ToolError("start_date must be YYYY-MM-DD");
    const current = await db.select<{ daily_kcal_target: number | null; micronutrient_targets: Nutrients | null }>(
      "person_nutrition_targets",
      `select=daily_kcal_target,micronutrient_targets&user_id=eq.${person.id}&start_date=lte.${startDate}&order=start_date.desc,created_at.desc&limit=1`
    );
    let kcal = current[0]?.daily_kcal_target ?? null;
    if (args.kcal !== undefined && args.kcal !== null) {
      const k = Number(args.kcal);
      if (k === 0) kcal = null;
      else if (!Number.isInteger(k) || k < 1000 || k > 5000) throw new ToolError("kcal must be a whole number between 1000 and 5000 (0 clears it)");
      else kcal = k;
    }
    const overrides = { ...(current[0]?.micronutrient_targets ?? {}), ...nutrition(() => cleanNutrients(args.targets)) };
    delete (overrides as Record<string, unknown>).kcal;
    const row = await db.insert<{ id: string }>("person_nutrition_targets", {
      family_id: familyId,
      user_id: person.id,
      start_date: startDate,
      daily_kcal_target: kcal,
      micronutrient_targets: Object.keys(overrides).length ? overrides : null,
      notes: str(args, "note", false) || null,
    });
    return { recorded: "food_goal", id: row.id, from: startDate, kcal, targets: overrides };
  },
};

/** MoneyError is the model's to fix, like any other bad argument. */
function cents<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof MoneyError) throw new ToolError(e.message);
    throw e;
  }
}

/** Integer cents from the database as "$1,234.56"; a malformed value is a server fault, not the model's. */
function money(value: unknown, opts: { signed?: boolean } = {}): string | null {
  return formatCents(value, opts);
}

/**
 * A caller-supplied calendar date, never defaulted — the date a balance was
 * true is information only the user has, same rule as requiredTimestamp.
 */
function requiredDate(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    throw new ToolError(
      `${key} is required and is deliberately not defaulted to today. It records the date the ` +
        `balance was true (a statement date, or the day they looked). Ask them for it.`
    );
  }
  if (typeof v !== "string" || !isCalendarDate(v.trim())) {
    throw new ToolError(`${key} must be a date as YYYY-MM-DD (got "${String(v)}")`);
  }
  return v.trim();
}

/** SettleError is the model's to fix, like any other bad argument. */
function settleFields<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof SettleError) throw new ToolError(e.message);
    throw e;
  }
}

/** NutritionError is the model's to fix, like any other bad argument. */
function nutrition<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof NutritionError) throw new ToolError(e.message);
    throw e;
  }
}

type DoneKind = "chore" | "task" | "decision";
type DoneCandidate = { id: string; kind: DoneKind; item: string; due_on: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MATCH_STOPWORDS = new Set(["the", "a", "an", "to", "of", "and", "is", "it", "done"]);

/** Validate blocks for add_schedule_blocks. Work-photo blocks lose any title before they leave here. */
export function scheduleBlocksInput(raw: unknown, source: string, from: string, to: string, personId: string): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) throw new ToolError("blocks must be an array (it can be empty: an empty range)");
  if (raw.length > 400) throw new ToolError("at most 400 blocks per call; split the range");
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (!(toMs > fromMs)) throw new ToolError("to must be after from");
  if (toMs - fromMs > 62 * 86_400_000) throw new ToolError("the range can be at most 62 days");
  // A shared Google calendar shows the same event to both parents, and a
  // recurring series can repeat an id: key each copy by person and start.
  const seen = new Set<string>();
  return raw.map((b, i) => {
    if (!b || typeof b !== "object") throw new ToolError(`block ${i + 1} must be an object`);
    const r = b as Record<string, unknown>;
    const s = typeof r.starts_at === "string" ? Date.parse(r.starts_at) : NaN;
    const e = typeof r.ends_at === "string" ? Date.parse(r.ends_at) : NaN;
    if (Number.isNaN(s) || Number.isNaN(e)) throw new ToolError(`block ${i + 1}: starts_at and ends_at must be ISO-8601`);
    if (e <= s) throw new ToolError(`block ${i + 1}: ends before it starts`);
    if (s < fromMs || s >= toMs) throw new ToolError(`block ${i + 1} starts outside from..to; widen the range`);
    const kind = (r.kind as string | undefined) ?? (source === "google" ? "event" : "busy");
    const allowed = source === "work_photo" ? ["busy", "family_hold"] : ["busy", "family_hold", "event"];
    if (!allowed.includes(kind)) throw new ToolError(`block ${i + 1}: kind must be one of ${allowed.join(", ")}`);
    const text = (k: string, max: number) => (typeof r[k] === "string" && (r[k] as string).trim() ? (r[k] as string).trim().slice(0, max) : null);
    const work = source === "work_photo";
    return {
      starts_at: new Date(s).toISOString(),
      ends_at: new Date(e).toISOString(),
      all_day: r.all_day === true,
      kind,
      label: work ? null : text("label", 200),
      calendar: work ? null : text("calendar", 80),
      external_id: (() => {
        const id = source === "google" ? text("external_id", 300) : null;
        if (!id) return null;
        let key = `${personId}:${id}`;
        if (seen.has(key)) key = `${key}@${new Date(s).toISOString()}`;
        seen.add(key);
        return key;
      })(),
    };
  });
}

/** What family_schedule returns: per day, events with per-parent work status, plus outside calendars. */
export function familyScheduleView(input: {
  tz: string;
  fromMs: number;
  toMs: number;
  members: Array<{ user_id: string; users: { full_name: string | null } | null }>;
  kids: Array<{ id: string; name: string }>;
  events: FamilyEvent[];
  blocks: Block[];
  imports: Array<Import & { imported_at?: string }>;
}) {
  const { tz, fromMs, toMs, members, kids, events, blocks, imports } = input;
  const time = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  const adults = members.map((m) => ({ id: m.user_id, name: (m.users?.full_name ?? "Someone").split(" ")[0] }));
  const kidName = (id: string | null) => kids.find((k) => k.id === id)?.name ?? null;
  const byDay = new Map<string, { date: string; family_events: unknown[]; google: unknown[]; work_busy: Record<string, string[]> }>();
  const day = (ms: number) => {
    const d = zonedDate(ms, tz);
    if (!byDay.has(d)) byDay.set(d, { date: d, family_events: [], google: [], work_busy: {} });
    return byDay.get(d)!;
  };
  const toWork: Array<{ person: string; event: string; when: string; ics: string }> = [];
  for (const e of events) {
    const s = Date.parse(e.starts_at);
    const work = Object.fromEntries(adults.map((a) => [a.name, workStatus(e, a.id, blocks, imports)]));
    const label = `${kidName(e.kid_id) ? `${kidName(e.kid_id)}: ` : ""}${e.title}`;
    day(s).family_events.push({ id: e.id, title: label, kind: e.kind, from: time(s), to: time(eventEnd(e)), location: e.location, work });
    for (const a of adults) {
      if (work[a.name] === "open") toWork.push({ person: a.name, event: label, when: `${zonedDate(s, tz)} ${time(s)}`, ics: `https://family-coordinator.vercel.app/api/calendar/event/${e.id}` });
    }
  }
  for (const b of blocks) {
    const s = Math.max(Date.parse(b.starts_at), fromMs);
    if (s >= toMs) continue;
    const who = adults.find((a) => a.id === b.person_user_id)?.name ?? "Family";
    if (b.source === "work_photo") {
      const d = day(s);
      (d.work_busy[who] ??= []).push(b.all_day ? "all day" : `${time(Date.parse(b.starts_at))}–${time(Date.parse(b.ends_at))}${b.kind === "family_hold" ? " (held for family)" : ""}`);
    } else {
      day(s).google.push({ who, title: b.label ?? "Busy", calendar: b.calendar, when: b.all_day ? "all day" : `${time(Date.parse(b.starts_at))}–${time(Date.parse(b.ends_at))}` });
    }
  }
  const lastSynced = (source: string) =>
    Object.fromEntries(
      adults.map((a) => [a.name, imports.filter((i) => i.source === source && i.person_user_id === a.id).map((i) => i.imported_at ?? i.range_to).sort().pop() ?? null])
    );
  return {
    time_zone: tz,
    days: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    add_to_work_calendar: toWork,
    work_calendar_read: lastSynced("work_photo"),
    google_synced: lastSynced("google"),
    note: "work: held = already on their work calendar · clash = a work meeting overlaps · open = not on it yet · unknown = that day of their work calendar hasn't been read",
  };
}

const EMAIL_RE = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;
const VIDEO_PLATFORMS = ["instagram", "tiktok", "youtube"];
const IDEA_KINDS = ["trip", "activity", "place", "gift", "purchase", "parenting", "home", "other"];
const MOMENT_AREAS = ["motor_gross", "motor_fine", "language_speech", "cognitive", "social_emotional", "self_care", "physical_growth", "creative", "general"];
const TRACKING = /^(utm_|igsh|igshid|hvrq|fbclid|gclid|si$|feature$|ref$|ref_src$)/i;

/** A shared link without its tracking parameters, so the same reel shared twice is one source. */
export function cleanUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new ToolError(`"${raw}" isn't a link`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new ToolError("only http(s) links can be saved");
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = "";
  if (/(^|\.)instagram\.com$/.test(u.hostname)) {
    u.hostname = "www.instagram.com";
    u.search = "";
    if (!u.pathname.endsWith("/")) u.pathname += "/";
  }
  return u.toString();
}

export function platformOf(url: string): string {
  const h = new URL(url).hostname;
  if (/instagram\.com$/.test(h)) return "instagram";
  if (/tiktok\.com$/.test(h)) return "tiktok";
  if (/(youtube\.com|youtu\.be)$/.test(h)) return "youtube";
  return "web";
}

/** Firecrawl credits the family's intake has spent so far (the household budget is set in the skill). */
async function creditsUsed(db: UserClient, familyId: string): Promise<number> {
  const rows = await db.select<{ credits_spent: number }>("shared_sources", `select=credits_spent&family_id=eq.${familyId}&credits_spent=gt.0`);
  return rows.reduce((a, r) => a + (Number(r.credits_spent) || 0), 0);
}

function sourceFields(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const text = (k: string, max: number) => {
    const v = args[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, max);
  };
  text("title", 300);
  text("author", 200);
  text("caption", 10000);
  text("transcript", 100000);
  text("language", 10);
  text("weak_points", 4000);
  if (args.extraction_path !== undefined) out.extraction_path = oneOf(args, "extraction_path", ["caption", "oriane", "whisper", "page", "told"]);
  if (args.duration_s !== undefined) out.duration_s = Math.round(Number(args.duration_s)) || null;
  if (args.credits_spent !== undefined) {
    const c = Math.round(Number(args.credits_spent));
    if (!Number.isFinite(c) || c < 0) throw new ToolError("credits_spent must be 0 or more");
    out.credits_spent = c;
  }
  return out;
}

export function normalizeItem(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Which open items a free-text name points at. Every meaningful word of the
 * query must appear in the item; an exact name wins outright. Pure, so it is
 * unit-tested without a database.
 */
export function matchDoneCandidates(query: string, pool: DoneCandidate[]): DoneCandidate[] {
  const q = normalizeItem(query);
  if (!q) return [];
  const exact = pool.filter((c) => normalizeItem(c.item) === q);
  if (exact.length > 0) return exact;
  const words = q.split(" ").filter((w) => !MATCH_STOPWORDS.has(w));
  if (words.length === 0) return [];
  return pool.filter((c) => {
    const name = normalizeItem(c.item);
    return words.every((w) => name.includes(w));
  });
}

/** Everything that can be ticked off: what is due, plus undated open decisions. */
async function donePool(db: UserClient, familyId: string): Promise<DoneCandidate[]> {
  const [due, decisions] = await Promise.all([
    db.select<{ kind: DoneKind; source_id: string; item: string; due_on: string | null }>(
      "v_whats_due",
      `select=kind,source_id,item,due_on&family_id=eq.${familyId}&order=due_on.asc`
    ),
    db.select<{ id: string; decision: string }>(
      "v_memory_decisions_open",
      `select=id,decision&family_id=eq.${familyId}&due_at=is.null`
    ),
  ]);
  return [
    ...due.map((r) => ({ id: r.source_id, kind: r.kind, item: r.item, due_on: r.due_on })),
    ...decisions.map((d) => ({ id: d.id, kind: "decision" as const, item: d.decision, due_on: null })),
  ];
}

async function findDoneTarget(
  db: UserClient,
  familyId: string,
  id: string,
  item: string
): Promise<DoneCandidate | { changed: false; matches: DoneCandidate[]; note: string }> {
  if (!id && !item) throw new ToolError("give item (its name) or id (source_id from whats_due)");
  if (id && !UUID_RE.test(id)) throw new ToolError(`id must be a source_id uuid from whats_due (got "${id}")`);
  const pool = await donePool(db, familyId);

  if (id) {
    const hit = pool.find((c) => c.id === id);
    if (!hit) throw new ToolError(`nothing open with id ${id} — it may already be done. Check whats_due.`);
    return hit;
  }

  const matches = matchDoneCandidates(item, pool);
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) {
    throw new ToolError(`nothing open matches "${item}". Check whats_due for the exact name, or add it first.`);
  }
  return {
    changed: false,
    matches: matches.slice(0, 10),
    note: "More than one item matches, so nothing was marked done. Ask which one, then call again with its id.",
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isoDay(v: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ToolError(`${field} must be YYYY-MM-DD`);
  return v;
}

function countBy(xs: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[x] = (out[x] ?? 0) + 1;
  return out;
}

/** A budget category by its name or key, case-insensitive; lists the choices when it isn't one. */
async function resolveCategory(db: UserClient, familyId: string, nameOrKey: string): Promise<{ key: string; label: string }> {
  const wanted = nameOrKey.trim().toLowerCase();
  if (!wanted) throw new ToolError("category is required");
  const groups = await db.select<{ key: string; label: string }>("fin_groups", `select=key,label&family_id=eq.${familyId}&order=sort.asc`);
  const hit = groups.find((g) => g.key === wanted || g.label.toLowerCase() === wanted);
  if (!hit) throw new ToolError(`"${nameOrKey}" isn't a category. Choose one of: ${groups.map((g) => g.label).join(", ")}`);
  return hit;
}

async function familyTz(db: UserClient, familyId: string): Promise<string> {
  const rows = await db.select<{ timezone: string | null }>("families", `select=timezone&id=eq.${familyId}`);
  return rows[0]?.timezone || "America/New_York";
}

/** One person's food and movement for a local day, against her targets. */
async function nutritionDay(db: UserClient, familyId: string, person: { id: string; name: string }, date: string, tz: string) {
  const [start, end] = nutrition(() => localDayBounds(date, tz));
  const weekStart = end - 7 * 86_400_000;
  const [profiles, goals, food, move] = await Promise.all([
    db.select<{ lactating: boolean; delivery_type: string | null; exercise_cleared_on: string | null; conditions: string[] }>(
      "care_profiles",
      `select=lactating,delivery_type,exercise_cleared_on,conditions&person_user_id=eq.${person.id}`
    ),
    db.select<{ daily_kcal_target: number | null; micronutrient_targets: Nutrients | null; start_date: string; notes: string | null }>(
      "person_nutrition_targets",
      `select=daily_kcal_target,micronutrient_targets,start_date,notes&user_id=eq.${person.id}&start_date=lte.${date}&order=start_date.desc,created_at.desc&limit=1`
    ),
    db.select<{ at: string; payload: FoodPayload }>(
      "care_logs",
      `select=at,payload&family_id=eq.${familyId}&person_user_id=eq.${person.id}&kind=eq.food` +
        `&at=gte.${encodeURIComponent(new Date(weekStart).toISOString())}&at=lt.${encodeURIComponent(new Date(end).toISOString())}&order=at.asc&limit=500`
    ),
    db.select<{ at: string; payload: MovePayload }>(
      "care_logs",
      `select=at,payload&family_id=eq.${familyId}&person_user_id=eq.${person.id}&kind=eq.move` +
        `&at=gte.${encodeURIComponent(new Date(weekStart).toISOString())}&at=lt.${encodeURIComponent(new Date(end).toISOString())}&order=at.asc&limit=500`
    ),
  ]);
  const profile = profiles[0] ?? null;
  const goal = goals[0];
  const targets = targetsFor(!!profile?.lactating, { kcal: goal?.daily_kcal_target, overrides: goal?.micronutrient_targets });
  const today = food.filter((r) => Date.parse(r.at) >= start);
  const rows = progress(dayTotals(today), targets).map((r) => ({
    nutrient: r.key,
    value: r.value,
    unit: r.unit,
    target: r.target?.value ?? null,
    target_from: r.target ? (r.target.from === "goal" ? "her own goal" : "breastfeeding intake (RDA/AI)") : null,
    percent: r.share === null ? null : Math.round(r.share * 100),
    from_foods: `${r.covered} of ${r.entries}`,
  }));
  const gate = exerciseGate(profile);
  const seafood = food.reduce((s, r) => s + (Number(r.payload.seafood_oz) || 0), 0);
  return {
    person: person.name,
    date,
    breastfeeding_targets: !!profile?.lactating,
    foods: today.map((r) => ({ at: r.at, name: r.payload.name, meal: r.payload.meal ?? null, estimated: r.payload.estimated === true })),
    main: rows.filter((r) => ["protein_g", "fiber_g", "kcal"].includes(r.nutrient)),
    vitamins_minerals: rows.filter((r) => !["protein_g", "fiber_g", "kcal"].includes(r.nutrient)),
    still_short: rows.filter((r) => r.percent !== null && r.percent < 100 && ["protein_g", "fiber_g", "kcal"].includes(r.nutrient)).map((r) => r.nutrient),
    seafood_oz_last_7_days: profile?.lactating ? { value: seafood, guidance_oz: `${SEAFOOD.minOz}-${SEAFOOD.maxOz}` } : undefined,
    movement: {
      minutes_today: minutesSince(move, start, end),
      minutes_last_7_days: minutesSince(move, weekStart, end),
      weekly_goal: gate.gated ? null : WEEKLY_MINUTES,
      exercise_cleared_on: profile?.exercise_cleared_on ?? null,
      guidance: gate.text,
    },
    guidance: {
      calories: CALORIE_GUIDANCE.map((g) => `${g.text} (${g.source.title})`),
      seafood: SEAFOOD.text,
      supplements: SUPPLEMENT_NOTE.text,
      rheumatoid_arthritis: profile?.conditions?.includes("rheumatoid_arthritis") ? RA_GUIDANCE.map((g) => `${g.text} (${g.strength})`) : undefined,
    },
    goal_note: goal?.notes ?? null,
    expert_practice: {
      note:
        "Dr. Gabrielle Lyon and Dr. Stacy Sims, quoted from their own pages. Neither has published guidance for breastfeeding, " +
        "post-cesarean recovery or RA; present these as their general practice, attributed, alongside — not instead of — the published intakes.",
      protein_by_meal: proteinByMeal(today).map((m) => ({ ...m, reaches_30g: m.meal !== "snack" ? m.grams >= PER_MEAL_PROTEIN : null })),
      per_meal: PER_MEAL_NOTES.map((n) => ({ who: n.who, says: n.quote, source: n.source.url })),
      protein_goal_methods: Object.values(PROTEIN_METHODS).map((m) => ({
        who: m.id,
        rule: m.summary,
        weight: m.weightBasis === "goal" ? "her goal weight — ask her; never assume one" : "her current weight — ask her",
        says: m.quote,
        source: m.source.url,
      })),
      movement: (gate.gated ? BEFORE_CLEARANCE : AFTER_CLEARANCE).map((n) => ({ who: n.who, says: n.quote, source: n.source.url })),
      not_applied_here: NOT_APPLIED.map((n) => n.text),
    },
    note: "Published intakes, not a plan for her. Totals only count what was logged; estimated entries are Claude's guesses.",
  };
}

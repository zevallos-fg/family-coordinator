"use server";

import { revalidatePath } from "next/cache";
import * as Sentry from "@sentry/nextjs";

import { ok, err } from "@/lib/skill-action-result";
import type { ActionResult } from "@/lib/skill-action-result";
import { familyForAction } from "@/lib/auth/current-family";
import { financeClient } from "@/lib/finance/ui-server";
import {
  isDebtKind,
  isMissingRelation,
  isOwnerLabel,
  localDate,
  parseAprToBps,
  parseDollarsToCents,
  parseDueDay,
} from "@/lib/finance/ui";
import { callSlug, longDate, wikiLinks, withAnswer } from "@/lib/finance/call";

const PATH = "/finance";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GROUP_KEY = /^[a-z0-9_]{1,40}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type DbError = { code?: string; message: string };

/** One sentence per failure, with "the tables aren't there" kept apart from "the write failed". */
function dbFailure(action: string, what: string, error: DbError): ActionResult<never> {
  if (isMissingRelation(error)) {
    return err(
      "not_set_up",
      `Couldn't ${what}: the money tables aren't set up in this database yet.`,
      error.message
    );
  }
  if (error.code === "P0002") {
    return err("not_found", `Couldn't ${what}: it isn't visible to this household any more. Reload and try again.`, error.message);
  }
  if (error.code === "23503") {
    // Foreign key: an unknown group key, or an id from another household.
    return err("bad_reference", `Couldn't ${what}: ${error.message}`, error.message);
  }
  if (error.code === "42501") {
    return err("forbidden", `Couldn't ${what}: this account isn't allowed to change it.`, error.message);
  }
  Sentry.captureException(new Error(error.message), { extra: { action, code: error.code } });
  return err("db_error", `Couldn't ${what}. Nothing was changed. Try again.`, error.message);
}

/** RLS filters an update it refuses down to zero rows, with no error. Say so instead of "saved". */
function notChanged(what: string): ActionResult<never> {
  return err("not_found", `Couldn't find ${what} in this household, so nothing was changed. Reload and try again.`, "0 rows updated");
}

function unexpected(action: string, error: unknown): ActionResult<never> {
  Sentry.captureException(error, { extra: { action } });
  return err("unknown", "Something went wrong, so nothing was saved. Try again.", String(error));
}

function field(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function optionalId(formData: FormData, name: string): string | null | "invalid" {
  const v = field(formData, name);
  if (v === "") return null;
  return UUID.test(v) ? v : "invalid";
}

async function context() {
  const family = await familyForAction();
  if (!family.ok) return { ok: false as const, result: err("no_family", family.error, family.error) };
  const supabase = await financeClient();
  return { ok: true as const, supabase, familyId: family.context.familyId, userId: family.context.userId };
}

// ---------------------------------------------------------------------------
// Debts
// ---------------------------------------------------------------------------

/** Create a debt, or update it when the form carries an `id`. */
export async function saveDebt(formData: FormData): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await context();
    if (!ctx.ok) return ctx.result;

    const id = optionalId(formData, "id");
    const name = field(formData, "name");
    const kind = field(formData, "kind");
    const owner = field(formData, "owner_label");
    const apr = parseAprToBps(field(formData, "apr"));
    const minPayment = parseDollarsToCents(field(formData, "min_payment"));
    const dueDay = parseDueDay(field(formData, "due_day"));
    const limit = parseDollarsToCents(field(formData, "credit_limit"));
    const accountId = optionalId(formData, "account_id");

    if (id === "invalid") return err("invalid_input", "That debt couldn't be found. Reload and try again.", "bad id");
    if (!name) return err("invalid_input", "Give the debt a name, like the card or lender.", "name missing");
    if (!isDebtKind(kind)) return err("invalid_input", "Pick what kind of debt this is.", `kind=${kind}`);
    if (!isOwnerLabel(owner)) return err("invalid_input", "Pick whose debt this is.", `owner=${owner}`);
    if (!apr.ok) return err("invalid_input", apr.reason, "apr");
    if (!minPayment.ok) return err("invalid_input", `Minimum payment: ${minPayment.reason}`, "min_payment");
    if (!dueDay.ok) return err("invalid_input", dueDay.reason, "due_day");
    if (!limit.ok) return err("invalid_input", `Credit limit: ${limit.reason}`, "credit_limit");
    if (accountId === "invalid") return err("invalid_input", "That linked account couldn't be found.", "bad account id");

    const values = {
      name,
      kind,
      owner_label: owner,
      apr_bps: apr.value,
      min_payment_cents: minPayment.value,
      due_day: dueDay.value,
      credit_limit_cents: limit.value,
      account_id: accountId,
    };

    if (id) {
      const { data, error } = await ctx.supabase
        .from("fin_debts")
        .update(values)
        .eq("id", id)
        .eq("family_id", ctx.familyId)
        .select("id");
      if (error) return dbFailure("saveDebt", "save that debt", error);
      if (!data || data.length === 0) return notChanged("that debt");
      revalidatePath(PATH, "layout");
      return ok({ id });
    }

    const { data, error } = await ctx.supabase
      .from("fin_debts")
      .insert({ ...values, family_id: ctx.familyId })
      .select("id")
      .single();
    if (error) return dbFailure("saveDebt", "add that debt", error);
    revalidatePath(PATH, "layout");
    return ok({ id: data.id });
  } catch (e) {
    return unexpected("saveDebt", e);
  }
}

/** Hide a debt (paid off, closed) or bring it back. Used by Remove and its Undo. */
export async function setDebtActive(id: string, active: boolean): Promise<ActionResult<void>> {
  try {
    if (!UUID.test(id)) return err("invalid_input", "That debt couldn't be found.", "bad id");
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const { data, error } = await ctx.supabase
      .from("fin_debts")
      .update({ is_active: active })
      .eq("id", id)
      .eq("family_id", ctx.familyId)
      .select("id");
    if (error) return dbFailure("setDebtActive", active ? "restore that debt" : "remove that debt", error);
    if (!data || data.length === 0) return notChanged("that debt");
    revalidatePath(PATH, "layout");
    return ok(undefined as void);
  } catch (e) {
    return unexpected("setDebtActive", e);
  }
}

/**
 * Log a balance for a debt on a date (default today). One manual figure per
 * debt per day: logging again the same day corrects it rather than adding a
 * second row, which is what the unique (debt_id, as_of, source) key implies.
 */
export async function logDebtSnapshot(formData: FormData): Promise<ActionResult<{ debtId: string }>> {
  try {
    const ctx = await context();
    if (!ctx.ok) return ctx.result;

    const debtId = field(formData, "debt_id");
    const balance = parseDollarsToCents(field(formData, "balance"));
    const asOf = field(formData, "as_of") || localDate(new Date());

    if (!UUID.test(debtId)) return err("invalid_input", "Pick which debt this balance is for.", "bad debt id");
    if (!balance.ok) return err("invalid_input", balance.reason, "balance");
    if (balance.value === null) return err("invalid_input", "Enter the balance owed today (0 if it's paid off).", "balance missing");
    if (!ISO_DATE.test(asOf)) return err("invalid_input", "Pick the date of that balance.", `as_of=${asOf}`);
    if (asOf > localDate(new Date())) return err("invalid_input", "That date is in the future.", `as_of=${asOf}`);

    const { error } = await ctx.supabase.from("fin_debt_snapshots").upsert(
      {
        family_id: ctx.familyId,
        debt_id: debtId,
        as_of: asOf,
        balance_cents: balance.value,
        source: "manual",
      },
      { onConflict: "debt_id,as_of,source" }
    );
    if (error) return dbFailure("logDebtSnapshot", "log that balance", error);
    revalidatePath(PATH, "layout");
    return ok({ debtId });
  } catch (e) {
    return unexpected("logDebtSnapshot", e);
  }
}

// ---------------------------------------------------------------------------
// Bills
// ---------------------------------------------------------------------------

/** Create a bill, or update it when the form carries an `id`. */
export async function saveBill(formData: FormData): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await context();
    if (!ctx.ok) return ctx.result;

    const id = optionalId(formData, "id");
    const name = field(formData, "name");
    const owner = field(formData, "owner_label");
    const amount = parseDollarsToCents(field(formData, "amount"));
    const dueDay = parseDueDay(field(formData, "due_day"), true);
    const autopay = formData.get("autopay") === "on" || formData.get("autopay") === "true";
    const payFrom = optionalId(formData, "pay_from_account_id");
    const debtId = optionalId(formData, "debt_id");
    const matchText = field(formData, "match_text") || null;

    if (id === "invalid") return err("invalid_input", "That bill couldn't be found. Reload and try again.", "bad id");
    if (!name) return err("invalid_input", "Give the bill a name.", "name missing");
    if (!isOwnerLabel(owner)) return err("invalid_input", "Pick whose bill this is.", `owner=${owner}`);
    if (!amount.ok) return err("invalid_input", `Amount: ${amount.reason}`, "amount");
    if (!dueDay.ok) return err("invalid_input", dueDay.reason, "due_day");
    if (payFrom === "invalid") return err("invalid_input", "That pay-from account couldn't be found.", "bad account id");
    if (debtId === "invalid") return err("invalid_input", "That linked debt couldn't be found.", "bad debt id");

    const values = {
      name,
      owner_label: owner,
      amount_cents: amount.value,
      due_day: dueDay.value as number,
      autopay,
      pay_from_account_id: payFrom,
      debt_id: debtId,
      match_text: matchText,
    };

    if (id) {
      const { data, error } = await ctx.supabase
        .from("fin_bills")
        .update(values)
        .eq("id", id)
        .eq("family_id", ctx.familyId)
        .select("id");
      if (error) return dbFailure("saveBill", "save that bill", error);
      if (!data || data.length === 0) return notChanged("that bill");
      revalidatePath(PATH, "layout");
      return ok({ id });
    }

    const { data, error } = await ctx.supabase
      .from("fin_bills")
      .insert({ ...values, family_id: ctx.familyId })
      .select("id")
      .single();
    if (error) return dbFailure("saveBill", "add that bill", error);
    revalidatePath(PATH, "layout");
    return ok({ id: data.id });
  } catch (e) {
    return unexpected("saveBill", e);
  }
}

/** Stop tracking a bill, or bring it back. Used by Remove and its Undo. */
export async function setBillActive(id: string, active: boolean): Promise<ActionResult<void>> {
  try {
    if (!UUID.test(id)) return err("invalid_input", "That bill couldn't be found.", "bad id");
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const { data, error } = await ctx.supabase
      .from("fin_bills")
      .update({ is_active: active })
      .eq("id", id)
      .eq("family_id", ctx.familyId)
      .select("id");
    if (error) return dbFailure("setBillActive", active ? "restore that bill" : "remove that bill", error);
    if (!data || data.length === 0) return notChanged("that bill");
    revalidatePath(PATH, "layout");
    return ok(undefined as void);
  } catch (e) {
    return unexpected("setBillActive", e);
  }
}

// ---------------------------------------------------------------------------
// Groups and transactions
// ---------------------------------------------------------------------------

/**
 * Put a transaction in a group (manual override). `null` sends it back to
 * Needs review; that is what Undo does.
 */
export async function setTransactionGroup(
  txnId: string,
  groupKey: string | null
): Promise<ActionResult<void>> {
  try {
    if (!UUID.test(txnId)) return err("invalid_input", "That transaction couldn't be found.", "bad id");
    if (groupKey !== null && !GROUP_KEY.test(groupKey)) {
      return err("invalid_input", "Pick a group from the list.", `group=${groupKey}`);
    }
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const { error } = await ctx.supabase.rpc("fn_fin_set_group", {
      p_txn_id: txnId,
      p_group_key: groupKey,
    });
    if (error) {
      return dbFailure(
        "setTransactionGroup",
        groupKey === null ? "send that back to review" : "file that transaction",
        error
      );
    }
    revalidatePath(PATH, "layout");
    return ok(undefined as void);
  } catch (e) {
    return unexpected("setTransactionGroup", e);
  }
}

/**
 * Put several transactions in one group at once (bulk edit, and Ignore, which
 * files them under "Ignored" so they leave the budget and cash flow). Stops at
 * the first failure and says how many were done.
 */
export async function setTransactionsGroup(
  txnIds: string[],
  groupKey: string
): Promise<ActionResult<{ updated: number }>> {
  try {
    if (!Array.isArray(txnIds) || txnIds.length === 0 || txnIds.length > 200 || !txnIds.every((id) => UUID.test(id))) {
      return err("invalid_input", "Pick between 1 and 200 transactions.", "bad ids");
    }
    if (!GROUP_KEY.test(groupKey)) return err("invalid_input", "Pick a category from the list.", `group=${groupKey}`);
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    let updated = 0;
    for (const id of txnIds) {
      const { error } = await ctx.supabase.rpc("fn_fin_set_group", { p_txn_id: id, p_group_key: groupKey });
      if (error) {
        revalidatePath(PATH, "layout");
        return dbFailure("setTransactionsGroup", `file all of them (${updated} of ${txnIds.length} done)`, error);
      }
      updated++;
    }
    revalidatePath(PATH, "layout");
    return ok({ updated });
  } catch (e) {
    return unexpected("setTransactionsGroup", e);
  }
}

const PURCHASE_STATUSES = ["open", "returning", "returned", "refunded", "kept"] as const;

/** Mark a bought item kept, sent back, returned or refunded (from the Return windows card). */
export async function setPurchaseStatus(
  id: string,
  status: (typeof PURCHASE_STATUSES)[number]
): Promise<ActionResult<void>> {
  try {
    if (!UUID.test(id)) return err("invalid_input", "That item couldn't be found.", "bad id");
    if (!PURCHASE_STATUSES.includes(status)) return err("invalid_input", "Pick a status from the list.", `status=${status}`);
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const { data, error } = await ctx.supabase
      .from("fin_purchases")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("family_id", ctx.familyId)
      .select("id");
    if (error) return dbFailure("setPurchaseStatus", "update that item", error);
    if (!data || data.length === 0) return err("not_found", "That item isn't in this household.", "0 rows");
    revalidatePath(PATH, "layout");
    return ok(undefined as void);
  } catch (e) {
    return unexpected("setPurchaseStatus", e);
  }
}

/** Set a group's monthly limit in dollars; blank clears it ("no limit set"). */
export async function setGroupLimit(
  groupKey: string,
  limit: string | null
): Promise<ActionResult<{ limitCents: number | null }>> {
  try {
    if (!GROUP_KEY.test(groupKey)) return err("invalid_input", "That group couldn't be found.", `group=${groupKey}`);
    const parsed = parseDollarsToCents(limit);
    if (!parsed.ok) return err("invalid_input", parsed.reason, "limit");
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const { data, error } = await ctx.supabase
      .from("fin_groups")
      .update({ monthly_limit_cents: parsed.value })
      .eq("family_id", ctx.familyId)
      .eq("key", groupKey)
      .select("key");
    if (error) return dbFailure("setGroupLimit", "change that limit", error);
    if (!data || data.length === 0) {
      return err("not_found", "That group isn't set up for this household yet, so no limit was saved.", "0 rows");
    }
    revalidatePath(PATH, "layout");
    return ok({ limitCents: parsed.value });
  } catch (e) {
    return unexpected("setGroupLimit", e);
  }
}

// ---------------------------------------------------------------------------
// Money agent: questions and the weekly call (family wiki pages)
// ---------------------------------------------------------------------------

const QUESTION_SLUG = /^q-[a-z0-9-]{1,78}$/;

/** Answer one of the money agent's questions: a new, retired version of the page with the answer appended. */
export async function answerMoneyQuestion(slug: string, answer: string): Promise<ActionResult<void>> {
  try {
    if (!QUESTION_SLUG.test(slug)) return err("invalid_input", "That question couldn't be found.", `slug=${slug}`);
    const text = answer.trim();
    if (!text) return err("invalid_input", "Write an answer first.", "empty");
    if (text.length > 4000) return err("invalid_input", "That answer is too long; keep it under 4,000 characters.", "long");
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const { data: current, error: readErr } = await ctx.supabase
      .from("v_memory_pages_current")
      .select("slug, title, kind, status, body, links, version")
      .eq("family_id", ctx.familyId)
      .eq("slug", slug)
      .maybeSingle();
    if (readErr) return dbFailure("answerMoneyQuestion", "read that question", readErr);
    if (!current || !current.version || !current.title || !current.kind) {
      return err("not_found", "That question isn't in this household any more. Reload.", "no page");
    }
    if (current.status === "retired") return err("already_done", "That question was already answered. Reload to see it.", "retired");
    const { error } = await ctx.supabase.from("memory_pages").insert({
      family_id: ctx.familyId,
      slug,
      title: current.title,
      kind: current.kind,
      status: "retired",
      body: withAnswer(current.body ?? "", text, "in the app", localDate(new Date())),
      links: current.links ?? [],
      version: current.version + 1,
      change_note: "Answered in the app",
      written_by: "app",
    });
    if (error) {
      if (error.code === "23505") return err("conflict", "Someone just changed that question. Reload and try again.", error.message);
      return dbFailure("answerMoneyQuestion", "save that answer", error);
    }
    revalidatePath(PATH, "layout");
    return ok(undefined as void);
  } catch (e) {
    return unexpected("answerMoneyQuestion", e);
  }
}

/** Save a weekly money call's notes as today's money-call page (a new version if one exists today). */
export async function saveMoneyCallNotes(notes: string): Promise<ActionResult<{ slug: string }>> {
  try {
    const text = notes.trim();
    if (text.length < 10) return err("invalid_input", "Paste the call notes first.", "empty");
    if (text.length > 40000) return err("invalid_input", "Those notes are too long to save in one go.", "long");
    const ctx = await context();
    if (!ctx.ok) return ctx.result;
    const today = localDate(new Date());
    const slug = callSlug(today);
    const { data: current, error: readErr } = await ctx.supabase
      .from("v_memory_pages_current")
      .select("version")
      .eq("family_id", ctx.familyId)
      .eq("slug", slug)
      .maybeSingle();
    if (readErr) return dbFailure("saveMoneyCallNotes", "check today's call", readErr);
    const links = wikiLinks(text);
    if (!links.includes("goal-debt-free")) links.push("goal-debt-free");
    const { error } = await ctx.supabase.from("memory_pages").insert({
      family_id: ctx.familyId,
      slug,
      title: `Money call: ${longDate(today)}`,
      kind: "topic",
      status: "active",
      body: text,
      links,
      version: (current?.version ?? 0) + 1,
      change_note: current ? "Notes updated in the app" : "Call notes pasted in the app",
      written_by: "app",
    });
    if (error) {
      if (error.code === "23505") return err("conflict", "Those notes were just saved from somewhere else. Reload and try again.", error.message);
      return dbFailure("saveMoneyCallNotes", "save the call notes", error);
    }
    revalidatePath(PATH, "layout");
    return ok({ slug });
  } catch (e) {
    return unexpected("saveMoneyCallNotes", e);
  }
}

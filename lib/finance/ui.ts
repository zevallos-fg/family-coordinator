/**
 * Pure helpers for the Money page. No I/O, no React, so they are tested directly.
 *
 * Money is integer cents everywhere. These are the only places dollars become
 * cents (parse) or cents become text (format), so a rounding bug has one home.
 */

export const OWNER_LABELS = ["Fernando", "Yenny"] as const;
export type OwnerLabel = (typeof OWNER_LABELS)[number];

export const DEBT_KINDS = [
  { value: "credit_card", label: "Credit card" },
  { value: "personal_loan", label: "Personal loan" },
  { value: "auto_loan", label: "Auto loan" },
  { value: "student_loan", label: "Student loan" },
  { value: "family_loan", label: "Family loan" },
  { value: "other", label: "Other" },
] as const;
export type DebtKind = (typeof DEBT_KINDS)[number]["value"];

export function isOwnerLabel(v: unknown): v is OwnerLabel {
  return typeof v === "string" && (OWNER_LABELS as readonly string[]).includes(v);
}

export function isDebtKind(v: unknown): v is DebtKind {
  return typeof v === "string" && DEBT_KINDS.some((k) => k.value === v);
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdWhole = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** 123456 -> "$1,234.56"; -500 -> "-$5.00". `whole` drops cents: "$1,235". */
export function formatCents(cents: number, opts: { whole?: boolean } = {}): string {
  const dollars = cents / 100;
  const text = (opts.whole ? usdWhole : usd).format(Math.abs(dollars));
  return cents < 0 ? `-${text}` : text;
}

/** Cents as a plain number for an input's defaultValue: 123456 -> "1234.56", null -> "". */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return negative ? `-${text}` : text;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * "1,234.56" / "$1234.5" / "1234" -> cents. Empty -> null (the field was left
 * blank, which is a valid answer for optional amounts). Done on the string, not
 * with parseFloat * 100, so "0.29" is 29 and not 28.999999.
 */
export function parseDollarsToCents(
  input: string | null | undefined,
  opts: { allowNegative?: boolean } = {}
): Parsed<number | null> {
  const raw = (input ?? "").trim().replace(/[$,\s]/g, "");
  if (raw === "") return { ok: true, value: null };
  const m = /^(-)?(\d*)(?:\.(\d{0,2}))?$/.exec(raw);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) {
    return { ok: false, reason: "Enter an amount in dollars, like 1234.56." };
  }
  if (m[1] && !opts.allowNegative) {
    return { ok: false, reason: "The amount can't be negative." };
  }
  const whole = Number(m[2] || "0");
  const frac = Number((m[3] ?? "").padEnd(2, "0") || "0");
  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents)) return { ok: false, reason: "That amount is too large." };
  return { ok: true, value: m[1] ? -cents : cents };
}

/** "24.99" or "24.99%" -> 2499 bps. Empty -> null (unknown APR). */
export function parseAprToBps(input: string | null | undefined): Parsed<number | null> {
  const raw = (input ?? "").trim().replace(/%$/, "").trim();
  if (raw === "") return { ok: true, value: null };
  const m = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(raw);
  if (!m) return { ok: false, reason: "Enter the APR as a percentage, like 24.99." };
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  if (bps > 10000) return { ok: false, reason: "An APR above 100% is almost certainly a typo." };
  return { ok: true, value: bps };
}

/** 2499 -> "24.99%"; null -> "APR unknown". */
export function formatApr(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "APR unknown";
  return `${(bps / 100).toFixed(2)}%`;
}

export function bpsToInput(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "";
  return (bps / 100).toFixed(2);
}

/** Day of month 1–31, or null when blank. */
export function parseDueDay(input: string | null | undefined, required = false): Parsed<number | null> {
  const raw = (input ?? "").trim();
  if (raw === "") {
    return required ? { ok: false, reason: "Pick the day of the month it's due." } : { ok: true, value: null };
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 31) {
    return { ok: false, reason: "The due day must be a day of the month, 1 to 31." };
  }
  return { ok: true, value: n };
}

// ---------------------------------------------------------------------------
// Debt direction
// ---------------------------------------------------------------------------

export type DebtDirection = "falling" | "rising" | "flat" | "unknown";

/**
 * Which way total debt moved since last month. Falling is the goal.
 * `unknown` when there is no figure for last month to compare against: that is
 * not the same as "flat", and the screen must not imply it is.
 */
export function debtDirection(
  changeCents: number | null | undefined,
  prevTotalCents: number | null | undefined
): DebtDirection {
  if (prevTotalCents === null || prevTotalCents === undefined) return "unknown";
  if (changeCents === null || changeCents === undefined) return "unknown";
  if (changeCents < 0) return "falling";
  if (changeCents > 0) return "rising";
  return "flat";
}

/** Sentence for the change line, e.g. "Down $1,200.00 since last month". */
export function debtChangeSentence(direction: DebtDirection, changeCents: number | null | undefined): string {
  switch (direction) {
    case "falling":
      return `Down ${formatCents(Math.abs(changeCents ?? 0))} since last month`;
    case "rising":
      return `Up ${formatCents(Math.abs(changeCents ?? 0))} since last month`;
    case "flat":
      return "No change since last month";
    case "unknown":
      return "No balance logged for last month yet, so there's nothing to compare against";
  }
}

// ---------------------------------------------------------------------------
// Bills vs cash
// ---------------------------------------------------------------------------

export type BillDue = {
  amount_cents: number | null;
  paid: boolean | null;
};

type CoverageCounts = { varyingCount: number; unknownPaidCount: number };

export type CashCoverage =
  | ({ status: "nothing_unpaid"; unpaidCents: 0 } & CoverageCounts)
  | ({ status: "unknown_cash"; unpaidCents: number } & CoverageCounts)
  | ({ status: "covered"; unpaidCents: number; cashCents: number; leftoverCents: number } & CoverageCounts)
  | ({ status: "short"; unpaidCents: number; cashCents: number; shortByCents: number } & CoverageCounts);

/**
 * Does checking cash cover the unpaid bills due in the window?
 *
 * Autopay bills count: autopay still takes the money. Bills whose amount varies
 * (null) cannot be summed, so they are counted separately and the screen says
 * how many were left out rather than treating them as $0.
 * `cashCents` null means no checking balance is known: that is "can't tell",
 * never "covered". `paid` null (the bill has no match text, so nobody can tell)
 * counts as unpaid: assuming a bill is paid is how a payment gets missed.
 */
export function cashCoversBills(cashCents: number | null, bills: BillDue[]): CashCoverage {
  const unpaid = bills.filter((b) => b.paid !== true);
  const varyingCount = unpaid.filter((b) => b.amount_cents === null).length;
  const unknownPaidCount = unpaid.filter((b) => b.paid === null).length;
  const unpaidCents = unpaid.reduce((sum, b) => sum + (b.amount_cents ?? 0), 0);
  const counts = { varyingCount, unknownPaidCount };

  if (unpaid.length === 0) return { status: "nothing_unpaid", unpaidCents: 0, varyingCount: 0, unknownPaidCount: 0 };
  if (cashCents === null) return { status: "unknown_cash", unpaidCents, ...counts };
  if (cashCents >= unpaidCents) {
    return { status: "covered", unpaidCents, cashCents, leftoverCents: cashCents - unpaidCents, ...counts };
  }
  return { status: "short", unpaidCents, cashCents, shortByCents: unpaidCents - cashCents, ...counts };
}

export type AccountBalance = {
  type: "depository" | "credit";
  subtype: string | null;
  status: string;
  balance_cents: number | null;
};

/**
 * Checking cash: open depository accounts whose subtype is checking (or not
 * given). Savings is left out on purpose: bills come out of checking, and
 * money that has to be moved first is not money that pays on the due date.
 * Null when no checking account has a balance yet.
 */
export function checkingCash(accounts: AccountBalance[]): number | null {
  const checking = accounts.filter(
    (a) =>
      a.type === "depository" &&
      a.status === "open" &&
      (a.subtype === null || a.subtype === "checking") &&
      a.balance_cents !== null
  );
  if (checking.length === 0) return null;
  return checking.reduce((sum, a) => sum + (a.balance_cents ?? 0), 0);
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

export type GroupLine = {
  key: string;
  label: string;
  is_household: boolean;
  is_excluded: boolean;
  sort: number;
  spent_cents: number;
  limit_cents: number | null;
};

/** Groups kept off the household total and shown as their own lines. */
export const SEPARATE_GROUP_KEYS = ["interest_fees", "bankforge"] as const;

/**
 * Split the month into household lines (summed into the household total) and
 * the separate lines (Interest & fees, BankForge, and any other non-household
 * group). Excluded groups (not spending, pension pass-through) are dropped.
 */
export function splitGroups(lines: GroupLine[]): {
  household: GroupLine[];
  separate: GroupLine[];
  householdSpentCents: number;
  householdLimitCents: number | null;
} {
  const visible = lines.filter((l) => !l.is_excluded).sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
  const isSeparate = (l: GroupLine) =>
    !l.is_household || (SEPARATE_GROUP_KEYS as readonly string[]).includes(l.key);
  const household = visible.filter((l) => !isSeparate(l));
  const separate = visible.filter(isSeparate);
  const householdSpentCents = household.reduce((s, l) => s + l.spent_cents, 0);
  const limited = household.filter((l) => l.limit_cents !== null);
  const householdLimitCents = limited.length === 0 ? null : limited.reduce((s, l) => s + (l.limit_cents ?? 0), 0);
  return { household, separate, householdSpentCents, householdLimitCents };
}

/**
 * Categories that roll up under one line on the Money page. Display only:
 * each child keeps its own key, rules and limit; the parent shows the sums.
 */
export const GROUP_PARENTS: Record<string, string> = {
  education: "Kids",
  kids: "Kids",
  evaluna: "Kids",
  shopping: "Shopping",
  shopping_f: "Shopping",
  shopping_y: "Shopping",
  gifts: "Shopping",
  christmas_2026: "Shopping",
};

/** The icon a parent line borrows from one of its categories. */
export const PARENT_ICON_KEY: Record<string, string> = { Kids: "kids", Shopping: "shopping" };

export type GroupEntry =
  | { kind: "line"; line: GroupLine }
  | { kind: "parent"; label: string; spent_cents: number; limit_cents: number | null; children: GroupLine[] };

/**
 * Folds child categories into their parent line, keeping the order the lines
 * came in (a parent sits where its first child was). A parent with a single
 * child present stays a plain line. Limit is the sum of the children that
 * have one; null when none do.
 */
export function nestGroups(lines: GroupLine[]): GroupEntry[] {
  const out: GroupEntry[] = [];
  const parents = new Map<string, Extract<GroupEntry, { kind: "parent" }>>();
  for (const line of lines) {
    const label = GROUP_PARENTS[line.key];
    if (!label) {
      out.push({ kind: "line", line });
      continue;
    }
    let p = parents.get(label);
    if (!p) {
      p = { kind: "parent", label, spent_cents: 0, limit_cents: null, children: [] };
      parents.set(label, p);
      out.push(p);
    }
    p.children.push(line);
    p.spent_cents += line.spent_cents;
    if (line.limit_cents !== null) p.limit_cents = (p.limit_cents ?? 0) + line.limit_cents;
  }
  return out.map((e) => (e.kind === "parent" && e.children.length === 1 ? { kind: "line", line: e.children[0] } : e));
}

export type LimitStatus = "no_limit" | "under" | "near" | "over";

/** "near" from 90% of the limit. A $0 limit with any spend is over. */
export function limitStatus(spentCents: number, limitCents: number | null): LimitStatus {
  if (limitCents === null) return "no_limit";
  if (spentCents > limitCents) return "over";
  if (limitCents > 0 && spentCents >= limitCents * 0.9) return "near";
  return "under";
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export const HOUSEHOLD_TZ = "America/New_York";

/** YYYY-MM-DD for `now` in the household's time zone, not the server's. */
export function localDate(now: Date, tz: string = HOUSEHOLD_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** First day of the month containing `now`, in the household's time zone. */
export function monthStart(now: Date, tz: string = HOUSEHOLD_TZ): string {
  return `${localDate(now, tz).slice(0, 7)}-01`;
}

/** Whole days from `today` (YYYY-MM-DD) to `date` (YYYY-MM-DD). */
export function daysBetween(today: string, date: string): number {
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** "today", "tomorrow", "in 5 days", "2 days ago". */
export function relativeDay(today: string, date: string): string {
  const d = daysBetween(today, date);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

/** "2026-12-05" -> "Dec 5". Parsed as a calendar date, never through UTC midnight. */
export function shortDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** "2026-12-01" -> "December 2026". */
export function monthLabel(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "3rd", "21st", "12th". */
export function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** "Synced 3 hours ago" style text for a timestamp; "never" for null. */
export function syncedAgo(iso: string | null, now: Date): string {
  if (!iso) return "never";
  const ms = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "never";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

// ---------------------------------------------------------------------------
// Route responses (the server track owns the shapes; read them tolerantly)
// ---------------------------------------------------------------------------

export type ImportCounts = { added: number; duplicates: number; needsReview: number };

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Counts from POST /api/finance/import. The contract names them "added,
 * duplicates skipped, needs review" without fixing the keys, so accept the
 * obvious spellings. Null when none are present: the screen then says it got
 * an answer it could not read, rather than showing zeros.
 */
export function readImportCounts(body: unknown): ImportCounts | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const src = (o.counts && typeof o.counts === "object" ? o.counts : o) as Record<string, unknown>;
  const added = num(src.added) ?? num(src.inserted);
  const duplicates = num(src.duplicates) ?? num(src.duplicatesSkipped) ?? num(src.duplicates_skipped) ?? num(src.skipped);
  const needsReview = num(src.needsReview) ?? num(src.needs_review);
  if (added === null && duplicates === null && needsReview === null) return null;
  return { added: added ?? 0, duplicates: duplicates ?? 0, needsReview: needsReview ?? 0 };
}

/** The error sentence from a failed route response body, or a fallback naming the status. */
export function readRouteError(body: unknown, status: number, fallback: string): string {
  if (body && typeof body === "object") {
    const o = body as Record<string, unknown>;
    const e = o.error;
    if (typeof e === "string" && e.trim()) return e;
    if (e && typeof e === "object") {
      const m = (e as Record<string, unknown>).userMessage ?? (e as Record<string, unknown>).message;
      if (typeof m === "string" && m.trim()) return m;
    }
    if (typeof o.message === "string" && o.message.trim()) return o.message;
  }
  if (status === 401) return "You're signed out. Sign in again and retry.";
  if (status === 404) return `${fallback} The server route isn't there yet (404).`;
  return `${fallback} (HTTP ${status})`;
}

/**
 * A PostgREST error that means "the finance tables are not in this database",
 * as opposed to a failed read. The migration ships unapplied, so this is the
 * expected state until it is applied, and it deserves its own sentence.
 */
export function isMissingRelation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205" || error.code === "42883" || error.code === "PGRST202") {
    return true;
  }
  return /does not exist|could not find the (table|function)/i.test(error.message ?? "");
}

// ---------------------------------------------------------------------------
// Reading transactions
// ---------------------------------------------------------------------------

/**
 * A bank description made readable: the card plumbing (PURCHASE AUTHORIZED ON
 * 01/19, CHECKCARD 0101, masked card numbers, terminal ids, CARD 0402,
 * RECURRING) comes off, the merchant stays. Display only: rules still match
 * the raw text.
 */
export function cleanDescription(description: string, counterparty?: string | null): string {
  const cp = counterparty?.trim();
  // Rocket Money's Name is already clean when it isn't just the raw text again.
  if (cp && cp !== description.trim() && cp.length <= 40 && !/X{4,}|\d{6,}/.test(cp)) return cp;
  let s = description;
  s = s.replace(/^(RECURRING PAYMENT AUTHORIZED ON|PURCHASE AUTHORIZED ON|RETURN AUTHORIZED ON)\s+\d{2}\/\d{2}\s+/i, "");
  s = s.replace(/^(CHECKCARD|PURCHASE)\s+\d{4}\s+/i, "");
  s = s.replace(/^(SQ|TST|SP|DD|PAYPAL|EB)\s?\*\s?/i, "");
  s = s.replace(/\s+[SP]\d{12,}\s+CARD\s+\d{4}$/i, "");
  s = s.replace(/\s+CARD\s+\d{4}$/i, "");
  s = s.replace(/\s+RECURRING$/i, "");
  s = s.replace(/\s+X{3,}\d*X*\d*$/i, "");
  s = s.replace(/\s+\d{3}-\d{3}-\d{4}\b/, "");
  s = s.replace(/\s+DES:.*$/i, "");
  s = s.replace(/\s{2,}/g, " ").trim();
  return s || description.trim();
}

/** "2026-11-01" for a valid "2026-11" query param, else null. */
export function monthFromParam(param: string | null | undefined): string | null {
  if (!param || !/^\d{4}-(0[1-9]|1[0-2])$/.test(param)) return null;
  return `${param}-01`;
}

/** First day of the month `delta` months from `month` (YYYY-MM-01). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Merchant names and cash flow (the Personal Finance-style cards)
// ---------------------------------------------------------------------------

/** Brands whose bank spelling is far from the name people use. First match wins. */
const BRANDS: Array<[RegExp, string]> = [
  [/WHOLEFDS|WHOLE FOODS/i, "Whole Foods"],
  [/COSTCO GAS/i, "Costco Gas"],
  [/COSTCO/i, "Costco"],
  [/1PASSWORD/i, "1Password"],
  [/NETFLIX/i, "Netflix"],
  [/AMZN|AMAZON/i, "Amazon"],
  [/PUBLIX/i, "Publix"],
  [/TRADER JOE/i, "Trader Joe's"],
  [/STARBUCKS/i, "Starbucks"],
  [/SPOTIFY/i, "Spotify"],
  [/APPLE\.COM\/BILL/i, "Apple"],
  [/UBER\s*\*?\s*EATS/i, "Uber Eats"],
  [/UBER/i, "Uber"],
  [/LYFT/i, "Lyft"],
  [/TARGET/i, "Target"],
  [/WALGREENS/i, "Walgreens"],
  [/CVS/i, "CVS"],
  [/HOME DEPOT/i, "Home Depot"],
  [/FPL\b|FLORIDA POWER/i, "Florida Power & Light"],
  [/SETOYOTA|TOYOTA/i, "Toyota Financial"],
  [/DEPT EDUCATION|DEPT OF ED/i, "U.S. Department of Education"],
  [/CITY NATL OF FL.*PAYROLL/i, "Payroll · City National"],
  [/NU NORTH AMERICA.*PAYROLL/i, "Payroll · Nubank"],
  [/TRUIST PAY/i, "Truist Pay"],
  [/LEMONADE/i, "Lemonade"],
  [/SYNCHRONY/i, "Synchrony Bank"],
  [/ROCKET MONEY/i, "Rocket Money"],
  [/BRGHTWHL|BRIGHTWHEEL/i, "Brightwheel"],
  [/YOUTUBE/i, "YouTube Premium"],
  [/HULU/i, "Hulu"],
  [/OBSIDIAN/i, "Obsidian"],
];

const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b([a-z])([a-z']*)/g, (_, a: string, b: string) => a.toUpperCase() + b);

/**
 * The merchant as a person would say it: "Whole Foods", not
 * "WHOLEFDS SSC #  12/05 #XXXXX2224 PURCHASE  WHOLEFDS SSC #10  NORTH MIAMI  FL".
 * Display only; rules still match the raw text.
 */
export function merchantName(description: string, counterparty?: string | null): string {
  for (const [re, name] of BRANDS) if (re.test(description) || (counterparty && re.test(counterparty))) return name;
  const cp = counterparty?.trim();
  if (cp && cp !== description.trim() && cp.length <= 40 && !/X{4,}|\d{6,}/.test(cp)) return cp;
  let raw = description;
  // Bank of America card rows: "<short> MM/DD #XXXXX1234 PURCHASE   <name>   <city>   <ST>"
  const boa = /\d{2}\/\d{2}\s+#X+\d*\s+PURCHASE\s+(.*)$/i.exec(raw);
  if (boa) raw = boa[1];
  // Trailing "   CITY   ST" (and any masked card tail after it) goes.
  raw = raw.replace(/\s{2,}[A-Z][A-Z .'-]*\s{2,}[A-Z]{2}(\s+X[\dX]+)?\s*$/, "");
  let s = cleanDescription(raw);
  s = s.replace(/\s*#\s*\d*\s*/g, " ").replace(/\s+\d{3,}\b.*$/, "").replace(/^PDLJ-/i, "").replace(/\s{2,}/g, " ").trim();
  if (!s) return cleanDescription(description);
  return s === s.toUpperCase() ? titleCase(s) : s;
}

export type FlowRow = { amount_cents: number; group_key: string | null };

/** Groups that move money between our own accounts: not money in or out. */
export const TRANSFER_GROUP_KEYS = ["card_payment", "not_spending", "investment", "pass_through", "ignored"] as const;

/**
 * Money in and out for a set of rows, transfers left out. Positive amounts are
 * money out (the app's sign), negative are money in. Both come back positive.
 */
export function cashFlow(rows: FlowRow[]): { inCents: number; outCents: number; netCents: number } {
  let inCents = 0;
  let outCents = 0;
  for (const r of rows) {
    if (r.group_key && (TRANSFER_GROUP_KEYS as readonly string[]).includes(r.group_key)) continue;
    if (r.amount_cents < 0) inCents += -r.amount_cents;
    else outCents += r.amount_cents;
  }
  return { inCents, outCents, netCents: inCents - outCents };
}

/** "Today", "Yesterday", a weekday within the week, else "Dec 2". */
export function dayLabel(isoDate: string, today: string): string {
  const diff = Math.round((Date.parse(today) - Date.parse(isoDate)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (diff > 1 && diff < 7) return d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Groups that are not spending: transfers, card payments, paychecks, ignored rows. */

/**
 * Cumulative spending by day for this month (to today) and last month (whole
 * month), for the "Current spend" sparkline, plus last month's figure on the
 * same day so the two compare like for like. Refunds net off; transfers,
 * card payments and paychecks are left out.
 */
/**
 * The keys that count as household spending: exactly the lines in the
 * budget's household total (not excluded, not Fees & Interest or Business).
 * Every "spent" figure on the Money page and Home uses this one set, so the
 * header, the budget and the breakdown always agree.
 */
export function budgetSpendKeys(lines: GroupLine[]): Set<string> {
  return new Set(splitGroups(lines).household.map((l) => l.key));
}

/**
 * Cumulative household spending by day for a month and the month before,
 * counting only rows in `counted` (see budgetSpendKeys). Refunds in a counted
 * category net against it, as they do in the budget.
 */
export function spendSeries(
  rows: FlowRow[] & Array<{ posted_on: string }>,
  month: string,
  today: string,
  counted: Set<string>
) {
  const prev = (() => {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  })();
  const daysIn = (first: string) => {
    const [y, m] = first.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  };
  const thisDays = daysIn(month);
  const prevDays = daysIn(prev);
  const cur = new Array(thisDays).fill(0);
  const old = new Array(prevDays).fill(0);
  for (const r of rows) {
    if (!r.group_key || !counted.has(r.group_key)) continue;
    const day = Number(r.posted_on.slice(8, 10)) - 1;
    if (r.posted_on.startsWith(month.slice(0, 7))) cur[day] += r.amount_cents;
    else if (r.posted_on.startsWith(prev.slice(0, 7))) old[day] += r.amount_cents;
  }
  const todayIdx = today.startsWith(month.slice(0, 7)) ? Number(today.slice(8, 10)) - 1 : thisDays - 1;
  const cum = (xs: number[]) => xs.reduce<number[]>((acc, x, i) => (acc.push((acc[i - 1] ?? 0) + x), acc), []);
  const thisMonth = cum(cur).slice(0, todayIdx + 1);
  const lastMonth = cum(old);
  return {
    thisMonth,
    lastMonth,
    spentCents: thisMonth[thisMonth.length - 1] ?? 0,
    lastSameDayCents: lastMonth[Math.min(todayIdx, prevDays - 1)] ?? 0,
    daysInMonth: thisDays,
  };
}

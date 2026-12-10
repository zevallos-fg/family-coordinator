/**
 * The family's cash-flow Google Sheet ("2026_P_n_L", tab "Cash Flow 2026
 * reconstructed"), parsed and checked against the bank feed.
 *
 * Sheet layout (see the cash-flow-reconcile skill):
 *   row 1           week-ending Fridays (a week is Saturday..Friday, by posting date)
 *   rows 2-24       Fernando's section; row 25 his running subtotal = his BofA checking at that Friday
 *   rows 26-43      Yenny's section;   row 44 her running subtotal = her Wells Fargo checking
 *   row 46          combined
 *   column C        due day of the month for bill rows ("1", "1st", "26 th")
 * A purple subtotal means that week was reconciled by hand.
 */
import { addDays } from "./normalize";

export type SheetPayload = {
  labels: string[][];
  first_column?: string;
  values: string[][];
  reconciled_fz?: boolean[];
  reconciled_ym?: boolean[];
};

export type Section = "fz" | "ym";

export type SheetItem = { row: number; label: string; cents: number; dueDay: number | null; isBill: boolean };

export type SheetWeek = {
  end: string;
  start: string;
  fz: { items: SheetItem[]; subtotalCents: number | null; reconciled: boolean };
  ym: { items: SheetItem[]; subtotalCents: number | null; reconciled: boolean };
  combinedCents: number | null;
};

export const SECTION_ROWS: Record<Section, { first: number; last: number; subtotal: number; who: string }> = {
  fz: { first: 2, last: 24, subtotal: 25, who: "Fernando" },
  ym: { first: 26, last: 43, subtotal: 44, who: "Yenny" },
};

/** Rows that are moves between the two of you, not money leaving the household. */
const TRANSFER_ROW = /y\s*&\s*f\s*transfers/i;
/** Rows that pool many purchases: never matched to one bank line. */
const POOLED_ROW = /misc|venmo|bankforge|move in|life happens|force reconciliation|income from work/i;

/** "$5,852.31 ", "($1,000.00)", " $ (84.32)", "-1000", "" → cents or null. */
export function parseMoney(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const t = String(text).trim();
  if (!t) return null;
  const bare = t.replace(/[$\s]/g, "");
  const negative = /^\(.*\)$/.test(bare) || bare.startsWith("-");
  const digits = t.replace(/[^0-9.]/g, "");
  if (!digits || isNaN(Number(digits))) return null;
  const cents = Math.round(Number(digits) * 100);
  return negative ? -cents : cents;
}

/** "1", "1st", "26 th", "8th" → day of month; "N/A", "" → null. */
export function parseDueDay(text: string | null | undefined): number | null {
  const m = /^\s*(\d{1,2})\s*(st|nd|rd|th)?\s*$/i.exec(String(text ?? ""));
  if (!m) return null;
  const d = Number(m[1]);
  return d >= 1 && d <= 31 ? d : null;
}

/** "12/11/2026" → "2026-12-11". */
export function parseSheetDate(text: string | null | undefined): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(text ?? ""));
  if (!m) return null;
  return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

export function parseSheet(p: SheetPayload): SheetWeek[] {
  const header = p.values[0] ?? [];
  const cell = (row: number, col: number) => (p.values[row - 1] ?? [])[col] ?? "";
  const label = (row: number) => ((p.labels[row - 1] ?? [])[0] ?? "").trim();
  const due = (row: number) => parseDueDay((p.labels[row - 1] ?? [])[2]);
  const weeks: SheetWeek[] = [];
  header.forEach((h, col) => {
    const end = parseSheetDate(h);
    if (!end) return;
    const section = (s: Section) => {
      const { first, last, subtotal } = SECTION_ROWS[s];
      const items: SheetItem[] = [];
      for (let r = first; r <= last; r++) {
        const cents = parseMoney(cell(r, col));
        if (cents === null || cents === 0) continue;
        const name = label(r) || `Row ${r}`;
        const d = due(r);
        items.push({ row: r, label: name, cents, dueDay: d, isBill: d !== null && !POOLED_ROW.test(name) && !TRANSFER_ROW.test(name) });
      }
      const flags = s === "fz" ? p.reconciled_fz : p.reconciled_ym;
      return { items, subtotalCents: parseMoney(cell(subtotal, col)), reconciled: Boolean(flags?.[col]) };
    };
    weeks.push({ end, start: addDays(end, -6), fz: section("fz"), ym: section("ym"), combinedCents: parseMoney(cell(46, col)) });
  });
  return weeks.sort((a, b) => a.end.localeCompare(b.end));
}

/** The date a bill in a week falls on: its due day if that day is inside the week, else the week's Friday. */
export function dueDateInWeek(week: { start: string; end: string }, dueDay: number | null): string {
  if (dueDay !== null) {
    for (let d = week.start; d <= week.end; d = addDays(d, 1)) if (Number(d.slice(8, 10)) === dueDay) return d;
  }
  return week.end;
}

export type BankTxn = { posted_on: string; amount_cents: number };
export type BankAccount = { balanceCents: number; txns: BankTxn[]; firstOn: string | null };

/** Checking balance at the end of a day: today's balance with everything posted after it backed out. Null before the feed's history starts. */
export function balanceAt(acct: BankAccount, day: string): number | null {
  if (!acct.firstOn || day < addDays(acct.firstOn, -1)) return null;
  // amount_cents is positive for money out, so money out after `day` is added back.
  return acct.balanceCents + acct.txns.filter((t) => t.posted_on > day).reduce((s, t) => s + t.amount_cents, 0);
}

/** A planned sheet amount went through if the bank has the same amount (±$1) in that week, each bank line used once. */
export function matchPosted(items: SheetItem[], txns: BankTxn[], start: string, end: string) {
  const pool = txns.filter((t) => t.posted_on >= start && t.posted_on <= end).map((t) => ({ ...t, used: false }));
  const posted: SheetItem[] = [];
  const unposted: SheetItem[] = [];
  // Exact amounts first, so a near amount never takes another bill's line; then within $1;
  // then a cell that two or three bank lines add up to (two Macy's payments, $85 + $825 to Hernan).
  const hits = new Map<SheetItem, boolean>();
  for (const pass of [0, 100]) {
    for (const it of items) {
      if (hits.get(it)) continue;
      const hit = pool.find((t) => !t.used && Math.abs(-t.amount_cents - it.cents) <= pass);
      if (hit) {
        hit.used = true;
        hits.set(it, true);
      }
    }
  }
  for (const it of items) {
    if (hits.get(it)) continue;
    const free = pool.filter((t) => !t.used && Math.sign(-t.amount_cents) === Math.sign(it.cents));
    const combo = findCombo(free, it.cents);
    if (combo) {
      combo.forEach((t) => (t.used = true));
      hits.set(it, true);
    }
  }
  for (const it of items) (hits.get(it) ? posted : unposted).push(it);
  return { posted, unposted };
}

/** Two or three lines (out of at most 40) whose amounts add up to the cell, within $1. */
function findCombo<T extends { amount_cents: number }>(lines: T[], cents: number): T[] | null {
  const xs = lines.slice(0, 40);
  const want = (t: T[]) => Math.abs(-t.reduce((s, x) => s + x.amount_cents, 0) - cents) <= 100;
  for (let i = 0; i < xs.length; i++)
    for (let j = i + 1; j < xs.length; j++) {
      if (want([xs[i], xs[j]])) return [xs[i], xs[j]];
      for (let k = j + 1; k < xs.length; k++) if (want([xs[i], xs[j], xs[k]])) return [xs[i], xs[j], xs[k]];
    }
  return null;
}

export type TieOut = { end: string; sheetCents: number; bankCents: number; diffCents: number; reconciled: boolean };
export type SectionCheck = {
  section: Section;
  who: string;
  tieOuts: TieOut[];
  /** Bill payments planned in a past week that never showed up at the bank: still due. */
  missed: Array<{ end: string; label: string; cents: number }>;
  current: {
    end: string;
    sheetCents: number | null;
    bankNowCents: number;
    /** Planned this week and not at the bank yet; dueOn before today means it's late. */
    stillToPost: Array<SheetItem & { dueOn: string }>;
    /** Bank now plus the planned bills still to post, against the sheet's Friday subtotal. */
    expectedFridayCents: number;
    diffCents: number | null;
  } | null;
  /** Weeks ahead whose subtotal goes below $0. */
  shortWeeks: Array<{ end: string; subtotalCents: number; payments: SheetItem[] }>;
};

const TOLERANCE = 100; // $1

export function checkSection(
  weeks: SheetWeek[],
  section: Section,
  acct: BankAccount | null,
  today: string,
  opts: { pastWeeks?: number; aheadWeeks?: number } = {}
): SectionCheck {
  const who = SECTION_ROWS[section].who;
  const past = weeks.filter((w) => w.end < today).slice(-(opts.pastWeeks ?? 6));
  const cur = weeks.find((w) => w.start <= today && w.end >= today) ?? null;
  const ahead = weeks.filter((w) => w.start > today || (cur && w.end === cur.end)).slice(0, (opts.aheadWeeks ?? 8) + 1);

  const tieOuts: TieOut[] = [];
  const missed: SectionCheck["missed"] = [];
  if (acct) {
    for (const w of past) {
      const sheetCents = w[section].subtotalCents;
      const bankCents = balanceAt(acct, w.end);
      if (sheetCents === null || bankCents === null) continue;
      tieOuts.push({ end: w.end, sheetCents, bankCents, diffCents: bankCents - sheetCents, reconciled: w[section].reconciled });
      const bills = w[section].items.filter((i) => i.isBill && i.cents < 0);
      for (const it of matchPosted(bills, acct.txns, w.start, w.end).unposted) missed.push({ end: w.end, label: it.label, cents: it.cents });
    }
  }

  let current: SectionCheck["current"] = null;
  if (acct && cur) {
    const bills = cur[section].items.filter((i) => i.cents < 0 && !POOLED_ROW.test(i.label));
    const { unposted } = matchPosted(bills, acct.txns, cur.start, cur.end);
    const stillToPost = unposted.map((i) => ({ ...i, dueOn: dueDateInWeek(cur, i.dueDay) }));
    const expectedFridayCents = acct.balanceCents + stillToPost.reduce((s, i) => s + i.cents, 0);
    const sheetCents = cur[section].subtotalCents;
    current = {
      end: cur.end,
      sheetCents,
      bankNowCents: acct.balanceCents,
      stillToPost,
      expectedFridayCents,
      diffCents: sheetCents === null ? null : expectedFridayCents - sheetCents,
    };
  }

  const shortWeeks = ahead
    .filter((w) => w[section].subtotalCents !== null && (w[section].subtotalCents as number) < 0)
    .map((w) => ({ end: w.end, subtotalCents: w[section].subtotalCents as number, payments: w[section].items.filter((i) => i.cents < 0) }));

  return { section, who, tieOuts, missed, current, shortWeeks };
}

export const isOff = (cents: number | null | undefined) => cents !== null && cents !== undefined && Math.abs(cents) > TOLERANCE;

/**
 * Bill payments the sheet plans from today through `end`, dated by their due
 * day: what the 7/14-day view counts as going out. A bill in this week that
 * already went through the bank is marked paid; one whose due day has passed
 * without going through is still owed and stays in.
 */
export function sheetBillsDue(
  weeks: SheetWeek[],
  today: string,
  end: string,
  accounts: Partial<Record<Section, BankAccount | null>> = {}
) {
  const out: Array<{ name: string; due_on: string; amount_cents: number; paid: boolean }> = [];
  for (const w of weeks) {
    if (w.end < today || w.start > end) continue;
    for (const s of ["fz", "ym"] as const) {
      const bills = w[s].items.filter((it) => it.cents < 0 && !TRANSFER_ROW.test(it.label) && !POOLED_ROW.test(it.label));
      const acct = accounts[s];
      const posted = new Set(acct ? matchPosted(bills, acct.txns, w.start, w.end).posted.map((i) => i.row) : []);
      for (const it of bills) {
        const due = dueDateInWeek(w, it.dueDay);
        if (due > end) continue;
        out.push({
          name: `${it.label} (${SECTION_ROWS[s].who})`,
          due_on: due < today ? today : due,
          amount_cents: -it.cents,
          paid: posted.has(it.row),
        });
      }
    }
  }
  return out;
}

export type PlannedItem = {
  name: string;
  /** When it counts: its due day (or payday) in its week; a late unpaid bill counts today. */
  due_on: string;
  /** The day the sheet has it due, kept so a late bill can say so. */
  planned_on: string;
  amount_cents: number;
  kind: "bill" | "income";
  paid: boolean;
  section: Section;
};

/** Both of you are paid on the 15th and the last day of the month; a pay cell lands on that day if it's in its week. */
function payDayInWeek(week: { start: string; end: string }): string {
  for (let d = week.start; d <= week.end; d = addDays(d, 1)) {
    const day = Number(d.slice(8, 10));
    const monthEnd = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
    if (day === 15 || day === monthEnd) return d;
  }
  return week.end;
}

/**
 * Everything the sheet plans in and out of the two checking accounts from
 * the start of this week through `end`, each marked paid if the bank already
 * has it. Pooled rows (Misc, Venmo, BankForge) in a week that has started are
 * actuals filled in from the bank, so they count as paid; transfers between
 * the two of you are left out (they move money between your accounts).
 */
export function sheetPlan(weeks: SheetWeek[], today: string, end: string, accounts: Partial<Record<Section, BankAccount | null>> = {}): PlannedItem[] {
  const out: PlannedItem[] = [];
  for (const w of weeks) {
    if (w.end < today || w.start > end) continue;
    const started = w.start <= today;
    for (const s of ["fz", "ym"] as const) {
      const items = w[s].items.filter((it) => !TRANSFER_ROW.test(it.label));
      const acct = accounts[s];
      const matchable = items.filter((it) => !POOLED_ROW.test(it.label) || /income from work/i.test(it.label));
      const posted = new Set(acct && started ? matchPosted(matchable, acct.txns, w.start, w.end).posted.map((i) => i.row) : []);
      for (const it of items) {
        const income = it.cents > 0 && /income/i.test(it.label);
        const pooled = POOLED_ROW.test(it.label) && !income;
        const planned_on = income ? payDayInWeek(w) : dueDateInWeek(w, it.dueDay);
        if (planned_on > end) continue;
        const paid = posted.has(it.row) || (pooled && started);
        out.push({
          name: `${it.label.replace(/\s+\(A\)\s*$/, "").trim()} (${SECTION_ROWS[s].who})`,
          due_on: !paid && planned_on < today ? today : planned_on,
          planned_on,
          amount_cents: Math.abs(it.cents),
          kind: income || it.cents > 0 ? "income" : "bill",
          paid,
          section: s,
        });
      }
    }
  }
  return out.sort((a, b) => a.due_on.localeCompare(b.due_on) || b.amount_cents - a.amount_cents);
}

import { addDays } from "./normalize";
import type { Cadence } from "./recurring";
import type { RecurringItem } from "./recurring";

/**
 * The next 7 days as one plan: cash in checking, what has to leave it, what
 * lands in it, and what's left. Bills come from the saved bills and from
 * charges that repeat in history (a repeat close to a saved bill is the same
 * bill and is counted once); paychecks come from history.
 */

export type WeekItem = {
  name: string;
  due_on: string;
  amount_cents: number;
  kind: "bill" | "income";
  source: "recurring" | "bill" | "sheet";
  /** For a sheet bill counted today because its due day passed unpaid. */
  late_from?: string;
};

/** One line of the cash-flow sheet's plan (see sheetPlan in sheet.ts). */
export type PlannedLine = { name: string; due_on: string; planned_on: string; amount_cents: number; kind: "bill" | "income"; paid: boolean };

export type SavedBillDue = { name: string | null; due_on: string | null; amount_cents: number | null; paid: boolean | null };
export type CashAccount = { name: string; balance_cents: number };

export type WeekPlan = {
  today: string;
  weekEnd: string;
  days: string[];
  cashCents: number | null;
  accounts: CashAccount[];
  out: WeekItem[];
  pay: WeekItem[];
  dueCents: number;
  payCents: number;
  /** Cash − due out + pay in; null without a checking balance. */
  afterCents: number | null;
  /** Cash less bills due before the next paycheck; null without a paycheck or balance. */
  untilPaydayCents: number | null;
  nextPay: RecurringItem | null;
  /** What repeats or is planned after the window, soonest first. */
  later: RecurringItem[];
  /** Already through the bank this week (sheet plan only). */
  paid: WeekItem[];
  /** Where the in/out lines came from. */
  source: "sheet" | "history";
};

const near = (a: WeekItem, r: { amount_cents: number; next_on: string }) =>
  Math.abs(a.amount_cents - r.amount_cents) <= Math.max(500, a.amount_cents * 0.1) &&
  Math.abs(Date.parse(a.due_on) - Date.parse(r.next_on)) <= 3 * 86_400_000;

/** Next occurrence after `iso` for a cadence: 7 or 14 days, or the same day next month. */
export function stepCadence(iso: string, cadence: Cadence): string {
  if (cadence === "weekly") return addDays(iso, 7);
  if (cadence === "biweekly") return addDays(iso, 14);
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Every date a repeating item falls on from its next date through `end`. */
export function occurrences(item: RecurringItem, end: string): string[] {
  const out: string[] = [];
  for (let d = item.next_on; d <= end && out.length < 60; d = stepCadence(d, item.cadence)) out.push(d);
  return out;
}

export function weekPlan(input: {
  today: string;
  accounts: CashAccount[] | null;
  savedDue: SavedBillDue[];
  recurring: RecurringItem[];
  /** How many days ahead, today included: 7 (default) or 14. */
  days?: number;
  /**
   * The cash-flow sheet's plan from the start of this week through the window
   * and two weeks past it. When given, it is the source of what goes in and
   * out of checking (history-based repeats are ignored: many are card charges
   * that never touch checking), and lines already at the bank show as paid.
   */
  planned?: PlannedLine[] | null;
}): WeekPlan {
  const { today, recurring } = input;
  const span = Math.max(1, input.days ?? 7);
  const weekEnd = addDays(today, span - 1);
  const days = Array.from({ length: span }, (_, i) => addDays(today, i));

  if (input.planned) return fromSheet(input, span, weekEnd, days);

  const saved: WeekItem[] = input.savedDue
    .filter((b) => b.due_on && b.due_on >= today && b.due_on <= weekEnd && !b.paid && b.amount_cents)
    .map((b) => ({ name: b.name ?? "Bill", due_on: b.due_on as string, amount_cents: b.amount_cents as number, kind: "bill", source: "bill" }));
  const repeating: WeekItem[] = recurring
    .filter((r) => r.next_on >= today)
    .flatMap((r) => occurrences(r, weekEnd).map((d) => ({ ...r, next_on: d })))
    .filter((r) => r.kind === "income" || !saved.some((b) => near(b, r)))
    .map((r) => ({ name: r.name, due_on: r.next_on, amount_cents: r.amount_cents, kind: r.kind, source: "recurring" }));
  const all = [...saved, ...repeating].sort((a, b) => a.due_on.localeCompare(b.due_on) || b.amount_cents - a.amount_cents);
  const out = all.filter((i) => i.kind === "bill");
  const pay = all.filter((i) => i.kind === "income");
  const dueCents = out.reduce((s, i) => s + i.amount_cents, 0);
  const payCents = pay.reduce((s, i) => s + i.amount_cents, 0);

  const accounts = input.accounts ?? [];
  const cashCents = input.accounts === null || accounts.length === 0 ? null : accounts.reduce((s, a) => s + a.balance_cents, 0);

  const nextPay = recurring.find((r) => r.kind === "income" && r.next_on >= today) ?? null;
  // Until payday: saved bills this week plus every repeating bill before the paycheck, even past the week.
  const untilPaydayCents = (() => {
    if (cashCents === null || !nextPay) return null;
    const savedBefore = saved.filter((b) => b.due_on < nextPay.next_on);
    const repeatBefore = recurring
      .filter((r) => r.kind === "bill" && r.next_on >= today && r.next_on < nextPay.next_on)
      .filter((r) => !savedBefore.some((b) => near(b, r)));
    return cashCents - [...savedBefore, ...repeatBefore].reduce((s, i) => s + i.amount_cents, 0);
  })();

  return {
    today,
    weekEnd,
    days,
    cashCents,
    accounts,
    out,
    pay,
    dueCents,
    payCents,
    afterCents: cashCents === null ? null : cashCents - dueCents + payCents,
    untilPaydayCents,
    nextPay,
    later: recurring
      .flatMap((r) => occurrences(r, addDays(weekEnd, 14)).map((d) => ({ ...r, next_on: d })))
      .filter((r) => r.next_on > weekEnd)
      .sort((a, b) => a.next_on.localeCompare(b.next_on))
      .slice(0, 8),
    paid: [],
    source: "history",
  };
}

function fromSheet(
  input: { today: string; accounts: CashAccount[] | null; savedDue: SavedBillDue[]; planned?: PlannedLine[] | null },
  span: number,
  weekEnd: string,
  days: string[]
): WeekPlan {
  const { today } = input;
  const planned = input.planned ?? [];
  const toItem = (p: PlannedLine): WeekItem => ({
    name: p.name,
    due_on: p.due_on,
    amount_cents: p.amount_cents,
    kind: p.kind,
    source: "sheet",
    late_from: !p.paid && p.planned_on < today ? p.planned_on : undefined,
  });
  const inWindow = planned.filter((p) => p.due_on <= weekEnd);
  const open = inWindow.filter((p) => !p.paid && p.due_on >= today);
  const out = open.filter((p) => p.kind === "bill").map(toItem);
  const pay = open.filter((p) => p.kind === "income").map(toItem);
  const paid = inWindow.filter((p) => p.paid).map(toItem);
  const dueCents = out.reduce((s, i) => s + i.amount_cents, 0);
  const payCents = pay.reduce((s, i) => s + i.amount_cents, 0);
  const accounts = input.accounts ?? [];
  const cashCents = input.accounts === null || accounts.length === 0 ? null : accounts.reduce((s, a) => s + a.balance_cents, 0);
  const firstPay = planned.find((p) => p.kind === "income" && !p.paid && p.due_on >= today) ?? null;
  const nextPay: RecurringItem | null = firstPay
    ? { name: firstPay.name, kind: "income", amount_cents: firstPay.amount_cents, cadence: "biweekly", last_on: firstPay.due_on, next_on: firstPay.due_on, count: 0, group_key: null }
    : null;
  const untilPaydayCents =
    cashCents === null || !firstPay
      ? null
      : cashCents - planned.filter((p) => p.kind === "bill" && !p.paid && p.due_on >= today && p.due_on < firstPay.due_on).reduce((s, p) => s + p.amount_cents, 0);
  const later: RecurringItem[] = planned
    .filter((p) => !p.paid && p.due_on > weekEnd)
    .slice(0, 10)
    .map((p) => ({ name: p.name, kind: p.kind, amount_cents: p.amount_cents, cadence: "monthly", last_on: p.due_on, next_on: p.due_on, count: 0, group_key: null }));
  void span;
  return {
    today,
    weekEnd,
    days,
    cashCents,
    accounts,
    out,
    pay,
    dueCents,
    payCents,
    afterCents: cashCents === null ? null : cashCents - dueCents + payCents,
    untilPaydayCents,
    nextPay,
    later,
    paid,
    source: "sheet",
  };
}

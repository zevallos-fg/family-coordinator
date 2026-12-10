import { addDays } from "./normalize";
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
  source: "recurring" | "bill";
};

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
  /** Recurring items after this week, soonest first, at most 6. */
  later: RecurringItem[];
};

const near = (a: WeekItem, r: { amount_cents: number; next_on: string }) =>
  Math.abs(a.amount_cents - r.amount_cents) <= Math.max(500, a.amount_cents * 0.1) &&
  Math.abs(Date.parse(a.due_on) - Date.parse(r.next_on)) <= 3 * 86_400_000;

export function weekPlan(input: {
  today: string;
  accounts: CashAccount[] | null;
  savedDue: SavedBillDue[];
  recurring: RecurringItem[];
}): WeekPlan {
  const { today, recurring } = input;
  const weekEnd = addDays(today, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));

  const saved: WeekItem[] = input.savedDue
    .filter((b) => b.due_on && b.due_on >= today && b.due_on <= weekEnd && !b.paid && b.amount_cents)
    .map((b) => ({ name: b.name ?? "Bill", due_on: b.due_on as string, amount_cents: b.amount_cents as number, kind: "bill", source: "bill" }));
  const repeating: WeekItem[] = recurring
    .filter((r) => r.next_on >= today && r.next_on <= weekEnd)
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
    later: recurring.filter((r) => r.next_on > weekEnd).slice(0, 6),
  };
}

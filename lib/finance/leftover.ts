import { merchantName, type GroupLine } from "./ui";

/**
 * Month-end left over: what this month's pay leaves after every budget is
 * spent. It starts at the plan (pay − every limit) and each category that goes
 * over its limit, or spends with no limit set, takes that much off. Underspent
 * categories don't add back until the month is over: the plan assumes each
 * budget will be used.
 */

export type IncomeSource = {
  name: string;
  /** What this source paid last month: the expectation for this month. */
  expectedCents: number;
  receivedCents: number;
};

export type IncomeRow = { posted_on: string; amount_cents: number; group_key: string | null; description: string; counterparty: string | null };

/** This month's pay by source, expected from last month's paychecks. Only the Income category counts as pay. */
export function incomeSources(rows: IncomeRow[], month: string): IncomeSource[] {
  const [y, m] = month.split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const cur = month.slice(0, 7);
  const by = new Map<string, IncomeSource>();
  for (const r of rows) {
    if (r.group_key !== "income" || r.amount_cents >= 0) continue;
    const ym = r.posted_on.slice(0, 7);
    if (ym !== prev && ym !== cur) continue;
    const name = merchantName(r.description, r.counterparty);
    const s = by.get(name) ?? { name, expectedCents: 0, receivedCents: 0 };
    if (ym === prev) s.expectedCents += -r.amount_cents;
    else s.receivedCents += -r.amount_cents;
    by.set(name, s);
  }
  return [...by.values()].sort((a, b) => Math.max(b.expectedCents, b.receivedCents) - Math.max(a.expectedCents, a.receivedCents));
}

export type Bite = { key: string; label: string; spentCents: number; limitCents: number | null; overCents: number };

export type Leftover = {
  /** Pay this month: each source at the larger of expected and received, plus other money in (refunds filed as Misc income). */
  incomeCents: number;
  extraCents: number;
  limitsCents: number;
  /** Pay − every limit: the left over if every category lands exactly on budget. */
  plannedCents: number;
  bites: Bite[];
  bitesCents: number;
  /** planned − bites. */
  leftoverCents: number;
  onTrack: number;
  withLimit: number;
  /** Pay still to come this month (expected − received, never below 0). */
  payStillComingCents: number;
  /** Unspent budget this month: what's still planned to go out. */
  budgetLeftCents: number;
};

/** Lines: every non-excluded budget line (household, Fees & Interest, Business), at category level. */
export function leftover(lines: GroupLine[], income: IncomeSource[], extraCents: number, labels: Record<string, string> = {}): Leftover {
  const live = lines.filter((l) => !l.is_excluded);
  const incomeCents = income.reduce((s, i) => s + Math.max(i.expectedCents, i.receivedCents), 0) + extraCents;
  const limitsCents = live.reduce((s, l) => s + (l.limit_cents ?? 0), 0);
  const bites: Bite[] = live
    .map((l) => ({
      key: l.key,
      label: labels[l.key] ?? l.label,
      spentCents: l.spent_cents,
      limitCents: l.limit_cents,
      overCents: Math.max(0, l.spent_cents - (l.limit_cents ?? 0)),
    }))
    .filter((b) => b.overCents > 0)
    .sort((a, b) => b.overCents - a.overCents);
  const bitesCents = bites.reduce((s, b) => s + b.overCents, 0);
  const plannedCents = incomeCents - limitsCents;
  const limited = live.filter((l) => l.limit_cents !== null && l.limit_cents > 0);
  return {
    incomeCents,
    extraCents,
    limitsCents,
    plannedCents,
    bites,
    bitesCents,
    leftoverCents: plannedCents - bitesCents,
    onTrack: limited.filter((l) => l.spent_cents <= (l.limit_cents ?? 0)).length,
    withLimit: limited.length,
    payStillComingCents: income.reduce((s, i) => s + Math.max(0, i.expectedCents - i.receivedCents), 0),
    budgetLeftCents: live.reduce((s, l) => s + Math.max(0, (l.limit_cents ?? 0) - l.spent_cents), 0),
  };
}

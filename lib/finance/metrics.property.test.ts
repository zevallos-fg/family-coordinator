/**
 * Property tests for the Money page's numbers: for any transactions, groups,
 * bills and balances, the figures that are supposed to agree do agree.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  budgetSpendKeys,
  cashFlow,
  nestGroups,
  spendSeries,
  splitGroups,
  TRANSFER_GROUP_KEYS,
  type GroupLine,
} from "./ui";
import { weekPlan, type SavedBillDue } from "./week";
import type { RecurringItem } from "./recurring";
import { addDays } from "./normalize";

const RUNS = { numRuns: 300 };

// The family's real group keys, including the parents' children and the excluded ones.
const KEYS = [
  "housing", "debt", "interest_fees", "education", "kids", "evaluna", "groceries", "dining",
  "shopping", "shopping_f", "shopping_y", "gifts", "christmas_2026", "transport", "health",
  "other", "bankforge", "not_spending", "income", "misc_income", "pass_through", "ignored",
] as const;
const EXCLUDED = new Set(["not_spending", "income", "misc_income", "pass_through", "ignored"]);

const groupMeta = fc.record({
  limit: fc.option(fc.integer({ min: 0, max: 500_000 }), { nil: null }),
  sort: fc.integer({ min: 0, max: 200 }),
});
const groupsArb = fc.tuple(...KEYS.map(() => groupMeta)).map((metas) =>
  KEYS.map((key, i) => ({
    key,
    label: key,
    is_household: key !== "bankforge",
    is_excluded: EXCLUDED.has(key),
    sort: metas[i].sort,
    limit_cents: metas[i].limit,
  }))
);

const MONTH = "2026-12-01";
const dayArb = fc.integer({ min: 1, max: 31 }).map((d) => `2026-12-${String(d).padStart(2, "0")}`);
const prevDayArb = fc.integer({ min: 1, max: 30 }).map((d) => `2026-11-${String(d).padStart(2, "0")}`);
const rowArb = fc.record({
  posted_on: fc.oneof(dayArb, prevDayArb),
  amount_cents: fc.integer({ min: -300_000, max: 300_000 }),
  group_key: fc.option(fc.constantFrom(...KEYS), { nil: null }),
});

/** What v_fin_monthly_by_group does: sum per group for the month, every non-excluded group listed. */
function linesFromRows(groups: Awaited<ReturnType<typeof groupsArb.generate>>["value"], rows: Array<{ posted_on: string; amount_cents: number; group_key: string | null }>, upTo: string): GroupLine[] {
  return groups.map((g) => ({
    key: g.key,
    label: g.label,
    is_household: g.is_household,
    is_excluded: g.is_excluded,
    sort: g.sort,
    limit_cents: g.limit_cents,
    spent_cents: rows
      .filter((r) => r.group_key === g.key && r.posted_on.startsWith("2026-12") && r.posted_on <= upTo)
      .reduce((s, r) => s + r.amount_cents, 0),
  }));
}

describe("spent is one number everywhere", () => {
  it("the header's spent equals the budget's household spent, for any rows and groups", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 80 }), dayArb, (groups, rows, today) => {
        const lines = linesFromRows(groups, rows, today);
        const series = spendSeries(rows, MONTH, today, budgetSpendKeys(lines));
        expect(series.spentCents).toBe(splitGroups(lines).householdSpentCents);
      }),
      RUNS
    );
  });

  it("transfers, income, refunds filed as income, fees and business never move spent", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 60 }), dayArb, (groups, rows, today) => {
        const lines = linesFromRows(groups, rows, today);
        const counted = budgetSpendKeys(lines);
        for (const k of [...TRANSFER_GROUP_KEYS, "income", "misc_income", "interest_fees", "bankforge"]) expect(counted.has(k)).toBe(false);
        const extra = rows.map((r) => ({ ...r, group_key: "misc_income", amount_cents: -Math.abs(r.amount_cents) }));
        expect(spendSeries([...rows, ...extra], MONTH, today, counted).spentCents).toBe(spendSeries(rows, MONTH, today, counted).spentCents);
      }),
      RUNS
    );
  });

  it("the sparkline ends at spent and has one point per day so far", () => {
    fc.assert(
      fc.property(fc.array(rowArb, { maxLength: 60 }), dayArb, (rows, today) => {
        const s = spendSeries(rows, MONTH, today, new Set(KEYS));
        expect(s.thisMonth).toHaveLength(Number(today.slice(8)));
        expect(s.thisMonth[s.thisMonth.length - 1]).toBe(s.spentCents);
        expect(s.lastMonth).toHaveLength(30);
      }),
      RUNS
    );
  });
});

describe("the budget's lines add up", () => {
  it("household and separate split the visible lines, and the totals are their sums", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 60 }), (groups, rows) => {
        const lines = linesFromRows(groups, rows, "2026-12-31");
        const { household, separate, householdSpentCents, householdLimitCents } = splitGroups(lines);
        expect(household.length + separate.length).toBe(lines.filter((l) => !l.is_excluded).length);
        expect(householdSpentCents).toBe(household.reduce((s, l) => s + l.spent_cents, 0));
        const limited = household.filter((l) => l.limit_cents !== null);
        expect(householdLimitCents).toBe(limited.length ? limited.reduce((s, l) => s + (l.limit_cents ?? 0), 0) : null);
      }),
      RUNS
    );
  });

  it("Kids and Shopping roll-ups keep every line once and keep the totals", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 60 }), (groups, rows) => {
        const { household, householdSpentCents, householdLimitCents } = splitGroups(linesFromRows(groups, rows, "2026-12-31"));
        const nested = nestGroups(household);
        const keys = nested.flatMap((e) => (e.kind === "line" ? [e.line.key] : e.children.map((c) => c.key)));
        expect([...keys].sort()).toEqual(household.map((l) => l.key).sort());
        expect(nested.reduce((s, e) => s + (e.kind === "line" ? e.line.spent_cents : e.spent_cents), 0)).toBe(householdSpentCents);
        const lim = nested.map((e) => (e.kind === "line" ? e.line.limit_cents : e.limit_cents)).filter((v): v is number => v !== null);
        expect(lim.length ? lim.reduce((s, v) => s + v, 0) : null).toBe(householdLimitCents);
      }),
      RUNS
    );
  });
});

describe("money in and out", () => {
  it("net is in minus out, both non-negative, and transfers change neither", () => {
    fc.assert(
      fc.property(fc.array(rowArb, { maxLength: 80 }), (rows) => {
        const f = cashFlow(rows);
        expect(f.inCents).toBeGreaterThanOrEqual(0);
        expect(f.outCents).toBeGreaterThanOrEqual(0);
        expect(f.netCents).toBe(f.inCents - f.outCents);
        const withTransfers = [...rows, ...rows.map((r) => ({ ...r, group_key: "not_spending" }))];
        expect(cashFlow(withTransfers)).toEqual(f);
      }),
      RUNS
    );
  });

  it("money out is at least household spending charges (it adds fees and business)", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 60 }), (groups, rows) => {
        const lines = linesFromRows(groups, rows, "2026-12-31");
        const counted = budgetSpendKeys(lines);
        const charges = rows.filter((r) => r.posted_on.startsWith("2026-12") && r.amount_cents > 0 && r.group_key && counted.has(r.group_key));
        const month = rows.filter((r) => r.posted_on.startsWith("2026-12"));
        expect(cashFlow(month).outCents).toBeGreaterThanOrEqual(charges.reduce((s, r) => s + r.amount_cents, 0));
      }),
      RUNS
    );
  });
});

describe("next 7 days", () => {
  const TODAY = "2026-12-10";
  const offset = fc.integer({ min: -5, max: 40 });
  const recurringArb = fc.array(
    fc.record({
      name: fc.constantFrom("Truist Pay", "Rocket Money", "FPL", "Toyota", "Netflix"),
      kind: fc.constantFrom("bill" as const, "income" as const),
      amount_cents: fc.integer({ min: 100, max: 500_000 }),
      d: offset,
    }),
    { maxLength: 12 }
  ).map((xs) =>
    xs
      .map(
        (x): RecurringItem => ({
          name: x.name,
          kind: x.kind,
          amount_cents: x.amount_cents,
          cadence: "monthly",
          last_on: addDays(TODAY, x.d - 30),
          next_on: addDays(TODAY, x.d),
          count: 3,
          group_key: null,
        })
      )
      .sort((a, b) => a.next_on.localeCompare(b.next_on))
  );
  const savedArb = fc.array(
    fc.record({ d: offset, amount: fc.option(fc.integer({ min: 0, max: 300_000 }), { nil: null }), paid: fc.boolean() }),
    { maxLength: 6 }
  ).map((xs): SavedBillDue[] => xs.map((x, i) => ({ name: `Bill ${i}`, due_on: addDays(TODAY, x.d), amount_cents: x.amount, paid: x.paid })));
  const accountsArb = fc.option(
    fc.array(fc.record({ name: fc.constantFrom("Checking", "Savings", "Joint"), balance_cents: fc.integer({ min: -50_000, max: 2_000_000 }) }), { maxLength: 4 }),
    { nil: null }
  );

  it("after pay = cash − due out + pay in, and the tiles are the sums of their lists", () => {
    fc.assert(
      fc.property(accountsArb, savedArb, recurringArb, (accounts, savedDue, recurring) => {
        const p = weekPlan({ today: TODAY, accounts, savedDue, recurring });
        expect(p.dueCents).toBe(p.out.reduce((s, i) => s + i.amount_cents, 0));
        expect(p.payCents).toBe(p.pay.reduce((s, i) => s + i.amount_cents, 0));
        if (p.cashCents === null) expect(p.afterCents).toBeNull();
        else {
          expect(p.cashCents).toBe(p.accounts.reduce((s, a) => s + a.balance_cents, 0));
          expect(p.afterCents).toBe(p.cashCents - p.dueCents + p.payCents);
        }
      }),
      RUNS
    );
  });

  it("only this week's unpaid items count; bills out, pay in; later is after the week", () => {
    fc.assert(
      fc.property(accountsArb, savedArb, recurringArb, (accounts, savedDue, recurring) => {
        const p = weekPlan({ today: TODAY, accounts, savedDue, recurring });
        for (const i of [...p.out, ...p.pay]) {
          expect(i.due_on >= TODAY && i.due_on <= p.weekEnd).toBe(true);
          expect(i.amount_cents).toBeGreaterThan(0);
        }
        expect(p.out.every((i) => i.kind === "bill")).toBe(true);
        expect(p.pay.every((i) => i.kind === "income")).toBe(true);
        for (const b of p.out.filter((i) => i.source === "bill")) {
          expect(savedDue.some((s) => s.name === b.name && !s.paid)).toBe(true);
        }
        expect(p.later.every((i) => i.next_on > p.weekEnd)).toBe(true);
        expect(p.days).toHaveLength(7);
      }),
      RUNS
    );
  });

  it("a repeating bill that matches a saved bill is counted once", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 1_000, max: 300_000 }), (d, amount) => {
        const due = addDays(TODAY, d);
        const p = weekPlan({
          today: TODAY,
          accounts: [{ name: "Checking", balance_cents: 100_000 }],
          savedDue: [{ name: "FPL", due_on: due, amount_cents: amount, paid: false }],
          recurring: [{ name: "FPL", kind: "bill", amount_cents: amount, cadence: "monthly", last_on: addDays(due, -30), next_on: due, count: 3, group_key: null }],
        });
        expect(p.out).toHaveLength(1);
        expect(p.dueCents).toBe(amount);
      }),
      RUNS
    );
  });

  it("until payday never exceeds cash on hand", () => {
    fc.assert(
      fc.property(accountsArb, savedArb, recurringArb, (accounts, savedDue, recurring) => {
        const p = weekPlan({ today: TODAY, accounts, savedDue, recurring });
        if (p.untilPaydayCents !== null && p.cashCents !== null) expect(p.untilPaydayCents).toBeLessThanOrEqual(p.cashCents);
      }),
      RUNS
    );
  });
});

import { incomeSources, leftover } from "./leftover";
import { occurrences, stepCadence } from "./week";

describe("month-end left over", () => {
  const sourceArb = fc.array(
    fc.record({ name: fc.constantFrom("Nubank", "Truist Pay", "Bonus"), expectedCents: fc.integer({ min: 0, max: 1_500_000 }), receivedCents: fc.integer({ min: 0, max: 1_500_000 }) }),
    { maxLength: 3 }
  );

  it("left over = plan − overspending, plan = pay − every limit", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 60 }), sourceArb, fc.integer({ min: 0, max: 500_000 }), (groups, rows, income, extra) => {
        const lines = linesFromRows(groups, rows, "2026-12-31");
        const l = leftover(lines, income, extra);
        expect(l.plannedCents).toBe(l.incomeCents - l.limitsCents);
        expect(l.leftoverCents).toBe(l.plannedCents - l.bitesCents);
        expect(l.bitesCents).toBe(l.bites.reduce((s, b) => s + b.overCents, 0));
        expect(l.bites.every((b) => b.overCents > 0)).toBe(true);
        expect(l.onTrack).toBeLessThanOrEqual(l.withLimit);
        expect(l.payStillComingCents).toBeGreaterThanOrEqual(0);
        expect(l.budgetLeftCents).toBeGreaterThanOrEqual(0);
      }),
      RUNS
    );
  });

  it("spending more in any category never raises left over, and going over takes it off dollar for dollar", () => {
    fc.assert(
      fc.property(groupsArb, fc.array(rowArb, { maxLength: 40 }), sourceArb, fc.nat({ max: 21 }), fc.integer({ min: 1, max: 200_000 }), (groups, rows, income, idx, more) => {
        const lines = linesFromRows(groups, rows, "2026-12-31");
        const live = lines.filter((l) => !l.is_excluded);
        if (live.length === 0) return;
        const target = live[idx % live.length];
        const before = leftover(lines, income, 0);
        const after = leftover(lines.map((l) => (l.key === target.key ? { ...l, spent_cents: l.spent_cents + more } : l)), income, 0);
        expect(after.leftoverCents).toBeLessThanOrEqual(before.leftoverCents);
        const cap = target.limit_cents ?? 0;
        const overBefore = Math.max(0, target.spent_cents - cap);
        const overAfter = Math.max(0, target.spent_cents + more - cap);
        expect(before.leftoverCents - after.leftoverCents).toBe(overAfter - overBefore);
      }),
      RUNS
    );
  });

  it("pay by source: last month is the expectation, this month is what's in; only the Income category is pay", () => {
    const rows = [
      { posted_on: "2026-11-13", amount_cents: -582372, group_key: "income", description: "NU NORTH AMERICA DES:PAYROLL", counterparty: null },
      { posted_on: "2026-11-25", amount_cents: -585231, group_key: "income", description: "NU NORTH AMERICA DES:PAYROLL", counterparty: null },
      { posted_on: "2026-12-12", amount_cents: -585000, group_key: "income", description: "NU NORTH AMERICA DES:PAYROLL", counterparty: null },
      { posted_on: "2026-12-09", amount_cents: -200000, group_key: "misc_income", description: "PURCH RTN DELISA SKEET", counterparty: null },
      { posted_on: "2026-10-30", amount_cents: -528228, group_key: "income", description: "NU NORTH AMERICA DES:PAYROLL", counterparty: null },
    ];
    const s = incomeSources(rows, "2026-12-01");
    expect(s).toHaveLength(1);
    expect(s[0].expectedCents).toBe(582372 + 585231);
    expect(s[0].receivedCents).toBe(585000);
  });
});

describe("two weeks ahead", () => {
  it("repeats land every cadence step inside the window, and a month step keeps the day or the month's last day", () => {
    expect(stepCadence("2026-01-31", "monthly")).toBe("2026-02-28");
    expect(stepCadence("2026-12-15", "monthly")).toBe("2027-01-15");
    fc.assert(
      fc.property(fc.constantFrom("weekly" as const, "biweekly" as const, "monthly" as const), fc.integer({ min: 0, max: 13 }), (cadence, d) => {
        const item: RecurringItem = { name: "x", kind: "bill", amount_cents: 100, cadence, last_on: "2026-11-01", next_on: addDays("2026-12-10", d), count: 3, group_key: null };
        const end = addDays("2026-12-10", 13);
        const occ = occurrences(item, end);
        expect(occ[0]).toBe(item.next_on);
        expect(occ.every((x) => x <= end)).toBe(true);
        for (let i = 1; i < occ.length; i++) expect(occ[i]).toBe(stepCadence(occ[i - 1], cadence));
        expect(stepCadence(occ[occ.length - 1], cadence) > end).toBe(true);
      }),
      RUNS
    );
  });

  it("the 2-week plan covers 14 days and contains everything the 1-week plan does", () => {
    const TODAY = "2026-12-10";
    fc.assert(
      fc.property(
        fc.array(fc.record({ kind: fc.constantFrom("bill" as const, "income" as const), amount: fc.integer({ min: 100, max: 400_000 }), d: fc.integer({ min: 0, max: 30 }), cadence: fc.constantFrom("weekly" as const, "biweekly" as const, "monthly" as const) }), { maxLength: 8 }),
        (xs) => {
          const recurring = xs.map((x, i): RecurringItem => ({ name: `R${i}`, kind: x.kind, amount_cents: x.amount, cadence: x.cadence, last_on: "2026-11-01", next_on: addDays(TODAY, x.d), count: 3, group_key: null })).sort((a, b) => a.next_on.localeCompare(b.next_on));
          const p7 = weekPlan({ today: TODAY, accounts: [{ name: "C", balance_cents: 0 }], savedDue: [], recurring });
          const p14 = weekPlan({ today: TODAY, accounts: [{ name: "C", balance_cents: 0 }], savedDue: [], recurring, days: 14 });
          expect(p14.days).toHaveLength(14);
          const key = (i: { name: string; due_on: string }) => `${i.name}@${i.due_on}`;
          const k14 = new Set([...p14.out, ...p14.pay].map(key));
          for (const i of [...p7.out, ...p7.pay]) expect(k14.has(key(i))).toBe(true);
          expect(p14.dueCents).toBeGreaterThanOrEqual(p7.dueCents);
          expect(p14.later.every((i) => i.next_on > p14.weekEnd)).toBe(true);
        }
      ),
      RUNS
    );
  });
});

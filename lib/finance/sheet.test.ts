import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  balanceAt,
  checkSection,
  dueDateInWeek,
  parseDueDay,
  parseMoney,
  parseSheet,
  sheetBillsDue,
  type BankTxn,
  type SheetPayload,
} from "./sheet";
import { addDays } from "./normalize";

describe("reading the sheet's cells", () => {
  it("parses the sheet's money formats", () => {
    expect(parseMoney("$5,852.31 ")).toBe(585231);
    expect(parseMoney("($1,000.00)")).toBe(-100000);
    expect(parseMoney(" $ (84.32)")).toBe(-8432);
    expect(parseMoney("-1000")).toBe(-100000);
    expect(parseMoney("$0.00 ")).toBe(0);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("N/A")).toBeNull();
  });

  it("parses loose due days", () => {
    expect(parseDueDay("1")).toBe(1);
    expect(parseDueDay("1st")).toBe(1);
    expect(parseDueDay("26 th")).toBe(26);
    expect(parseDueDay("8th")).toBe(8);
    expect(parseDueDay("N/A")).toBeNull();
    expect(parseDueDay("")).toBeNull();
  });

  it("round-trips any amount the sheet's format can show", () => {
    fc.assert(
      fc.property(fc.integer({ min: -10_000_000, max: 10_000_000 }), (cents) => {
        const abs = (Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        expect(parseMoney(cents < 0 ? `($${abs})` : `$${abs} `)).toBe(cents);
      }),
      { numRuns: 300 }
    );
  });
});

// The real December window of Fernando's section, as the Sheets connector returns it.
const LABELS: string[][] = Array.from({ length: 46 }, () => [""]);
const set = (row: number, label: string, due = "") => (LABELS[row - 1] = [label, "", due]);
set(1, "Expenses");
set(2, "Income From Work", "N/A");
set(3, "Chase Amazon", "1");
set(5, "Citi-Simplicity", "2");
set(6, "Discover Cash", "8");
set(9, "BOA Repayment", "18th");
set(13, "Monthly Home Expenses", "8th");
set(17, "Nelnet - F  (A)", "26 th");
set(18, "Misc", "N/A");
set(20, "Y & F Transfers", "N/A");
set(21, "Bankforge Expenses");
set(25, "FZ Subtotal");

function grid(cols: Record<number, string>[]): string[][] {
  return Array.from({ length: 46 }, (_, r) => cols.map((c) => c[r + 1] ?? ""));
}
const REAL: SheetPayload = {
  labels: LABELS,
  values: grid([
    { 1: "11/27/2026", 2: "$5,852.31 ", 18: "($261.51)", 25: "$8,034.74 " },
    { 1: "12/4/2026", 9: "($642.00)", 17: "($450.00)", 18: "($1,496.69)", 20: "($3,000.00)", 21: "($65.34)", 25: "$2,380.71 " },
    { 1: "12/11/2026", 3: "($500.00)", 5: "($400.00)", 6: "($300.00)", 13: "($261.42)", 25: "$919.29 " },
  ]),
  reconciled_fz: [true, true, false],
  reconciled_ym: [false, false, false],
};

describe("the sheet against the bank, on real December numbers", () => {
  const weeks = parseSheet(REAL);
  // BofA checking as the feed has it: $1,536.67 now, with the lines after Nov 27 that matter here.
  const txns: BankTxn[] = [
    { posted_on: "2026-11-30", amount_cents: 45000 },
    { posted_on: "2026-12-01", amount_cents: 100000 },
    { posted_on: "2026-12-02", amount_cents: 64200 },
    { posted_on: "2026-12-02", amount_cents: 6534 },
    { posted_on: "2026-12-03", amount_cents: 300000 },
    { posted_on: "2026-12-01", amount_cents: 49669 },
    { posted_on: "2026-12-04", amount_cents: 13000 },
    { posted_on: "2026-12-04", amount_cents: 28400 },
    { posted_on: "2026-12-07", amount_cents: 43004 },
  ];
  const acct = { balanceCents: 153667, txns, firstOn: "2026-10-05" };

  it("reads three weeks with their subtotals and the reconciled marks", () => {
    expect(weeks.map((w) => w.end)).toEqual(["2026-11-27", "2026-12-04", "2026-12-11"]);
    expect(weeks[1].fz.subtotalCents).toBe(238071);
    expect(weeks[1].fz.reconciled).toBe(true);
    expect(weeks[2].fz.items.map((i) => i.label)).toEqual(["Chase Amazon", "Citi-Simplicity", "Discover Cash", "Monthly Home Expenses"]);
  });

  it("finds the $414 the Dec 4 week is off by (the two Costco charges dated Dec 4)", () => {
    const c = checkSection(weeks, "fz", acct, "2026-12-10");
    const dec4 = c.tieOuts.find((t) => t.end === "2026-12-04")!;
    expect(dec4.diffCents).toBe(-41400);
    expect(dec4.reconciled).toBe(true);
    expect(c.tieOuts.find((t) => t.end === "2026-11-27")!.diffCents).toBe(0);
  });

  it("this week: bank now less what's still to go out, against the sheet's Friday", () => {
    const c = checkSection(weeks, "fz", acct, "2026-12-10");
    expect(c.current!.stillToPost.map((i) => i.label)).toEqual(["Chase Amazon", "Citi-Simplicity", "Discover Cash", "Monthly Home Expenses"]);
    expect(c.current!.expectedFridayCents).toBe(153667 - 146142);
    expect(c.current!.diffCents).toBe(153667 - 146142 - 91929);
  });

  it("bills from the sheet feed the next 7 days, dated by due day, transfers and pooled rows left out", () => {
    const due = sheetBillsDue(weeks, "2026-12-10", "2026-12-16", { fz: acct });
    expect(due.map((d) => [d.name, d.due_on, d.amount_cents])).toEqual([
      // Due days 1 and 2 aren't in the week, so Friday; 8 has passed unpaid, so it's due now.
      ["Chase Amazon (Fernando)", "2026-12-11", 50000],
      ["Citi-Simplicity (Fernando)", "2026-12-11", 40000],
      ["Discover Cash (Fernando)", "2026-12-10", 30000],
      ["Monthly Home Expenses (Fernando)", "2026-12-10", 26142],
    ]);
  });
});

describe("properties", () => {
  const START = "2026-10-03"; // a Saturday; weeks end on Fridays
  const weekArb = fc.array(
    fc.record({
      bills: fc.array(fc.record({ row: fc.constantFrom(3, 5, 6, 9, 13, 17), cents: fc.integer({ min: 1_000, max: 200_000 }), offset: fc.integer({ min: 0, max: 6 }) }), { maxLength: 4 }),
      pay: fc.option(fc.integer({ min: 100_000, max: 700_000 }), { nil: null }),
    }),
    { minLength: 2, maxLength: 8 }
  );

  /** A sheet whose plan the bank followed exactly, and that bank. */
  function build(plan: Array<{ bills: Array<{ row: number; cents: number; offset: number }>; pay: number | null }>, opening: number) {
    const cols: Record<number, string>[] = [];
    const txns: BankTxn[] = [];
    let running = opening;
    plan.forEach((w, i) => {
      const start = addDays(START, i * 7);
      const end = addDays(start, 6);
      const col: Record<number, string> = { 1: `${Number(end.slice(5, 7))}/${Number(end.slice(8, 10))}/${end.slice(0, 4)}` };
      const byRow = new Map<number, number>();
      for (const b of w.bills) {
        if (byRow.has(b.row)) continue;
        byRow.set(b.row, b.cents);
        txns.push({ posted_on: addDays(start, b.offset), amount_cents: b.cents });
        running -= b.cents;
      }
      for (const [row, cents] of byRow) col[row] = `($${(cents / 100).toFixed(2)})`;
      if (w.pay) {
        col[2] = `$${(w.pay / 100).toFixed(2)}`;
        txns.push({ posted_on: end, amount_cents: -w.pay });
        running += w.pay;
      }
      col[25] = running < 0 ? `($${(-running / 100).toFixed(2)})` : `$${(running / 100).toFixed(2)}`;
      cols.push(col);
    });
    return { payload: { labels: LABELS, values: grid(cols) } as SheetPayload, txns, closing: running };
  }

  it("when the bank follows the sheet, every past Friday ties and nothing is missed", () => {
    fc.assert(
      fc.property(weekArb, fc.integer({ min: 0, max: 2_000_000 }), (plan, opening) => {
        const { payload, txns, closing } = build(plan, opening);
        const weeks = parseSheet(payload);
        const today = addDays(weeks[weeks.length - 1].end, 1);
        const acct = { balanceCents: closing, txns, firstOn: START };
        const c = checkSection(weeks, "fz", acct, today, { pastWeeks: 20 });
        expect(c.tieOuts.length).toBe(weeks.length);
        expect(c.tieOuts.every((t) => t.diffCents === 0)).toBe(true);
        expect(c.missed).toEqual([]);
      }),
      { numRuns: 200 }
    );
  });

  it("a bill that never went out shows as missed, and every later Friday is off by exactly it", () => {
    fc.assert(
      fc.property(weekArb, fc.integer({ min: 0, max: 2_000_000 }), fc.nat(), (plan, opening, pick) => {
        const { payload, txns, closing } = build(plan, opening);
        const bills = txns.filter((t) => t.amount_cents > 0);
        if (bills.length === 0) return;
        const drop = bills[pick % bills.length];
        const kept = txns.filter((t) => t !== drop);
        const weeks = parseSheet(payload);
        const today = addDays(weeks[weeks.length - 1].end, 1);
        const c = checkSection(weeks, "fz", { balanceCents: closing + drop.amount_cents, txns: kept, firstOn: START }, today, { pastWeeks: 20 });
        expect(c.missed.some((m) => -m.cents === drop.amount_cents)).toBe(true);
        for (const t of c.tieOuts) expect(t.diffCents).toBe(t.end >= drop.posted_on ? drop.amount_cents : 0);
      }),
      { numRuns: 200 }
    );
  });

  it("balanceAt walks back exactly: today's balance at the last posting day, and each day differs by that day's lines", () => {
    fc.assert(
      fc.property(fc.array(fc.record({ d: fc.integer({ min: 0, max: 40 }), c: fc.integer({ min: -300_000, max: 300_000 }) }), { maxLength: 30 }), fc.integer({ min: -100_000, max: 1_000_000 }), (xs, bal) => {
        const txns = xs.map((x) => ({ posted_on: addDays(START, x.d), amount_cents: x.c }));
        const acct = { balanceCents: bal, txns, firstOn: START };
        expect(balanceAt(acct, addDays(START, 40))).toBe(bal);
        for (let i = 1; i <= 40; i++) {
          const dayLines = txns.filter((t) => t.posted_on === addDays(START, i)).reduce((s, t) => s + t.amount_cents, 0);
          expect((balanceAt(acct, addDays(START, i - 1)) as number) - (balanceAt(acct, addDays(START, i)) as number)).toBe(dayLines);
        }
      }),
      { numRuns: 200 }
    );
  });

  it("a due day inside the week lands on that day; otherwise on the Friday", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), fc.option(fc.integer({ min: 1, max: 31 }), { nil: null }), (i, due) => {
        const start = addDays(START, i * 7);
        const week = { start, end: addDays(start, 6) };
        const d = dueDateInWeek(week, due);
        expect(d >= week.start && d <= week.end).toBe(true);
        if (due !== null && d !== week.end) expect(Number(d.slice(8, 10))).toBe(due);
      }),
      { numRuns: 300 }
    );
  });
});

import { matchPosted, sheetPlan, type SheetItem } from "./sheet";
import { weekPlan } from "./week";

describe("what's paid and what's due, from the sheet", () => {
  it("a cell paid in two or three bank lines counts as paid (Macy's $66.20 + $50; Hernan $85 + $825)", () => {
    const item = (cents: number, row = 38): SheetItem => ({ row, label: "x", cents, dueDay: 1, isBill: true });
    const lines = [
      { posted_on: "2026-11-30", amount_cents: 8500 },
      { posted_on: "2026-12-02", amount_cents: 82500 },
      { posted_on: "2026-12-02", amount_cents: 6620 },
      { posted_on: "2026-12-02", amount_cents: 5000 },
    ];
    const r = matchPosted([item(-91000), item(-11620, 34)], lines, "2026-11-28", "2026-12-04");
    expect(r.unposted).toEqual([]);
    expect(matchPosted([item(-99999)], lines, "2026-11-28", "2026-12-04").unposted).toHaveLength(1);
  });

  it("this week's sheet lines: bills not at the bank are due (late ones flagged), Misc actuals are paid", () => {
    const weeks = parseSheet({
      ...REAL,
      values: REAL.values.map((r, i) => (i === 17 ? [...r.slice(0, 2), "($430.04)"] : r)),
    });
    const acct = { balanceCents: 153667, txns: [{ posted_on: "2026-12-07", amount_cents: 43004 }], firstOn: "2026-10-05" };
    const plan = sheetPlan(weeks, "2026-12-10", "2026-12-23", { fz: acct });
    const due = plan.filter((p) => !p.paid).map((p) => [p.name, p.due_on, p.planned_on, p.amount_cents]);
    expect(due).toEqual([
      ["Chase Amazon (Fernando)", "2026-12-11", "2026-12-11", 50000],
      ["Citi-Simplicity (Fernando)", "2026-12-11", "2026-12-11", 40000],
      ["Discover Cash (Fernando)", "2026-12-10", "2026-12-08", 30000],
      ["Monthly Home Expenses (Fernando)", "2026-12-10", "2026-12-08", 26142],
    ].sort((a, b) => String(a[1]).localeCompare(String(b[1])) || Number(b[3]) - Number(a[3])));
    expect(plan.filter((p) => p.paid).map((p) => p.name)).toEqual(["Misc (Fernando)"]);

    const w = weekPlan({ today: "2026-12-10", accounts: [{ name: "BofA", balance_cents: 153667 }], savedDue: [], recurring: [], planned: plan });
    expect(w.source).toBe("sheet");
    expect(w.dueCents).toBe(146142);
    expect(w.afterCents).toBe(153667 - 146142);
    expect(w.out.filter((i) => i.late_from).map((i) => i.name)).toEqual(["Discover Cash (Fernando)", "Monthly Home Expenses (Fernando)"]);
    expect(w.paid.map((i) => i.name)).toEqual(["Misc (Fernando)"]);
  });

  it("with the sheet as the plan: due out is the unpaid bills in the window, after = cash − due + pay, paid never counts", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            d: fc.integer({ min: -3, max: 27 }),
            cents: fc.integer({ min: 100, max: 500_000 }),
            kind: fc.constantFrom("bill" as const, "income" as const),
            paid: fc.boolean(),
          }),
          { maxLength: 20 }
        ),
        fc.integer({ min: -50_000, max: 2_000_000 }),
        fc.constantFrom(7, 14),
        (xs, cash, days) => {
          const today = "2026-12-10";
          const planned = xs
            .map((x, i) => {
              const planned_on = addDays(today, x.d);
              return { name: `L${i}`, planned_on, due_on: !x.paid && planned_on < today ? today : planned_on, amount_cents: x.cents, kind: x.kind, paid: x.paid };
            })
            .sort((a, b) => a.due_on.localeCompare(b.due_on));
          const w = weekPlan({ today, accounts: [{ name: "C", balance_cents: cash }], savedDue: [], recurring: [], planned, days });
          const end = addDays(today, days - 1);
          const want = planned.filter((p) => !p.paid && p.kind === "bill" && p.due_on <= end).reduce((s, p) => s + p.amount_cents, 0);
          expect(w.dueCents).toBe(want);
          expect(w.afterCents).toBe(cash - w.dueCents + w.payCents);
          for (const i of [...w.out, ...w.pay]) expect(planned.find((p) => p.name === i.name)!.paid).toBe(false);
          expect(w.later.every((l) => l.next_on > end)).toBe(true);
        }
      ),
      { numRuns: 300 }
    );
  });
});

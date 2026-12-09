import { describe, expect, it } from "vitest";
import { HANDLERS, ToolError } from "./tools";
import { aprPercentToBps, dollarsToCents, formatBps, formatCents, isCalendarDate, matchDebts } from "./finance";
import { SupabaseError, type UserClient } from "./supabase";

const VENTURE = "aaaaaaaa-1111-4111-8111-111111111111";
const QUICK = "bbbbbbbb-2222-4222-8222-222222222222";
const LC = "cccccccc-3333-4333-8333-333333333333";

const DEBTS = [
  { id: VENTURE, name: "Cap One-Venture", owner_label: "Fernando", apr_bps: 2999, is_active: true },
  { id: QUICK, name: "Cap One-Quicksilver", owner_label: "Yenny", apr_bps: null, is_active: true },
  { id: LC, name: "LendingClub", owner_label: "Fernando", apr_bps: 1899, is_active: true },
];

type Call = { table: string; query?: string; row?: Record<string, unknown> };

function fakeDb(over: Partial<Record<string, unknown[]>> = {}, opts: { failUpdate?: boolean } = {}) {
  const selects: Call[] = [];
  const inserts: Call[] = [];
  const updates: Call[] = [];
  const data: Record<string, unknown[]> = {
    families: [{ timezone: "America/New_York" }],
    fin_debts: DEBTS,
    fin_debt_snapshots: [],
    fin_bills: [],
    v_fin_debt_summary: [],
    v_fin_payoff_order: [],
    v_fin_bills_due: [],
    v_fin_monthly_by_group: [],
    v_fin_account_coverage: [],
    v_fin_pass_through_unmatched: [],
    ...over,
  };
  const db = {
    async select(table: string, query: string) {
      selects.push({ table, query });
      return data[table] ?? [];
    },
    async insert(table: string, row: Record<string, unknown>) {
      inserts.push({ table, row });
      return { id: "new-row" };
    },
    async update(table: string, query: string, row: Record<string, unknown>) {
      if (opts.failUpdate) throw new SupabaseError("update changed no row (not found, or RLS refused it)", 403);
      updates.push({ table, query, row });
      return [{ id: "updated" }];
    },
    async rpc() {
      throw new Error("finance tools call no RPC");
    },
  } as unknown as UserClient;
  return { db, selects, inserts, updates };
}

// The brief's shape as these tests read it; loose on purpose, it is checked by value below.
type Brief = {
  debt: Record<string, unknown>;
  payoff_order: unknown;
  bills_due_next_14_days: unknown;
  this_month: { household: unknown; outside_household_budget: unknown; note?: string };
  checks: unknown;
};

const run = (tool: string, db: UserClient, args: Record<string, unknown> = {}) =>
  HANDLERS[tool](db, "u1", "f1", args) as Promise<Record<string, unknown>>;

describe("dollarsToCents: integer cents with no float error", () => {
  it("is exact where a float multiply is not", () => {
    // 19.99 * 100 === 1998.9999999999998 in IEEE-754; 4210.37 * 100 === 421036.99999999994.
    expect(dollarsToCents(19.99, "balance")).toBe(1999);
    expect(dollarsToCents(4210.37, "balance")).toBe(421037);
    expect(dollarsToCents(0.1, "balance")).toBe(10);
  });
  it("takes the forms people say", () => {
    expect(dollarsToCents("$1,234.56", "balance")).toBe(123456);
    expect(dollarsToCents("80", "balance")).toBe(8000);
    expect(dollarsToCents("80.5", "balance")).toBe(8050);
    expect(dollarsToCents(0, "balance")).toBe(0);
  });
  it("refuses sub-cent precision, negatives and junk instead of rounding", () => {
    expect(() => dollarsToCents("12.345", "balance")).toThrow(/two decimal/);
    expect(() => dollarsToCents(-5, "balance")).toThrow(/negative/);
    expect(() => dollarsToCents("abc", "balance")).toThrow();
    expect(() => dollarsToCents(1e21, "balance")).toThrow();
    expect(() => dollarsToCents(true, "balance")).toThrow();
  });
});

describe("formatting", () => {
  it("formats integer cents as dollars, null stays null", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents("5")).toBe("$0.05");
    expect(formatCents(-25000, { signed: true })).toBe("-$250.00");
    expect(formatCents(25000, { signed: true })).toBe("+$250.00");
    expect(formatCents(0, { signed: true })).toBe("$0.00");
    expect(formatCents(null)).toBeNull();
    expect(() => formatCents(12.5)).toThrow(/integer cents/);
  });
  it("APR percent and basis points round-trip exactly", () => {
    expect(aprPercentToBps(24.99)).toBe(2499);
    expect(aprPercentToBps("29.9%")).toBe(2990);
    expect(aprPercentToBps(0)).toBe(0);
    expect(() => aprPercentToBps(101)).toThrow(/between 0 and 100/);
    expect(() => aprPercentToBps("24.999")).toThrow();
    expect(formatBps(2499)).toBe("24.99%");
    expect(formatBps(1805)).toBe("18.05%");
    expect(formatBps(null)).toBeNull();
  });
  it("accepts only real calendar dates", () => {
    expect(isCalendarDate("2026-11-30")).toBe(true);
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(isCalendarDate("2026-11-30T00:00:00Z")).toBe(false);
  });
});

describe("matchDebts", () => {
  it("exact name wins, case-insensitively", () => {
    expect(matchDebts("cap one-venture", DEBTS).map((d) => d.id)).toEqual([VENTURE]);
    expect(matchDebts("LENDINGCLUB", DEBTS).map((d) => d.id)).toEqual([LC]);
  });
  it("otherwise every word must start a word of the name", () => {
    expect(matchDebts("venture", DEBTS).map((d) => d.id)).toEqual([VENTURE]);
    expect(matchDebts("cap one", DEBTS)).toHaveLength(2);
    expect(matchDebts("one venture", DEBTS).map((d) => d.id)).toEqual([VENTURE]);
    expect(matchDebts("amex", DEBTS)).toHaveLength(0);
    expect(matchDebts("enture", DEBTS)).toHaveLength(0);
  });
});

describe("log_debt_balance", () => {
  const ARGS = { debt: "venture", balance: 4210.37, as_of: "2026-11-28" };

  it("inserts a manual snapshot in integer cents for the one matching debt", async () => {
    const { db, inserts, updates } = fakeDb();
    const r = await run("log_debt_balance", db, ARGS);
    expect(inserts).toEqual([
      {
        table: "fin_debt_snapshots",
        row: { family_id: "f1", debt_id: VENTURE, as_of: "2026-11-28", balance_cents: 421037, source: "manual" },
      },
    ]);
    expect(updates).toHaveLength(0);
    expect(r).toMatchObject({ recorded: "debt_balance", debt: "Cap One-Venture", balance: "$4,210.37" });
  });

  it("ambiguous: changes nothing and returns the matching candidates", async () => {
    const { db, inserts, updates } = fakeDb();
    const r = await run("log_debt_balance", db, { ...ARGS, debt: "Cap One" });
    expect(r.changed).toBe(false);
    expect((r.candidates as { name: string }[]).map((c) => c.name)).toEqual(["Cap One-Venture", "Cap One-Quicksilver"]);
    expect(inserts).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("no match: changes nothing and returns every debt as a candidate", async () => {
    const { db, inserts } = fakeDb();
    const r = await run("log_debt_balance", db, { ...ARGS, debt: "Amex" });
    expect(r.changed).toBe(false);
    expect(r.candidates).toHaveLength(3);
    expect(inserts).toHaveLength(0);
  });

  it("updates apr_bps on that debt only when apr_percent is given and differs", async () => {
    const { db, updates } = fakeDb();
    const r = await run("log_debt_balance", db, { ...ARGS, apr_percent: 24.99 });
    expect(updates).toEqual([{ table: "fin_debts", query: `id=eq.${VENTURE}&family_id=eq.f1`, row: { apr_bps: 2499 } }]);
    expect(r.apr).toEqual({ from: "29.99%", to: "24.99%" });

    const same = fakeDb();
    const r2 = await run("log_debt_balance", same.db, { ...ARGS, apr_percent: 29.99 });
    expect(same.updates).toHaveLength(0);
    expect(r2.apr).toEqual({ unchanged: "29.99%" });
  });

  it("reports a failed APR update without hiding the saved balance", async () => {
    const { db, inserts } = fakeDb({}, { failUpdate: true });
    const r = await run("log_debt_balance", db, { ...ARGS, apr_percent: 24.99 });
    expect(inserts).toHaveLength(1);
    expect(r.recorded).toBe("debt_balance");
    expect((r.apr as { updated: boolean; error: string }).updated).toBe(false);
    expect((r.apr as { error: string }).error).toMatch(/balance was saved but the APR was not/);
  });

  it("refuses a second manual balance for the same debt and day, before writing", async () => {
    const { db, inserts } = fakeDb({ fin_debt_snapshots: [{ balance_cents: 400000 }] });
    await expect(run("log_debt_balance", db, ARGS)).rejects.toThrow(/already has a manual balance.*\$4,000\.00/);
    expect(inserts).toHaveLength(0);
  });

  it("refuses: missing or defaulted as_of, bad dates, future date, bad money", async () => {
    const { db, inserts } = fakeDb();
    await expect(run("log_debt_balance", db, { debt: "venture", balance: 10 })).rejects.toThrow(/as_of is required/);
    await expect(run("log_debt_balance", db, { ...ARGS, as_of: "2026-02-30" })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(run("log_debt_balance", db, { ...ARGS, as_of: "Nov 28" })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(run("log_debt_balance", db, { ...ARGS, as_of: "2099-01-01" })).rejects.toThrow(/future/);
    await expect(run("log_debt_balance", db, { ...ARGS, balance: "12.345" })).rejects.toThrow(ToolError);
    await expect(run("log_debt_balance", db, { ...ARGS, balance: -1 })).rejects.toThrow(/negative/);
    await expect(run("log_debt_balance", db, { debt: "venture", as_of: "2026-11-28" })).rejects.toThrow(/balance is required/);
    await expect(run("log_debt_balance", db, { ...ARGS, apr_percent: 250 })).rejects.toThrow(/between 0 and 100/);
    expect(inserts).toHaveLength(0);
  });
});

describe("add_bill", () => {
  it("inserts with amount in cents and autopay defaulting to false", async () => {
    const { db, inserts } = fakeDb();
    const r = await run("add_bill", db, { name: "FPL", owner_label: "Fernando", due_day: 12, amount: "142.17", match_text: "FPL DIRECT" });
    expect(inserts).toEqual([
      {
        table: "fin_bills",
        row: {
          family_id: "f1",
          name: "FPL",
          owner_label: "Fernando",
          due_day: 12,
          amount_cents: 14217,
          autopay: false,
          match_text: "FPL DIRECT",
        },
      },
    ]);
    expect(r).toMatchObject({ recorded: "bill", amount: "$142.17", autopay: false });
  });

  it("amount is optional: null means it varies", async () => {
    const { db, inserts } = fakeDb();
    const r = await run("add_bill", db, { name: "ATT", owner_label: "Yenny", due_day: 3, autopay: true });
    expect(inserts[0].row).toMatchObject({ amount_cents: null, autopay: true, match_text: null });
    expect(r.amount).toBe("varies");
  });

  it("an active bill with the same name changes nothing and is returned", async () => {
    const { db, inserts } = fakeDb({ fin_bills: [{ id: "b1", name: "FPL", owner_label: "Fernando", due_day: 12, amount_cents: 14217 }] });
    const r = await run("add_bill", db, { name: "fpl", owner_label: "Fernando", due_day: 12 });
    expect(r.changed).toBe(false);
    expect(r.existing).toMatchObject({ name: "FPL", amount: "$142.17" });
    expect(inserts).toHaveLength(0);
  });

  it("refuses: bad due_day, bad amount, non-boolean autopay, missing fields", async () => {
    const { db, inserts } = fakeDb();
    const base = { name: "Rent", owner_label: "Fernando", due_day: 1 };
    await expect(run("add_bill", db, { ...base, due_day: 0 })).rejects.toThrow(/1 to 31/);
    await expect(run("add_bill", db, { ...base, due_day: 32 })).rejects.toThrow(/1 to 31/);
    await expect(run("add_bill", db, { ...base, due_day: 1.5 })).rejects.toThrow(/1 to 31/);
    await expect(run("add_bill", db, { ...base, amount: 0 })).rejects.toThrow(/more than \$0/);
    await expect(run("add_bill", db, { ...base, amount: "1.999" })).rejects.toThrow(ToolError);
    await expect(run("add_bill", db, { ...base, autopay: "yes" })).rejects.toThrow(/true or false/);
    await expect(run("add_bill", db, { owner_label: "Fernando", due_day: 1 })).rejects.toThrow(/name is required/);
    await expect(run("add_bill", db, { name: "Rent", due_day: 1 })).rejects.toThrow(/owner_label is required/);
    expect(inserts).toHaveLength(0);
  });
});

describe("finance_brief", () => {
  it("reports the database's numbers as dollars, without recomputing them", async () => {
    const { db, inserts, updates, selects } = fakeDb({
      v_fin_debt_summary: [
        {
          // Far future so the "not this month" note never fires; the fake does not filter.
          as_of_month: "2099-12-01",
          total_balance_cents: 3_105_022,
          prev_total_balance_cents: 3_160_000,
          // Deliberately NOT total - prev: the tool must pass the view's figure through.
          change_cents: -12_345,
          interest_cents: 41_210,
          late_fee_cents: 0,
        },
      ],
      v_fin_payoff_order: [
        { name: "Cap One-Venture", apr_bps: 2999, balance_cents: 421037, min_payment_cents: 13500, rank: 1 },
        { name: "Cap One-Quicksilver", apr_bps: null, balance_cents: 90000, min_payment_cents: null, rank: 2 },
      ],
      v_fin_bills_due: [{ name: "FPL", owner_label: "Fernando", due_on: "2026-12-12", amount_cents: null, autopay: true, paid: false }],
      v_fin_monthly_by_group: [
        { group_key: "groceries", label: "Groceries", is_household: true, spent_cents: 61_000, limit_cents: 80_000 },
        { group_key: "dining", label: "Dining & drinks", is_household: true, spent_cents: 30_001, limit_cents: 30_000 },
        { group_key: "other", label: "Other", is_household: true, spent_cents: 1_000, limit_cents: null },
        { group_key: "bankforge", label: "BankForge", is_household: false, spent_cents: 9_900, limit_cents: null },
      ],
      v_fin_account_coverage: [
        { name: "Checking", owner_label: "Yenny", institution_name: "BofA", last_txn_on: "2026-11-01", last_synced_at: null },
      ],
      v_fin_pass_through_unmatched: [{ txn_id: "t1" }, { txn_id: "t2" }],
    });
    const r = (await run("finance_brief", db)) as Brief;

    expect(r.debt).toMatchObject({
      total: "$31,050.22",
      last_month: "$31,600.00",
      change_vs_last_month: "-$123.45",
      direction: "falling",
      interest_in_month: "$412.10",
      late_fees_in_month: "$0.00",
    });
    expect(r.payoff_order).toEqual([
      { rank: 1, name: "Cap One-Venture", apr: "29.99%", balance: "$4,210.37", minimum_payment: "$135.00" },
      { rank: 2, name: "Cap One-Quicksilver", apr: "unknown", balance: "$900.00", minimum_payment: null },
    ]);
    expect(r.bills_due_next_14_days).toEqual([
      { name: "FPL", owner: "Fernando", due_on: "2026-12-12", amount: "varies", autopay: true, paid: false },
    ]);
    expect(r.this_month.household).toEqual([
      { group: "Groceries", spent: "$610.00", limit: "$800.00", over_limit: false },
      { group: "Dining & drinks", spent: "$300.01", limit: "$300.00", over_limit: true },
      { group: "Other", spent: "$10.00", limit: "no limit set", over_limit: null },
    ]);
    expect(r.this_month.outside_household_budget).toEqual([
      { group: "BankForge", spent: "$99.00", limit: "no limit set", over_limit: null },
    ]);
    expect(r.checks).toEqual({
      stale_accounts: [
        { name: "Checking", owner: "Yenny", institution: "BofA", last_transaction_on: "2026-11-01", last_synced_at: null },
      ],
      unmatched_pass_through_count: 2,
    });

    // Read-only, and every finance read is scoped to the caller's family.
    expect(inserts).toHaveLength(0);
    expect(updates).toHaveLength(0);
    for (const s of selects.filter((x) => x.table.startsWith("v_fin_"))) expect(s.query).toContain("family_id=eq.f1");
    expect(selects.find((s) => s.table === "v_fin_payoff_order")?.query).toContain("order=rank.asc&limit=3");
    expect(selects.find((s) => s.table === "v_fin_account_coverage")?.query).toContain("is_stale=is.true");
    expect(selects.find((s) => s.table === "v_fin_monthly_by_group")?.query).toMatch(/month=eq\.\d{4}-\d{2}-01/);
  });

  it("empty and not-yet-logged states are sentences, not blanks", async () => {
    const { db } = fakeDb();
    const r = (await run("finance_brief", db)) as Brief;
    expect(r.debt.note).toMatch(/No debt balances logged yet/);
    expect(r.payoff_order).toBe("No active debts recorded.");
    expect(r.bills_due_next_14_days).toBe("No bills due in the next 14 days.");
    expect(r.this_month.note).toMatch(/No spending recorded/);
    expect(r.checks).toEqual({ stale_accounts: [], unmatched_pass_through_count: 0 });

    const old = fakeDb({
      v_fin_debt_summary: [
        { as_of_month: "2000-01-01", total_balance_cents: 100, prev_total_balance_cents: null, change_cents: null, interest_cents: null, late_fee_cents: null },
      ],
    });
    const r2 = (await run("finance_brief", old.db)) as Brief;
    expect(r2.debt.direction).toBe("no previous month to compare");
    expect(r2.debt.note).toMatch(/No balances logged for this month yet; these are as of 2000-01/);
  });
});

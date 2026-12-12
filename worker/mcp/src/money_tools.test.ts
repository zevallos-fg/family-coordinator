import { describe, expect, it } from "vitest";
import { HANDLERS } from "./tools";
import type { UserClient } from "./supabase";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const GROUPS = [
  { key: "shopping", label: "Shopping & Home", sort: 70, is_excluded: false, is_household: true, monthly_limit_cents: 91300 },
  { key: "kids", label: "Kids & Education", sort: 40, is_excluded: false, is_household: true, monthly_limit_cents: 249500 },
  { key: "ignored", label: "Ignored", sort: 170, is_excluded: true, is_household: true, monthly_limit_cents: null },
];

function fakeDb(data: Record<string, unknown[]> = {}) {
  const calls = { selects: [] as string[], rpcs: [] as Array<{ fn: string; args: unknown }>, inserts: [] as Array<{ table: string; row: unknown }>, updates: [] as unknown[] };
  const all: Record<string, unknown[]> = { families: [{ timezone: "America/New_York" }], fin_groups: GROUPS, ...data };
  const db = {
    async select(table: string, query: string) {
      calls.selects.push(`${table}?${query}`);
      return all[table] ?? [];
    },
    async insert(table: string, row: unknown) {
      calls.inserts.push({ table, row });
      return { id: "new" };
    },
    async update(table: string, query: string, patch: unknown) {
      calls.updates.push({ table, query, patch });
      return [];
    },
    async rpc(fn: string, args: unknown) {
      calls.rpcs.push({ fn, args });
      return 3;
    },
  };
  return { db: db as unknown as UserClient, calls };
}
const run = (tool: string, db: UserClient, args: Record<string, unknown> = {}) =>
  HANDLERS[tool](db, "u1", "f1", args) as Promise<Record<string, unknown>>;

describe("file_transactions", () => {
  it("files by category name or key, as a manual choice, and reports failures", async () => {
    const { db, calls } = fakeDb();
    const r = await run("file_transactions", db, {
      items: [
        { id: T1, category: "kids & education" },
        { id: T2, category: "shopping" },
        { id: "not-an-id", category: "kids" },
        { id: T1, category: "Vacations" },
      ],
    });
    expect(r.filed).toBe(2);
    expect(calls.rpcs).toEqual([
      { fn: "fn_fin_set_group", args: { p_txn_id: T1, p_group_key: "kids" } },
      { fn: "fn_fin_set_group", args: { p_txn_id: T2, p_group_key: "shopping" } },
    ]);
    const failed = r.failed as Array<{ reason: string }>;
    expect(failed).toHaveLength(2);
    expect(failed[1].reason).toMatch(/isn't a category.*Shopping & Home/);
  });
});

describe("find_transactions", () => {
  it("filters by words, unfiled and amount, newest first, scoped to the family", async () => {
    const { db, calls } = fakeDb({
      fin_transactions: [{ id: T1, posted_on: "2026-12-07", amount_cents: 13904, description: "AMAZON  MKTPL*SK25", counterparty: null, status: "posted", group_key: null, account_id: "a1" }],
      fin_accounts: [{ id: "a1", name: "PLATINUM CARD ...0855 (0855)", last_four: "0855" }],
    });
    const r = await run("find_transactions", db, { text: "amazon mktpl", needs_category: true, min_amount: 10 });
    const q = calls.selects.find((s) => s.startsWith("fin_transactions?"))!;
    expect(q).toContain("family_id=eq.f1");
    expect(q).toContain("description=ilike.*amazon*");
    expect(q).toContain("group_key=is.null");
    expect(q).toContain("amount_cents=gte.1000");
    const t = (r.transactions as Array<Record<string, unknown>>)[0];
    expect(t).toMatchObject({ id: T1, description: "AMAZON MKTPL*SK25", amount: "$139.04", category: "needs a category" });
  });
});

describe("find_transactions: one call for several spellings", () => {
  it("'amazon,amzn' matches either word in a single query (no second search)", async () => {
    const { db, calls } = fakeDb({ fin_transactions: [], fin_accounts: [] });
    await run("find_transactions", db, { text: "amazon,amzn" });
    const q = decodeURIComponent(calls.selects.find((s) => s.startsWith("fin_transactions?"))!);
    expect(q).toContain("or=(description.ilike.*amazon*,description.ilike.*amzn*)");
    expect(q).not.toContain("description=ilike.");
  });
  it("an alternative with two words needs both, inside its branch", async () => {
    const { db, calls } = fakeDb({ fin_transactions: [], fin_accounts: [] });
    await run("find_transactions", db, { text: "zelle renato, venmo" });
    const q = decodeURIComponent(calls.selects.find((s) => s.startsWith("fin_transactions?"))!);
    expect(q).toContain("or=(and(description.ilike.*zelle*,description.ilike.*renato*),description.ilike.*venmo*)");
  });
});

describe("add_money_rule and add_budget_category", () => {
  it("adds a rule and re-runs the rules", async () => {
    const { db, calls } = fakeDb({ fin_rules: [] });
    const r = await run("add_money_rule", db, { match_text: "COTERIE", category: "Kids & Education" });
    expect(calls.inserts[0]).toMatchObject({ table: "fin_rules", row: { match_text: "COTERIE", group_key: "kids", amount_cents: null } });
    expect(calls.rpcs.at(-1)).toMatchObject({ fn: "fn_fin_apply_rules" });
    expect(r.transactions_refiled).toBe(3);
  });
  it("creates a new category once, and sets a limit on an existing one", async () => {
    const { db, calls } = fakeDb();
    const made = await run("add_budget_category", db, { name: "Christmas 2026", monthly_limit: 500 });
    expect(made).toMatchObject({ created: true, key: "christmas_2026", monthly_limit: "$500.00" }); // gitleaks:allow (a category key, not a credential)
    const upd = await run("add_budget_category", db, { name: "shopping & home", monthly_limit: 1200 });
    expect(upd).toMatchObject({ updated: true, key: "shopping" });
    expect(calls.updates).toHaveLength(1);
  });
});

describe("baby_log", () => {
  it("reads the child's raw entries for the window, oldest first", async () => {
    const { db, calls } = fakeDb({
      kids: [{ id: "e", name: "Evaluna", birth_date: "2026-09-30" }],
      baby_events: [{ event_type: "sleep", started_at: "2026-12-09T03:00:00Z", ended_at: "2026-12-09T06:00:00Z", payload: { where: "crib" } }],
    });
    const r = await run("baby_log", db, { kid: "Evaluna", days: 3, kinds: ["sleep", "feed"] });
    const q = calls.selects.find((s) => s.startsWith("baby_events?"))!;
    expect(q).toContain("kid_id=eq.e");
    expect(q).toContain("event_type=in.(sleep,feed)");
    expect(q).toContain("order=started_at.asc");
    expect((r.entries as Array<Record<string, unknown>>)[0]).toMatchObject({ kind: "sleep", minutes: 180, details: { where: "crib" } });
  });
});

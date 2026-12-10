import { describe, expect, it } from "vitest";
import { HANDLERS } from "./tools";
import type { UserClient } from "./supabase";

function fakeDb(data: Record<string, unknown[]> = {}) {
  const calls = { selects: [] as string[], inserts: [] as Array<{ table: string; row: Record<string, unknown> }>, updates: [] as Array<{ table: string; query: string; patch: Record<string, unknown> }> };
  const all: Record<string, unknown[]> = {
    families: [{ timezone: "America/New_York" }],
    fin_groups: [{ key: "kids", label: "Kids & Education" }],
    ...data,
  };
  const db = {
    async select(table: string, query: string) {
      calls.selects.push(`${table}?${query}`);
      return all[table] ?? [];
    },
    async insert(table: string, row: Record<string, unknown>) {
      calls.inserts.push({ table, row });
      return { id: "new" };
    },
    async update(table: string, query: string, patch: Record<string, unknown>) {
      calls.updates.push({ table, query, patch });
      return [{ item: "Swaddle" }];
    },
    async rpc() {
      return 0;
    },
  };
  return { db: db as unknown as UserClient, calls };
}
const run = (tool: string, db: UserClient, args: Record<string, unknown> = {}) =>
  HANDLERS[tool](db, "u1", "f1", args) as Promise<Record<string, unknown>>;

describe("save_purchases", () => {
  it("creates new items with their return window and category", async () => {
    const { db, calls } = fakeDb({ fin_purchases: [] });
    const r = await run("save_purchases", db, {
      items: [{ order_number: "111-222", item: "Swaddle 3-pack", amount: 28.76, ordered_on: "2026-12-03", return_by: "2027-01-31", category: "Kids & Education" }],
    });
    expect(r).toMatchObject({ created: 1, updated: 0, failed: [] });
    expect(calls.inserts[0]).toMatchObject({
      table: "fin_purchases",
      row: { family_id: "f1", merchant: "Amazon", order_number: "111-222", item: "Swaddle 3-pack", amount_cents: 2876, return_by: "2027-01-31", group_key: "kids" },
    });
  });
  it("updates the same item from the same order instead of duplicating", async () => {
    const { db, calls } = fakeDb({ fin_purchases: [{ id: "p1" }] });
    const r = await run("save_purchases", db, { items: [{ order_number: "111-222", item: "Swaddle 3-pack", delivered_on: "2026-12-06" }] });
    expect(r).toMatchObject({ created: 0, updated: 1 });
    expect(calls.updates[0]).toMatchObject({ table: "fin_purchases", query: "id=eq.p1", patch: { delivered_on: "2026-12-06" } });
  });
  it("reports a bad date instead of saving it", async () => {
    const { db } = fakeDb({ fin_purchases: [] });
    const r = await run("save_purchases", db, { items: [{ item: "Lamp", return_by: "Jan 31" }] });
    expect((r.failed as unknown[]).length).toBe(1);
  });
});

describe("returns_due", () => {
  it("lists open windows soonest first with days left and money at stake", async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const plus = (n: number) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
    const { db } = fakeDb({
      fin_purchases: [
        { id: "a", merchant: "Amazon", order_number: "1", item: "Lamp", amount_cents: 4066, return_by: plus(3), return_by_estimated: true, status: "open" },
        { id: "b", merchant: "Amazon", order_number: "2", item: "Rug", amount_cents: 13904, return_by: plus(20), return_by_estimated: false, status: "open" },
        { id: "c", merchant: "Amazon", order_number: "3", item: "Old", amount_cents: 500, return_by: plus(-2), return_by_estimated: false, status: "open" },
      ],
    });
    const r = await run("returns_due", db);
    expect((r.open_windows as Array<{ item: string; days_left: number }>).map((x) => [x.item, x.days_left])).toEqual([["Lamp", 3], ["Rug", 20]]);
    expect(r.at_stake).toBe("$179.70");
    expect(r.closing_within_7_days).toBe(1);
    expect((r.closed_in_last_7_days as unknown[]).length).toBe(1);
  });
});

describe("wiki", () => {
  it("writes a new version with its [[links]] and skips an unchanged rewrite", async () => {
    const { db, calls } = fakeDb({ memory_pages: [{ version: 2, body: "old" }] });
    const r = await run("wiki_write", db, {
      slug: "goal-q1-2027-debt",
      title: "Q1 2027 debt goal",
      kind: "goal",
      body: "Pay [[card-chase-4790]] under its limit. See [[habit-amazon-48h]].",
    });
    expect(r).toMatchObject({ version: 3, created: false, links: ["card-chase-4790", "habit-amazon-48h"] });
    expect(calls.inserts[0].row).toMatchObject({ family_id: "f1", slug: "goal-q1-2027-debt", version: 3, kind: "goal" });

    const same = fakeDb({ memory_pages: [{ version: 3, body: "same" }] });
    const r2 = await run("wiki_write", same.db, { slug: "x", title: "X", kind: "topic", body: "same" });
    expect(r2).toMatchObject({ unchanged: true });
    expect(same.calls.inserts).toHaveLength(0);
  });
  it("refuses a bad slug", async () => {
    const { db } = fakeDb();
    await expect(run("wiki_write", db, { slug: "Bad Slug", title: "t", kind: "goal", body: "b" })).rejects.toThrow(/slug/);
  });
  it("indexes pages with links both ways and names missing pages", async () => {
    const { db } = fakeDb({
      v_memory_pages_current: [{ slug: "goal-a", title: "A", kind: "goal", status: "active", version: 1, created_at: "2026-12-10T06:00:00Z", links: ["habit-b", "nope"] }],
      v_memory_page_links: [{ from_slug: "goal-a", to_slug: "habit-b" }, { from_slug: "goal-a", to_slug: "nope" }],
    });
    const r = await run("wiki_index", db);
    expect(r.missing_pages).toEqual(["habit-b", "nope"]);
  });
});

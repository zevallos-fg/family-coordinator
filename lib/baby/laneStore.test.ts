import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BabyEvent } from "./events";

// A fake database: what the next read returns, and whether reads fail.
const db: { events: BabyEvent[]; fail: boolean; reads: number } = { events: [], fail: false, reads: 0 };

vi.mock("@/lib/supabase/client", () => {
  const query = (table: string) => {
    const result = () => {
      if (table === "baby_events") db.reads += 1;
      if (db.fail) return { data: null, error: { message: "offline" } };
      if (table === "kids") return { data: [{ id: "k1", name: "Eva", birth_date: "2026-09-30" }], error: null };
      return { data: db.events, error: null };
    };
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "in", "is", "order", "limit"]) chain[m] = () => chain;
    chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return chain;
  };
  return { createClient: () => ({ from: query }) };
});

const store = await import("./laneStore");

function row(id: string, over: Partial<BabyEvent> = {}): BabyEvent {
  return {
    id,
    client_ref: null,
    family_id: "f1",
    kid_id: "k1",
    event_type: "sleep",
    started_at: "2026-12-08T10:00:00.000Z",
    ended_at: null,
    payload: {},
    note: null,
    source: "app",
    written_by: "app",
    logged_by_user_id: null,
    created_at: "2026-12-08T10:00:00.000Z",
    ...over,
  };
}

beforeEach(() => {
  store.__resetForTests();
  db.events = [];
  db.fail = false;
  db.reads = 0;
});

describe("laneStore", () => {
  it("shows an added row before the write answers, and takes it back if the write fails", async () => {
    await store.refresh("f1");
    const settle = store.applyLocal("f1", { kind: "add", event: row("local-1", { event_type: "diaper" }) });
    expect(store.getSnapshot("f1").events.map((e) => e.id)).toEqual(["local-1"]);
    settle(false);
    expect(store.getSnapshot("f1").events).toEqual([]);
  });

  it("keeps a successful row on screen until a read that started after the write replaces it", async () => {
    await store.refresh("f1");
    const settle = store.applyLocal("f1", { kind: "add", event: row("local-1") });
    db.events = [row("srv-1")];
    settle(true); // triggers a re-read
    await store.refresh("f1");
    const ids = store.getSnapshot("f1").events.map((e) => e.id);
    expect(ids).toContain("srv-1");
    expect(ids).not.toContain("local-1");
  });

  it("stops a running timer on screen at once (patch), and restores it on failure", async () => {
    db.events = [row("srv-1")];
    await store.refresh("f1");
    expect(store.openRowFor("f1", "sleep", "k1")?.id).toBe("srv-1");
    const settle = store.applyLocal("f1", { kind: "patch", target: "srv-1", fields: { ended_at: "2026-12-08T11:00:00.000Z" } });
    expect(store.openRowFor("f1", "sleep", "k1")).toBeNull();
    settle(false);
    expect(store.openRowFor("f1", "sleep", "k1")?.id).toBe("srv-1");
  });

  it("matches fn_baby_toggle: no child given finds any child's running row; another child's doesn't match", async () => {
    db.events = [row("srv-1", { kid_id: "k2" })];
    await store.refresh("f1");
    expect(store.openRowFor("f1", "sleep", null)?.id).toBe("srv-1");
    expect(store.openRowFor("f1", "sleep", "k1")).toBeNull();
  });

  it("a failed read keeps the last good rows and says it failed", async () => {
    db.events = [row("srv-1")];
    await store.refresh("f1");
    db.fail = true;
    await store.refresh("f1");
    const snap = store.getSnapshot("f1");
    expect(snap.failed).toBe(true);
    expect(snap.events.map((e) => e.id)).toEqual(["srv-1"]);
  });

  it("a first visit with no saved copy and no signal leaves the loading state", async () => {
    db.fail = true;
    expect(store.getSnapshot("f1").loaded).toBe(false);
    await store.refresh("f1");
    expect(store.getSnapshot("f1").loaded).toBe(true);
    expect(store.getSnapshot("f1").failed).toBe(true);
  });

  it("shares one read between screens asking at the same time", async () => {
    await Promise.all([store.refresh("f1"), store.refresh("f1"), store.refresh("f1")]);
    expect(db.reads).toBe(2); // two baby_events queries in one read
  });
});

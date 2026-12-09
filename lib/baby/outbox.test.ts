import { beforeEach, describe, expect, it, vi } from "vitest";

// A phone, minimally: storage that survives a "restart", and no-op listeners.
const storage = new Map<string, string>();
const events: string[] = [];
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    addEventListener: () => {},
    dispatchEvent: (e: { type: string }) => {
      events.push(e.type);
      return true;
    },
  },
  document: { addEventListener: () => {}, visibilityState: "visible" },
  CustomEvent: class {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  },
});

// A fake database. `net` decides how the next calls end: reached it, refused, or never got there.
const db = {
  net: "up" as "up" | "down" | "refuse",
  calls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rows: new Map<string, string>(), // client_ref -> id
  nextId: 1,
};

vi.mock("@/lib/supabase/client", () => {
  const answer = (data: unknown) => {
    if (db.net === "down") return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
    if (db.net === "refuse") return { data: null, error: { message: "refused", code: "42501" }, status: 400 };
    return { data, error: null, status: 200 };
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    db.calls.push({ fn, args });
    if (db.net !== "up") return answer(null);
    if (fn === "fn_baby_log" || fn === "fn_baby_toggle") {
      const ref = args.p_client_ref as string;
      let id = db.rows.get(ref);
      if (!id) {
        id = `srv-${db.nextId++}`;
        db.rows.set(ref, id);
      }
      return fn === "fn_baby_log" ? answer(id) : answer([{ id, state: "started" }]);
    }
    return answer(null);
  };
  const from = () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "in", "is", "order", "limit"]) chain[m] = () => chain;
    chain.maybeSingle = async () => answer(null);
    chain.then = (res: (v: unknown) => unknown) => Promise.resolve(answer([])).then(res);
    return chain;
  };
  return { createClient: () => ({ rpc, from }) };
});

const lane = await import("./laneStore");
const outbox = await import("./outbox");
const write = await import("./write");

const F = "fam";
const shown = () => lane.getSnapshot(F).events;

beforeEach(async () => {
  lane.__resetForTests();
  outbox.__resetOutboxForTests();
  storage.clear();
  events.length = 0;
  db.net = "up";
  db.calls = [];
  db.rows.clear();
  db.nextId = 1;
  await lane.refresh(F);
});

describe("baby saves without signal", () => {
  it("keeps a diaper made with no signal on screen and on the phone, then sends it with the tap's time", async () => {
    db.net = "down";
    const tapAt = "2026-12-08T22:10:00.000Z";
    const r = await write.logPoint({ familyId: F, type: "diaper", kidId: "k1", at: tapAt });
    expect(r).toMatchObject({ ok: true, queued: true });
    expect(shown().map((e) => e.event_type)).toEqual(["diaper"]);
    expect(outbox.pendingCount()).toBe(1);

    db.net = "up";
    db.calls = [];
    await outbox.flush();
    expect(outbox.pendingCount()).toBe(0);
    const sent = db.calls.find((c) => c.fn === "fn_baby_log")!;
    expect(sent.args.p_at).toBe(tapAt);
    // The retry uses the same name the first attempt carried, so the database can't make a second row.
    const firstRef = shown()[0]?.client_ref;
    expect(sent.args.p_client_ref).toBeTruthy();
    expect(firstRef === undefined || firstRef === sent.args.p_client_ref).toBe(true);
  });

  it("a save the database refuses is taken back and not kept", async () => {
    db.net = "refuse";
    const r = await write.logPoint({ familyId: F, type: "diaper", kidId: "k1" });
    expect(r.ok).toBe(false);
    expect(shown()).toEqual([]);
    expect(outbox.pendingCount()).toBe(0);
  });

  it("a timer started and stopped with no signal sends the start, then the stop on that same row", async () => {
    db.net = "down";
    const start = await write.toggleTimer({ familyId: F, type: "sleep", kidId: "k1", at: "2026-12-08T22:00:00.000Z" });
    expect(start).toMatchObject({ ok: true, queued: true, state: "started" });
    expect(lane.openRowFor(F, "sleep", "k1")).not.toBeNull();

    const stop = await write.toggleTimer({ familyId: F, type: "sleep", kidId: "k1", at: "2026-12-08T22:40:00.000Z" });
    expect(stop).toMatchObject({ ok: true, queued: true });
    expect(lane.openRowFor(F, "sleep", "k1")).toBeNull(); // stopped on screen at once
    expect(outbox.pendingCount()).toBe(2);

    db.net = "up";
    db.calls = [];
    await outbox.flush();
    expect(db.calls.map((c) => c.fn)).toEqual(["fn_baby_log", "fn_baby_update"]);
    expect(db.calls[1].args).toMatchObject({ p_id: "srv-1", p_ended_at: "2026-12-08T22:40:00.000Z" });
    expect(outbox.pendingCount()).toBe(0);
  });

  it("what is waiting survives the app being closed and reopened, and shows again", async () => {
    db.net = "down";
    await write.logPoint({ familyId: F, type: "diaper", kidId: "k1" });
    // "Restart": memory gone, storage kept.
    lane.__resetForTests();
    outbox.__resetOutboxForTests();
    await lane.refresh(F); // still no signal: the read fails
    outbox.startOutbox();
    expect(outbox.pendingCount()).toBe(1);
    expect(shown().map((e) => e.event_type)).toEqual(["diaper"]);
  });

  it("stops at the first save the network can't carry, and keeps the order", async () => {
    db.net = "down";
    await write.logPoint({ familyId: F, type: "diaper", kidId: "k1", at: "2026-12-08T21:00:00.000Z" });
    await write.logPoint({ familyId: F, type: "diaper", kidId: "k1", at: "2026-12-08T21:30:00.000Z" });
    db.calls = [];
    await outbox.flush(); // still down
    expect(db.calls.length).toBe(1);
    expect(outbox.pendingCount()).toBe(2);
  });

  it("online saves go straight through and carry a name for retries", async () => {
    const r = await write.logPoint({ familyId: F, type: "diaper", kidId: "k1" });
    expect(r).toMatchObject({ ok: true, id: "srv-1" });
    expect(db.calls[0].args.p_client_ref).toBeTruthy();
    expect(outbox.pendingCount()).toBe(0);
  });
});

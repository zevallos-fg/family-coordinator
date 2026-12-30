import { describe, expect, it } from "vitest";
import { HANDLERS, ToolError } from "./tools";
import type { UserClient } from "./supabase";

const KIDS = [{ id: "e", name: "Evaluna", birth_date: "2026-09-30" }];
function db(sleep: Record<string, unknown> | null) {
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    async select(table: string) {
      return table === "kids" ? KIDS : table === "families" ? [{ timezone: "America/New_York" }] : sleep ? [sleep] : [];
    },
    async rpc(_fn: string, args: Record<string, unknown>) {
      calls.push(args);
      return null;
    },
  } as unknown as UserClient;
  return { client, calls };
}
const NIGHT = { id: "s", event_type: "sleep", started_at: "2026-12-30T02:21:46Z", ended_at: "2026-12-30T11:00:00Z", payload: { tried: [], worked: "own", settle_id: "x" } };
const AT = "2026-12-29T22:30:00-05:00";

describe("log_night_help", () => {
  it("adds help inside the sleep, keeping everything else, with the end left unknown", async () => {
    const { client, calls } = db(NIGHT);
    await HANDLERS.log_night_help(client, "u", "fam", { kid: "Evaluna", at: AT, did: "rock" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toHaveProperty("p_ended_at");
    expect(calls[0]).toMatchObject({ p_id: "s", p_payload: { settle_id: "x", help: [{ end: null, did: "rock" }] } });
  });
  it("corrects the entry at the same minute, and removes it", async () => {
    const sleep = { ...NIGHT, payload: { help: [{ at: "2026-12-30T03:30:20.000Z", end: null, did: "rock" }] } };
    const a = db(sleep);
    await HANDLERS.log_night_help(a.client, "u", "fam", { kid: "Evaluna", at: AT, back_asleep_at: "2026-12-29T22:45:00-05:00" });
    expect((a.calls[0].p_payload as { help: unknown[] }).help).toEqual([{ at: "2026-12-30T03:30:20.000Z", end: expect.any(String), did: "rock" }]);
    const b = db(sleep);
    await HANDLERS.log_night_help(b.client, "u", "fam", { kid: "Evaluna", at: AT, remove: true });
    expect((b.calls[0].p_payload as { help: unknown[] }).help).toEqual([]);
  });
  it("refuses a time no sleep covers, writing nothing", async () => {
    for (const s of [null, { ...NIGHT, ended_at: "2026-12-30T03:00:00Z" }]) {
      const { client, calls } = db(s);
      await expect(HANDLERS.log_night_help(client, "u", "fam", { kid: "Evaluna", at: AT })).rejects.toBeInstanceOf(ToolError);
      expect(calls).toHaveLength(0);
    }
  });
  it("baby_log doesn't repeat an 'own' nobody said", async () => {
    const { client } = db(NIGHT);
    const out = (await HANDLERS.baby_log(client, "u", "fam", { kid: "Evaluna", kinds: ["sleep"] })) as { entries: Array<{ details: object }> };
    expect(out.entries[0].details).toEqual({ tried: [], settle_id: "x" });
  });
});

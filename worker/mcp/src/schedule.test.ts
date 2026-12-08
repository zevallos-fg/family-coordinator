import { describe, expect, it, vi } from "vitest";
import { HANDLERS, ToolError, familyScheduleView, scheduleBlocksInput } from "./tools";
import type { UserClient } from "./supabase";

const USERS = [
  { id: "f", full_name: "Fernando Zevallos" },
  { id: "y", full_name: "Yenny Marino" },
];
const FROM = "2026-12-08T00:00:00-05:00";
const TO = "2026-12-09T00:00:00-05:00";

function fakeDb(selects: Record<string, unknown[]> = {}) {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = {
    async select(table: string) {
      return selects[table] ?? (table === "users" ? USERS : []);
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      return (args.p_blocks as unknown[]).length;
    },
  } as unknown as UserClient;
  return { db, rpcs };
}

describe("add_schedule_blocks", () => {
  it("drops titles from a work photo before they reach the database", async () => {
    const { db, rpcs } = fakeDb();
    const out = await HANDLERS.add_schedule_blocks(db, "u", "fam", {
      person: "Fernando",
      source: "work_photo",
      from: FROM,
      to: TO,
      blocks: [{ starts_at: "2026-12-08T10:00:00-05:00", ends_at: "2026-12-08T11:00:00-05:00", label: "Board prep", calendar: "Work" }],
    });
    expect(rpcs[0].fn).toBe("fn_replace_schedule_blocks");
    expect(rpcs[0].args).toMatchObject({ p_person: "f", p_source: "work_photo", p_written_by: "claude_chat" });
    expect(rpcs[0].args.p_blocks).toEqual([
      { starts_at: "2026-12-08T15:00:00.000Z", ends_at: "2026-12-08T16:00:00.000Z", all_day: false, kind: "busy", label: null, calendar: null, external_id: null },
    ]);
    expect(out).toMatchObject({ saved: 1, person: "Fernando Zevallos" });
  });
  it("keeps Google titles and keys a shared event per person", () => {
    const b = { starts_at: "2026-12-08T14:30:00-05:00", ends_at: "2026-12-08T14:45:00-05:00", label: "Parent-teacher conference", calendar: "Family", external_id: "abc" };
    const [f] = scheduleBlocksInput([b], "google", FROM, TO, "f");
    const [y] = scheduleBlocksInput([b], "google", FROM, TO, "y");
    expect(f).toMatchObject({ kind: "event", label: "Parent-teacher conference", calendar: "Family", external_id: "f:abc" });
    expect(y.external_id).toBe("y:abc");
    const twice = scheduleBlocksInput([b, { ...b, starts_at: "2026-12-08T16:00:00-05:00", ends_at: "2026-12-08T17:00:00-05:00" }], "google", FROM, TO, "f");
    expect(new Set(twice.map((x) => x.external_id)).size).toBe(2);
  });
  it("refuses blocks outside the range, backwards blocks, meeting kinds on a work photo, and long ranges", () => {
    const ok = { starts_at: "2026-12-08T10:00:00-05:00", ends_at: "2026-12-08T11:00:00-05:00" };
    expect(() => scheduleBlocksInput([{ ...ok, starts_at: "2026-12-09T10:00:00-05:00", ends_at: "2026-12-09T11:00:00-05:00" }], "google", FROM, TO, "f")).toThrow(ToolError);
    expect(() => scheduleBlocksInput([{ starts_at: ok.ends_at, ends_at: ok.starts_at }], "google", FROM, TO, "f")).toThrow(ToolError);
    expect(() => scheduleBlocksInput([{ ...ok, kind: "event" }], "work_photo", FROM, TO, "f")).toThrow(ToolError);
    expect(() => scheduleBlocksInput([], "google", FROM, "2027-03-01T00:00:00-05:00", "f")).toThrow(ToolError);
    expect(scheduleBlocksInput([], "google", FROM, TO, "f")).toEqual([]);
  });
});

describe("family_schedule", () => {
  const members = USERS.map((u) => ({ user_id: u.id, users: { full_name: u.full_name } }));
  const conference = { id: "ev1", title: "Parent-teacher conference", kind: "school", starts_at: "2026-12-08T19:30:00Z", ends_at: "2026-12-08T19:45:00Z", kid_id: "leo", location: null, status: "planned" };
  const imports = [
    { person_user_id: "f", source: "work_photo", range_from: "2026-12-08T05:00:00Z", range_to: "2026-12-09T05:00:00Z", imported_at: "2026-12-08T13:00:00Z" },
    { person_user_id: "y", source: "work_photo", range_from: "2026-12-08T05:00:00Z", range_to: "2026-12-09T05:00:00Z", imported_at: "2026-12-08T13:00:00Z" },
  ];
  const view = (blocks: unknown[]) =>
    familyScheduleView({
      tz: "America/New_York",
      fromMs: Date.parse(FROM),
      toMs: Date.parse(TO),
      members,
      kids: [{ id: "leo", name: "Leo" }],
      events: [conference],
      blocks: blocks as never,
      imports,
    });
  it("marks held, clash and not-yet-on-the-work-calendar per parent", () => {
    const out = view([
      { id: "b1", person_user_id: "f", source: "work_photo", kind: "family_hold", starts_at: "2026-12-08T19:00:00Z", ends_at: "2026-12-08T20:00:00Z", all_day: false, label: null, calendar: null },
      { id: "b2", person_user_id: "y", source: "work_photo", kind: "busy", starts_at: "2026-12-08T19:00:00Z", ends_at: "2026-12-08T19:40:00Z", all_day: false, label: null, calendar: null },
    ]);
    expect(out.days[0].family_events[0]).toMatchObject({ title: "Leo: Parent-teacher conference", work: { Fernando: "held", Yenny: "clash" } });
    expect(out.add_to_work_calendar).toEqual([]);
    expect(out.days[0].work_busy.Fernando[0]).toMatch(/held for family/);
  });
  it("lists events to add when the day was read and nothing holds them", () => {
    const out = view([]);
    expect(out.add_to_work_calendar.map((x) => x.person)).toEqual(["Fernando", "Yenny"]);
    expect(out.add_to_work_calendar[0].ics).toContain("/api/calendar/event/ev1");
  });
  it("reads the family's zone and range from the handler", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T15:00:00Z"));
    const { db } = fakeDb({ families: [{ timezone: "America/New_York" }], family_members: members, kids: [{ id: "leo", name: "Leo" }], family_events: [conference], schedule_imports: imports });
    const out = (await HANDLERS.family_schedule(db, "u", "fam", { days: 1 })) as ReturnType<typeof familyScheduleView>;
    vi.useRealTimers();
    expect(out.days.map((d) => d.date)).toEqual(["2026-12-08"]);
    await expect(HANDLERS.family_schedule(db, "u", "fam", { days: 40 })).rejects.toBeInstanceOf(ToolError);
  });
});

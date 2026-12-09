import { describe, expect, it } from "vitest";
import { ScheduleError, addDate, blocksFromRead, dayItems, eventIcs, workStatus, zonedDate, zonedInstant, type Block, type Import } from "./schedule";

const TZ = "America/New_York";
const FER = "fer";
const conf = { id: "ev1", title: "Parent-teacher conference", kind: "school", starts_at: "2026-12-08T19:30:00Z", ends_at: "2026-12-08T19:45:00Z", kid_id: "leo", location: null };
const block = (s: string, e: string, kind = "busy", person = FER): Block => ({ id: s, person_user_id: person, source: "work_photo", kind, starts_at: s, ends_at: e, all_day: false, label: null, calendar: null });
const read: Import = { person_user_id: FER, source: "work_photo", range_from: "2026-12-08T05:00:00Z", range_to: "2026-12-09T05:00:00Z" };

describe("is it on the work calendar?", () => {
  it("held when a family hold overlaps, clash when only meetings do", () => {
    expect(workStatus(conf, FER, [block("2026-12-08T19:00:00Z", "2026-12-08T20:00:00Z", "family_hold")], [read])).toBe("held");
    expect(workStatus(conf, FER, [block("2026-12-08T19:00:00Z", "2026-12-08T20:00:00Z")], [read])).toBe("clash");
  });
  it("open only for a day that was actually read; unknown otherwise", () => {
    expect(workStatus(conf, FER, [block("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z")], [read])).toBe("open");
    expect(workStatus(conf, FER, [], [])).toBe("unknown");
    expect(workStatus(conf, "yen", [block("2026-12-08T19:00:00Z", "2026-12-08T20:00:00Z")], [read])).toBe("unknown");
  });
});

describe("reading a photo", () => {
  it("turns local times into instants in the family's zone, across DST", () => {
    const at = (d: string, hm: string) => zonedInstant(d, hm, TZ);
    expect(blocksFromRead([{ date: "2026-12-08", start: "14:00", end: "15:00", kind: "family_hold" }], at)).toEqual([
      { starts_at: "2026-12-08T19:00:00.000Z", ends_at: "2026-12-08T20:00:00.000Z", kind: "family_hold", all_day: false },
    ]);
    expect(new Date(zonedInstant("2026-07-08", "14:00", TZ)).toISOString()).toBe("2026-07-08T18:00:00.000Z");
    expect(blocksFromRead([{ date: "2026-12-09", start: "", end: "", kind: "busy", all_day: true }], at)[0]).toMatchObject({ all_day: true, starts_at: "2026-12-09T05:00:00.000Z" });
  });
  it("refuses what it can't read rather than guessing", () => {
    const at = (d: string, hm: string) => zonedInstant(d, hm, TZ);
    expect(() => blocksFromRead([{ date: "12/8", start: "14:00", end: "15:00", kind: "busy" }], at)).toThrow(ScheduleError);
    expect(() => blocksFromRead([{ date: "2026-12-08", start: "15:00", end: "14:00", kind: "busy" }], at)).toThrow(/ends before/);
    expect(() => blocksFromRead([{ date: "2026-12-08", start: "2pm", end: "3pm", kind: "busy" }], at)).toThrow(/HH:MM/);
  });
  it("date helpers", () => {
    expect(zonedDate(Date.parse("2026-12-09T03:00:00Z"), TZ)).toBe("2026-12-08");
    expect(addDate("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("a day and an .ics", () => {
  it("orders the day, all-day first, and skips cancelled events", () => {
    const start = Date.parse("2026-12-08T05:00:00Z");
    const items = dayItems(start, start + 86_400_000, [conf, { ...conf, id: "x", status: "cancelled" }], [
      block("2026-12-08T14:00:00Z", "2026-12-08T15:00:00Z"),
      { ...block("2026-12-08T05:00:00Z", "2026-12-09T05:00:00Z"), id: "allday", all_day: true, source: "google", label: "Holiday", person_user_id: null },
    ]);
    expect(items.map((i) => (i.type === "event" ? i.event.id : i.block.id))).toEqual(["allday", "2026-12-08T14:00:00Z", "ev1"]);
  });
  it("writes an .ics with the family's wording", () => {
    const ics = eventIcs(conf, Date.parse("2026-12-08T16:00:00Z"), "Leo");
    expect(ics).toContain("DTSTART:20261208T193000Z");
    expect(ics).toContain("DTEND:20261208T194500Z");
    expect(ics).toContain("SUMMARY:Parent-teacher conference (Leo)");
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
  });
});

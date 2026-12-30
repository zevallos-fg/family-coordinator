import { describe, expect, it } from "vitest";
import { clockInSleep, firstStretchMin, helpOf, openHelp, putHelp, removeHelp, type Help } from "./help";
import { sleepRows } from "./settle";

// Yenny's real night, 2026-12-29 (tests run in America/New_York).
const START = "2026-12-29T21:21:46-05:00";
const MORNING = "2026-12-30T06:00:00-05:00";
const sleep = { startedAt: START, endedAt: MORNING };
const NOW = Date.parse(MORNING);
const at = (iso: string) => new Date(iso).toISOString();
const HELP: Help = { at: at("2026-12-29T22:30:00-05:00"), end: null, did: "rock" };

describe("night help", () => {
  it("holds the Dec 29 night as it happened: one sleep, first stretch 1h 08m, end unknown", () => {
    const typed = clockInSleep("22:30", sleep, NOW);
    expect(typed).toBe(HELP.at);
    const help = putHelp([], { at: typed!, end: null, did: "rock" }, sleep, NOW);
    const { rows } = sleepRows([{ id: "n", event_type: "sleep", started_at: START, ended_at: MORNING, payload: { help } }], NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ firstStretchMin: 68, durationMin: 518, help: [HELP] });
  });
  it("finds a clock time after midnight, and refuses one outside the sleep", () => {
    expect(clockInSleep("02:15", sleep, NOW)).toBe(at("2026-12-30T02:15:00-05:00"));
    expect(clockInSleep("21:21", sleep, NOW)).toBe(at(START));
    expect(clockInSleep("20:00", sleep, NOW)).toBeNull();
    expect(clockInSleep("07:00", sleep, NOW)).toBeNull();
  });
  it("edits in place, keeps time order, removes, and rejects bad entries", () => {
    const second = { at: at("2026-12-30T03:00:00-05:00"), end: null, did: null };
    let list = putHelp(putHelp([], second, sleep, NOW), HELP, sleep, NOW);
    expect(list.map((h) => h.did)).toEqual(["rock", null]);
    list = putHelp(list, { ...second, did: "pacifier", end: at("2026-12-30T03:10:00-05:00") }, sleep, NOW, second.at);
    expect(list).toHaveLength(2);
    expect(removeHelp(list, HELP.at)).toHaveLength(1);
    expect(() => putHelp([], { ...HELP, did: "sing" }, sleep, NOW)).toThrow(/unknown method/);
    expect(() => putHelp([], { ...HELP, end: START }, sleep, NOW)).toThrow(/after/);
    expect(() => putHelp([], { ...HELP, at: at("2026-12-29T20:00:00-05:00") }, sleep, NOW)).toThrow(/outside/);
  });
  it("is open only while recent and unfinished; an old one is never given an end", () => {
    const t0 = Date.parse(HELP.at);
    expect(openHelp([HELP], t0 + 5 * 60_000)).toEqual(HELP);
    expect(openHelp([HELP], t0 + 61 * 60_000)).toBeNull();
    expect(openHelp([{ ...HELP, end: at("2026-12-29T22:40:00-05:00") }], t0 + 12 * 60_000)).toBeNull();
  });
  it("first stretch ends at the waking when there was no help, and is unknown while neither happened", () => {
    expect(firstStretchMin(0, 3_600_000, [])).toBe(60);
    expect(firstStretchMin(0, null, [])).toBeNull();
  });
  it("ignores malformed rows", () => {
    expect(helpOf({ help: [{ at: "nope" }, null, { at: HELP.at }] })).toEqual([{ at: HELP.at, end: null, did: null }]);
    expect(helpOf(null)).toEqual([]);
  });
});

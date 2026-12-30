/**
 * Settling: the minutes between "she's tired, let's try" and "she's asleep",
 * and what got her there. Built from Yenny's own questions (2026-10-22):
 * which naps are harder, how long it takes to put her down, what the awake
 * window was, and what she used — so patterns show before habits are set.
 *
 * Shape, kept close to Leo's Sleep Wise sheet ("time in crib → time asleep →
 * time awake", awake time counted to the start of settling):
 *
 *   settle row   event_type 'settle'. Open while she's trying. `tried` keeps
 *                every method in the order tried, with the minute. Closed with
 *                outcome 'asleep' (and the sleep's id) or 'stopped'.
 *   sleep row    starts when she fell asleep, so every sleep total stays
 *                "asleep" time. Its payload carries the summary flat, so the
 *                existing chips can edit it: settle_started_at, tried, worked,
 *                mood.
 *
 * Pure: shared by the app and the Claude connector. Times are interpreted in
 * the caller's zone (the app runs in the family's; the connector passes it).
 */

import { firstStretchMin, helpOf, type Help } from "./help";
import { implausible } from "./plausible";

export const SOOTHE_METHODS = [
  { value: "breastfeed", label: "Breastfeed" },
  { value: "shh", label: "Shh" },
  { value: "rock", label: "Rock" },
  { value: "pat", label: "Pat" },
  { value: "walk", label: "Walk" },
  // Stored as "wrap" (Yenny's first word for it); shown as Swaddle.
  { value: "wrap", label: "Swaddle" },
  // Yenny's own list (2026-12-29). Without them "Other" was picked 92 times.
  { value: "hand", label: "Hand on chest" },
  { value: "pacifier", label: "Pacifier" },
  { value: "noise", label: "White noise up" },
  { value: "pickup", label: "Picked up" },
  { value: "other", label: "Other" },
] as const;
export type Method = (typeof SOOTHE_METHODS)[number]["value"];
/** "Worked" can also be: nothing — she fell asleep on her own. */
export const ON_HER_OWN = "own";
export const METHOD_VALUES: string[] = SOOTHE_METHODS.map((m) => m.value);
/** A parent's answer when they don't know. An answer, so it isn't asked again. */
export const NOT_SURE = "unknown";
export const WORKED_VALUES: string[] = [...METHOD_VALUES, ON_HER_OWN, NOT_SURE];
export const methodLabel = (v: string | null | undefined) =>
  v === ON_HER_OWN ? "On their own" : v === NOT_SURE ? "Not sure" : (SOOTHE_METHODS.find((m) => m.value === v)?.label ?? v ?? "");

export const MOODS = [
  { value: "calm", label: "Calm" },
  { value: "fussy", label: "Fussy" },
  { value: "crying", label: "Crying" },
] as const;
export type Mood = (typeof MOODS)[number]["value"];
export const MOOD_VALUES: string[] = MOODS.map((m) => m.value);
export const moodLabel = (v: string | null | undefined) => MOODS.find((m) => m.value === v)?.label ?? "";

/** How they were when laid down — the step toward settling on their own. */
export const PUT_DOWN = [
  { value: "asleep", label: "Asleep" },
  { value: "drowsy", label: "Drowsy" },
  { value: "awake", label: "Awake" },
] as const;
export const PUT_DOWN_VALUES: string[] = PUT_DOWN.map((p) => p.value);
export const putDownLabel = (v: string | null | undefined) => PUT_DOWN.find((p) => p.value === v)?.label ?? "";

export class SettleError extends Error {}

export type Try = { method: string; at: string };
export type SettlePayload = {
  tried: Try[];
  mood?: string | null;
  worked?: string | null;
  outcome?: "asleep" | "stopped";
  sleep_id?: string;
  put_down?: string | null;
};

/** Tap a method: add it (with the time), or take it back off if tapped again. */
export function toggleTry(tried: Try[], method: string, atIso: string): Try[] {
  if (!METHOD_VALUES.includes(method)) throw new SettleError(`unknown method "${method}"`);
  return tried.some((t) => t.method === method) ? tried.filter((t) => t.method !== method) : [...tried, { method, at: atIso }];
}

/**
 * What worked is only ever what someone answered. Until 2026-12-30 the app
 * saved "own" by itself whenever no method had been tapped: all 98 such sleeps
 * were that default, and it was never once true. So "own" counts only with
 * `own_confirmed`, which a tap (or Claude being told) sets. The old rows are left
 * as they are and read as unanswered, and so is anything a phone still running
 * the old app sends.
 */
export function workedAnswer(value: string | null): { worked: string | null; own_confirmed?: true } {
  return value === ON_HER_OWN ? { worked: value, own_confirmed: true } : { worked: value };
}

/** A sleep's payload without an "own" nobody said. Everything that shows or edits one reads this. */
export function trueSleepPayload<T extends Record<string, unknown>>(payload: T | null | undefined): T {
  const p = { ...(payload ?? {}) } as Record<string, unknown>;
  if (p.worked === ON_HER_OWN && p.own_confirmed !== true) delete p.worked;
  if (p.worked !== ON_HER_OWN) delete p.own_confirmed;
  return p as T;
}

/** The flat summary a sleep row carries. Validated: used by the app and the connector. */
export function sleepSettleFields(input: {
  settleStartedAt?: string | null;
  asleepAt: string;
  tried?: unknown;
  worked?: unknown;
  mood?: unknown;
  putDown?: unknown;
}): Record<string, string | string[] | true> {
  const out: Record<string, string | string[] | true> = {};
  if (input.settleStartedAt) {
    const s = Date.parse(input.settleStartedAt);
    const a = Date.parse(input.asleepAt);
    if (!Number.isFinite(s)) throw new SettleError("settle start can't be read");
    if (s > a) throw new SettleError("settling has to start before she fell asleep");
    if (a - s > 4 * 3_600_000) throw new SettleError("settling longer than 4 hours — check the times");
    out.settle_started_at = new Date(s).toISOString();
  }
  if (input.tried !== undefined && input.tried !== null) {
    if (!Array.isArray(input.tried)) throw new SettleError("tried must be a list of methods");
    const tried = input.tried.map(String);
    for (const t of tried) if (!METHOD_VALUES.includes(t)) throw new SettleError(`tried: unknown method "${t}" (use ${METHOD_VALUES.join(", ")})`);
    if (tried.length) out.tried = [...new Set(tried)];
  }
  if (input.worked !== undefined && input.worked !== null && input.worked !== "") {
    const w = String(input.worked);
    if (!WORKED_VALUES.includes(w)) throw new SettleError(`worked: unknown "${w}" (use ${WORKED_VALUES.join(", ")})`);
    out.worked = w;
    if (w === ON_HER_OWN) out.own_confirmed = true;
  }
  if (input.mood !== undefined && input.mood !== null && input.mood !== "") {
    const m = String(input.mood);
    if (!MOOD_VALUES.includes(m)) throw new SettleError(`mood must be one of ${MOOD_VALUES.join(", ")}`);
    out.mood = m;
  }
  if (input.putDown !== undefined && input.putDown !== null && input.putDown !== "") {
    const p = String(input.putDown);
    if (!PUT_DOWN_VALUES.includes(p)) throw new SettleError(`put_down must be one of ${PUT_DOWN_VALUES.join(", ")}`);
    out.put_down = p;
  }
  return out;
}

// ── Patterns ─────────────────────────────────────────────────────────────────

/** Sleeps that start between these local hours are naps, numbered in order. */
export const DAY_STARTS = 7;
export const DAY_ENDS = 19;

type Ev = { id: string; event_type: string; started_at: string; ended_at: string | null; payload: unknown; kid_id?: string | null };

export type SleepRow = {
  id: string;
  /** Local midnight of the day the sleep started (in the runtime's zone). */
  day: number;
  /** YYYY-MM-DD of the day the sleep started, in the zone asked for. */
  date: string;
  /** "Nap 1", "Nap 2", … or "Night". */
  label: string;
  napIndex: number | null;
  asleepAt: number;
  wokeAt: number | null;
  settleStart: number | null;
  settleMin: number | null;
  /** From the last wake to the start of settling (or to asleep, if no settling). */
  awakeBeforeMin: number | null;
  durationMin: number | null;
  tried: string[];
  worked: string | null;
  mood: string | null;
  location: string | null;
  putDown: string | null;
  /** Times a parent helped them back to sleep during it. */
  help: Help[];
  /** Asleep to the first help or the waking, whichever came first. */
  firstStretchMin: number | null;
};

export type FailedSettle = { id: string; at: number; minutes: number | null; tried: string[]; mood: string | null };

const MIN = 60_000;

/** Local date and hour of an instant, in `timeZone` or the runtime's own zone. */
function localParts(ms: number, timeZone?: string): { date: string; hour: number } {
  if (!timeZone) {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, hour: d.getHours() + d.getMinutes() / 60 };
  }
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value])
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) + Number(p.minute) / 60 };
}
const startOfLocalDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/**
 * Every finished or running sleep as a row, oldest first, with its nap number,
 * awake window and settling time; plus settling attempts that were stopped
 * without sleep. Sleeps longer than any real one are left out (plausible.ts).
 */
export function sleepRows(events: Ev[], nowMs: number, timeZone?: string): { rows: SleepRow[]; failed: FailedSettle[] } {
  const bad = new Set(implausible(events, nowMs).map((e) => e.id));
  const sleeps = events
    .filter((e) => e.event_type === "sleep" && !bad.has(e.id))
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  const rows: SleepRow[] = [];
  const napCount = new Map<string, number>();
  let lastWake: number | null = null;
  for (const e of sleeps) {
    const p = trueSleepPayload(e.payload as Record<string, unknown> | null);
    const help = helpOf(p);
    const asleepAt = Date.parse(e.started_at);
    const wokeAt = e.ended_at ? Date.parse(e.ended_at) : null;
    const settleStart = typeof p.settle_started_at === "string" && Number.isFinite(Date.parse(p.settle_started_at)) ? Date.parse(p.settle_started_at) : null;
    const day = startOfLocalDay(asleepAt);
    const { date, hour } = localParts(asleepAt, timeZone);
    let napIndex: number | null = null;
    if (hour >= DAY_STARTS && hour < DAY_ENDS) {
      napIndex = (napCount.get(date) ?? 0) + 1;
      napCount.set(date, napIndex);
    }
    const awakeFrom = settleStart ?? asleepAt;
    // A gap of more than 12 hours means sleeps weren't logged, not a 12-hour awake window.
    const awakeBeforeMin = lastWake !== null && awakeFrom > lastWake && awakeFrom - lastWake <= 12 * 3_600_000 ? Math.round((awakeFrom - lastWake) / MIN) : null;
    rows.push({
      id: e.id,
      day,
      date,
      label: napIndex ? `Nap ${napIndex}` : "Night",
      napIndex,
      asleepAt,
      wokeAt,
      settleStart,
      settleMin: settleStart !== null ? Math.round((asleepAt - settleStart) / MIN) : null,
      awakeBeforeMin,
      durationMin: wokeAt !== null ? Math.round((wokeAt - asleepAt) / MIN) : null,
      tried: Array.isArray(p.tried) ? (p.tried as unknown[]).map(String) : [],
      // "Not sure" is an answer on screen, and no evidence for any method here.
      worked: typeof p.worked === "string" && p.worked !== NOT_SURE ? p.worked : null,
      mood: typeof p.mood === "string" ? p.mood : null,
      location: typeof p.location === "string" ? p.location : null,
      putDown: typeof p.put_down === "string" ? p.put_down : null,
      help,
      firstStretchMin: firstStretchMin(asleepAt, wokeAt, help),
    });
    if (wokeAt !== null && (lastWake === null || wokeAt > lastWake)) lastWake = wokeAt;
  }
  const failed: FailedSettle[] = events
    .filter((e) => e.event_type === "settle" && ((e.payload ?? {}) as SettlePayload).outcome === "stopped")
    .map((e) => {
      const p = (e.payload ?? {}) as SettlePayload;
      const at = Date.parse(e.started_at);
      return {
        id: e.id,
        at,
        minutes: e.ended_at ? Math.round((Date.parse(e.ended_at) - at) / MIN) : null,
        tried: (p.tried ?? []).map((t) => t.method),
        mood: p.mood ?? null,
      };
    })
    .sort((a, b) => a.at - b.at);
  return { rows, failed };
}

export function median(xs: Array<number | null>): number | null {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

export type NapSummary = {
  label: string;
  sleeps: number;
  /** Sleeps with settling logged; settle medians only count these. */
  settled: number;
  awakeMed: number | null;
  settleMed: number | null;
  durationMed: number | null;
  /** Of sleeps with a mood logged. */
  moods: Record<string, number>;
};

/** Nap 1, Nap 2, Nap 3, Nap 4+ and Night side by side. */
export function byNap(rows: SleepRow[]): NapSummary[] {
  const key = (r: SleepRow) => (r.napIndex === null ? "Night" : r.napIndex >= 4 ? "Nap 4+" : `Nap ${r.napIndex}`);
  const order = ["Nap 1", "Nap 2", "Nap 3", "Nap 4+", "Night"];
  return order
    .map((label) => {
      const rs = rows.filter((r) => key(r) === label);
      const moods: Record<string, number> = {};
      for (const r of rs) if (r.mood) moods[r.mood] = (moods[r.mood] ?? 0) + 1;
      return {
        label,
        sleeps: rs.length,
        settled: rs.filter((r) => r.settleMin !== null).length,
        awakeMed: median(rs.map((r) => r.awakeBeforeMin)),
        settleMed: median(rs.map((r) => r.settleMin)),
        durationMed: median(rs.map((r) => r.durationMin)),
        moods,
      };
    })
    .filter((s) => s.sleeps > 0);
}

export type MethodSummary = {
  method: string;
  /** Sleeps where this was what worked. */
  worked: number;
  /** Times it was tried at all, including attempts stopped without sleep. */
  tried: number;
  /** Median minutes to settle when it was what worked. */
  settleMedWhenWorked: number | null;
};

export function byMethod(rows: SleepRow[], failed: FailedSettle[]): MethodSummary[] {
  return WORKED_VALUES.map((method) => {
    const workedRows = rows.filter((r) => r.worked === method);
    const tried =
      method === ON_HER_OWN
        ? workedRows.length
        : rows.filter((r) => r.tried.includes(method) || r.worked === method).length + failed.filter((f) => f.tried.includes(method)).length;
    return { method, worked: workedRows.length, tried, settleMedWhenWorked: median(workedRows.map((r) => r.settleMin)) };
  }).filter((m) => m.tried > 0 || m.worked > 0);
}

export function fmtMin(m: number | null): string {
  if (m === null) return "—";
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

// ── Trials: what they're trying, and whether it's helping ──────────────────────

/**
 * A trial is one thing they decided to try ("crib for the first nap",
 * "swaddle, put down asleep"), from a start date until they stop it, applied to
 * some sleeps. Stored as a baby_events 'note' with payload.kind 'trial'
 * (started_at = start, ended_at = when stopped); notes along the way are 'note'
 * rows with kind 'sleep_note', optionally pointing at a trial.
 */
export const APPLIES_TO = [
  { value: "nap1", label: "First nap" },
  { value: "naps", label: "All naps" },
  { value: "bedtime", label: "Night" },
  { value: "all", label: "Every sleep" },
] as const;
export const APPLIES_VALUES: string[] = APPLIES_TO.map((a) => a.value);
export const appliesLabel = (v: string | null | undefined) => APPLIES_TO.find((a) => a.value === v)?.label ?? "Every sleep";

export type Trial = { id: string; title: string; appliesTo: string; details: string | null; start: number; end: number | null };
export type SleepNote = { id: string; at: number; text: string; trialId: string | null };

type NoteEv = { id: string; event_type: string; started_at: string; ended_at: string | null; payload: unknown };

export function trialsFrom(events: NoteEv[]): { trials: Trial[]; notes: SleepNote[] } {
  const trials: Trial[] = [];
  const notes: SleepNote[] = [];
  for (const e of events) {
    if (e.event_type !== "note") continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    if (p.kind === "trial" && typeof p.title === "string") {
      trials.push({
        id: e.id,
        title: p.title,
        appliesTo: typeof p.applies_to === "string" && APPLIES_VALUES.includes(p.applies_to) ? p.applies_to : "all",
        details: typeof p.details === "string" && p.details.trim() ? p.details : null,
        start: Date.parse(e.started_at),
        end: e.ended_at ? Date.parse(e.ended_at) : null,
      });
    } else if (p.kind === "sleep_note" && typeof p.text === "string") {
      notes.push({ id: e.id, at: Date.parse(e.started_at), text: p.text, trialId: typeof p.trial_id === "string" ? p.trial_id : null });
    }
  }
  trials.sort((a, b) => b.start - a.start);
  notes.sort((a, b) => b.at - a.at);
  return { trials, notes };
}

export function trialPayload(input: { title: unknown; appliesTo?: unknown; details?: unknown }) {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new SettleError("what are you trying? (title)");
  if (title.length > 120) throw new SettleError("keep the title under 120 characters");
  const appliesTo = input.appliesTo === undefined || input.appliesTo === null || input.appliesTo === "" ? "all" : String(input.appliesTo);
  if (!APPLIES_VALUES.includes(appliesTo)) throw new SettleError(`applies_to must be one of ${APPLIES_VALUES.join(", ")}`);
  const details = typeof input.details === "string" && input.details.trim() ? input.details.trim().slice(0, 1000) : undefined;
  return { kind: "trial", topic: "sleep", title, applies_to: appliesTo, ...(details ? { details } : {}) };
}

export function notePayload(input: { text: unknown; trialId?: string | null }) {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) throw new SettleError("the note is empty");
  if (text.length > 2000) throw new SettleError("keep a note under 2000 characters");
  return { kind: "sleep_note", topic: "sleep", text, ...(input.trialId ? { trial_id: input.trialId } : {}) };
}

/** Does this sleep fall under what the trial applies to? */
export function appliesTo(trial: Pick<Trial, "appliesTo">, row: Pick<SleepRow, "napIndex">): boolean {
  switch (trial.appliesTo) {
    case "nap1":
      return row.napIndex === 1;
    case "naps":
      return row.napIndex !== null;
    case "bedtime":
      return row.napIndex === null;
    default:
      return true;
  }
}

export type TrialSide = {
  sleeps: number;
  settleMed: number | null;
  durationMed: number | null;
  /** Of sleeps with a mood logged: went down fussy or crying. */
  fussyPlus: number;
  withMood: number;
};

const side = (rows: SleepRow[]): TrialSide => ({
  sleeps: rows.length,
  settleMed: median(rows.map((r) => r.settleMin)),
  durationMed: median(rows.map((r) => r.durationMin)),
  fussyPlus: rows.filter((r) => r.mood === "fussy" || r.mood === "crying").length,
  withMood: rows.filter((r) => r.mood).length,
});

/**
 * The sleeps a trial covers since it started, against the same kind of sleep
 * in the week before. Small numbers say little: the caller shows the counts.
 */
export function compareTrial(trial: Trial, rows: SleepRow[], nowMs: number, beforeDays = 7): { before: TrialSide; since: TrialSide } {
  const end = trial.end ?? nowMs;
  const match = rows.filter((r) => appliesTo(trial, r));
  return {
    before: side(match.filter((r) => r.asleepAt < trial.start && r.asleepAt >= trial.start - beforeDays * 86_400_000)),
    since: side(match.filter((r) => r.asleepAt >= trial.start && r.asleepAt <= end)),
  };
}

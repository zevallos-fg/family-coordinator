/**
 * Night help: a parent helping the baby back to sleep in the middle of a sleep.
 *
 * Asked for by Yenny on 2026-12-29: asleep 9:21 pm, needed help at 10:30, rocked
 * back to sleep — and the app still showed one unbroken sleep from 9:21. Each
 * time is kept inside the sleep's own payload (`help`), so the night stays one
 * record and its totals don't change; what changes is the first stretch, which
 * now ends at the first help or the waking, whichever came first.
 *
 * An end nobody tapped stays unknown. It is never guessed.
 *
 * Pure: shared by the app and the Claude connector.
 */

import { METHOD_VALUES, SettleError, methodLabel } from "./settle";

export type Help = {
  /** When they needed help. */
  at: string;
  /** Back asleep. Null: nobody said. */
  end: string | null;
  /** One of the soothing methods. Null: not answered yet. */
  did: string | null;
};

/** What night help is offered as, most likely first. Same stored values as settling. */
export const HELP_METHODS = ["rock", "hand", "pacifier", "noise", "pickup", "breastfeed", "other"] as const;
export const helpLabel = (v: string | null) => (v === null ? "Not said" : v === "breastfeed" ? "Fed" : methodLabel(v));

/** An unfinished help older than this is history with no end, not something still going on. */
export const HELP_OPEN_MS = 60 * 60_000;

export function helpOf(payload: unknown): Help[] {
  const raw = (payload as { help?: unknown } | null | undefined)?.help;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((h): h is Record<string, unknown> => !!h && typeof h === "object" && Number.isFinite(Date.parse(String((h as { at?: unknown }).at))))
    .map((h) => ({
      at: String(h.at),
      end: typeof h.end === "string" && Number.isFinite(Date.parse(h.end)) ? h.end : null,
      did: typeof h.did === "string" ? h.did : null,
    }))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The help going on right now: the latest one, if unfinished and recent. */
export function openHelp(help: Help[], nowMs: number): Help | null {
  const last = help[help.length - 1];
  return last && last.end === null && nowMs - Date.parse(last.at) < HELP_OPEN_MS ? last : null;
}

type Span = { startedAt: string; endedAt: string | null };

function check(h: Help, sleep: Span, nowMs: number): Help {
  const at = Date.parse(h.at);
  const from = Date.parse(sleep.startedAt);
  const to = sleep.endedAt ? Date.parse(sleep.endedAt) : nowMs;
  if (!Number.isFinite(at)) throw new SettleError("the time can't be read");
  if (at < from || at > to) throw new SettleError("that time is outside this sleep");
  if (h.did !== null && !METHOD_VALUES.includes(h.did)) throw new SettleError(`unknown method "${h.did}" (use ${METHOD_VALUES.join(", ")})`);
  if (h.end !== null) {
    const end = Date.parse(h.end);
    if (!Number.isFinite(end)) throw new SettleError("the end time can't be read");
    if (end < at) throw new SettleError("back asleep has to come after the help started");
    if (end > to) throw new SettleError("back asleep is outside this sleep");
  }
  return h;
}

/** Add one, or replace the one at `replaceAt`. Returns the new list, in time order. */
export function putHelp(help: Help[], h: Help, sleep: Span, nowMs: number, replaceAt?: string): Help[] {
  const next = check(h, sleep, nowMs);
  return [...help.filter((x) => x.at !== replaceAt && x.at !== next.at), next].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function removeHelp(help: Help[], at: string): Help[] {
  return help.filter((x) => x.at !== at);
}

/**
 * "22:30" typed for a sleep that began at 9:21 pm: the moment that clock time
 * falls inside the sleep, so nobody picks a date at 3 am. Null if it never does.
 */
export function clockInSleep(hhmm: string, sleep: Span, nowMs: number): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const from = Date.parse(sleep.startedAt);
  const to = sleep.endedAt ? Date.parse(sleep.endedAt) : nowMs;
  const d = new Date(from);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  // Typed to the minute; a sleep that began at 9:21:46 still contains "9:21".
  if (d.getTime() < from && from - d.getTime() < 60_000) return new Date(from).toISOString();
  if (d.getTime() < from) d.setDate(d.getDate() + 1);
  return d.getTime() <= to ? d.toISOString() : null;
}

/** Minutes from falling asleep to the first help or the waking. Null while neither has happened. */
export function firstStretchMin(asleepAt: number, wokeAt: number | null, help: Help[]): number | null {
  const ends = [...help.map((h) => Date.parse(h.at)), ...(wokeAt !== null ? [wokeAt] : [])];
  return ends.length ? Math.round((Math.min(...ends) - asleepAt) / 60_000) : null;
}

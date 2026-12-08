"use client";

import { createClient } from "@/lib/supabase/client";
import type { BabyEvent } from "@/lib/baby/events";

/**
 * The baby lane's data, kept on the phone.
 *
 * Why: every baby screen used to open on a spinner while three queries went to
 * the database, and every tap waited for the save and then re-read everything.
 * Baby logging is nearly all of the app's use (Nov–Dec 2026: ~500 feeds,
 * sleeps, settles and diapers a month, next to a handful of anything else), so
 * this is where the waiting was felt.
 *
 * What it does:
 * - One copy of the lane per family, shared by every screen, so moving between
 *   baby screens shows what is already known at once and refreshes behind it.
 * - The last good copy is saved in localStorage, so opening the app shows the
 *   last-known state immediately instead of a blank page.
 * - Writes show up before the database answers ("optimistic"): a tap adds or
 *   changes the row on screen right away. If the save fails, the change is
 *   taken back and the screen says so. The database stays the source of truth:
 *   every successful write is followed by a re-read that replaces the guess.
 *
 * What it does not do (yet): queue writes made with no signal. A failed save is
 * rolled back and reported, exactly as before; nothing is silently held.
 */

export type Kid = { id: string; name: string; birth_date: string | null };

export interface LaneSnapshot {
  /** True once there is something to show: from this session, or the saved copy. */
  loaded: boolean;
  /** True when the last refresh failed. What is shown is then the last good copy. */
  failed: boolean;
  /** When the server copy was read (ms). Null before the first read. */
  readAt: number | null;
  kids: Kid[];
  /** Server rows with any in-flight changes applied on top. */
  events: BabyEvent[];
}

type Op =
  | { id: string; kind: "add"; event: BabyEvent; doneAt: number | null }
  | { id: string; kind: "patch"; target: string; fields: Partial<BabyEvent>; doneAt: number | null };

interface Entry {
  server: { kids: Kid[]; events: BabyEvent[]; readAt: number | null };
  failed: boolean;
  loaded: boolean;
  ops: Op[];
  snapshot: LaneSnapshot;
  inflight: Promise<void> | null;
}

const STORAGE_VERSION = 1;
const OPEN_TYPES = ["feed", "sleep", "pump", "contraction", "settle"];
const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

export const EMPTY_SNAPSHOT: LaneSnapshot = { loaded: false, failed: false, readAt: null, kids: [], events: [] };

function storageKey(familyId: string) {
  return `baby.lane.v${STORAGE_VERSION}.${familyId}`;
}

function readSaved(familyId: string): Entry["server"] | null {
  try {
    const raw = window.localStorage.getItem(storageKey(familyId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Entry["server"];
    if (!Array.isArray(parsed?.kids) || !Array.isArray(parsed?.events)) return null;
    return parsed;
  } catch {
    // Private mode, storage disabled, or a corrupt copy: start from the network.
    return null;
  }
}

function save(familyId: string, server: Entry["server"]) {
  try {
    window.localStorage.setItem(storageKey(familyId), JSON.stringify(server));
  } catch {
    // Full or disabled. The lane still works; it just won't open instantly next time.
  }
}

function entryFor(familyId: string): Entry {
  let e = entries.get(familyId);
  if (!e) {
    const saved = typeof window === "undefined" ? null : readSaved(familyId);
    e = {
      server: saved ?? { kids: [], events: [], readAt: null },
      failed: false,
      loaded: !!saved,
      ops: [],
      snapshot: EMPTY_SNAPSHOT,
      inflight: null,
    };
    entries.set(familyId, e);
    rebuild(e);
  }
  return e;
}

function sortEvents(events: BabyEvent[]) {
  return events.sort((a, b) => b.started_at.localeCompare(a.started_at));
}

function rebuild(e: Entry) {
  const byId = new Map(e.server.events.map((ev) => [ev.id, ev]));
  for (const op of e.ops) {
    if (op.kind === "add") {
      if (!byId.has(op.event.id)) byId.set(op.event.id, op.event);
    } else {
      const cur = byId.get(op.target);
      if (cur) byId.set(op.target, { ...cur, ...op.fields });
    }
  }
  e.snapshot = {
    loaded: e.loaded,
    failed: e.failed,
    readAt: e.server.readAt,
    kids: e.server.kids,
    events: sortEvents([...byId.values()]),
  };
}

function emit(familyId: string) {
  const e = entries.get(familyId);
  if (e) rebuild(e);
  for (const fn of listeners.get(familyId) ?? []) fn();
}

export function subscribe(familyId: string, fn: () => void): () => void {
  let set = listeners.get(familyId);
  if (!set) {
    set = new Set();
    listeners.set(familyId, set);
  }
  set.add(fn);
  startLive(familyId);
  return () => {
    set!.delete(fn);
    if (set!.size === 0) stopLiveSoon(familyId);
  };
}

/**
 * Live updates: while any screen shows the lane, the phone listens for changes
 * to this family's baby log (Supabase Realtime, which applies the table's read
 * policy to each listener). Any change, from the other parent's phone or from
 * Claude, triggers one re-read; bursts are folded into one.
 */
type Live = { channel: { unsubscribe: () => unknown } | null; stopTimer: ReturnType<typeof setTimeout> | null; debounce: ReturnType<typeof setTimeout> | null };
const live = new Map<string, Live>();

function startLive(familyId: string) {
  if (typeof window === "undefined") return;
  const cur = live.get(familyId);
  if (cur) {
    if (cur.stopTimer) clearTimeout(cur.stopTimer);
    cur.stopTimer = null;
    return;
  }
  const state: Live = { channel: null, stopTimer: null, debounce: null };
  live.set(familyId, state);
  try {
    const supabase = createClient() as unknown as {
      channel?: (name: string) => {
        on: (type: string, filter: Record<string, string>, cb: () => void) => { subscribe: () => { unsubscribe: () => unknown } };
      };
    };
    if (typeof supabase.channel !== "function") return;
    state.channel = supabase
      .channel(`baby-lane-${familyId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "baby_events", filter: `family_id=eq.${familyId}` }, () => {
        if (state.debounce) clearTimeout(state.debounce);
        state.debounce = setTimeout(() => void refresh(familyId), 400);
      })
      .subscribe();
  } catch {
    // No live updates; the lane still re-reads on every visit and on return to the app.
  }
}

function stopLiveSoon(familyId: string) {
  const state = live.get(familyId);
  if (!state) return;
  // Moving between baby screens unsubscribes and resubscribes within a moment;
  // waiting a few seconds keeps one connection instead of churning it.
  state.stopTimer = setTimeout(() => {
    try {
      void state.channel?.unsubscribe();
    } catch {
      // Already closed.
    }
    if (state.debounce) clearTimeout(state.debounce);
    live.delete(familyId);
  }, 5000);
}

export function getSnapshot(familyId: string): LaneSnapshot {
  return entryFor(familyId).snapshot;
}

/**
 * Re-read the lane from the database. Concurrent calls share one read. The
 * rows shown are replaced only when the read succeeds; a failed read keeps the
 * last good copy on screen and sets `failed`.
 */
export function refresh(familyId: string): Promise<void> {
  const e = entryFor(familyId);
  if (e.inflight) return e.inflight;
  const startedAt = Date.now();
  e.inflight = (async () => {
    try {
      const supabase = createClient();
      // A rolling 24 hours, not since midnight. Roughly a quarter of sleeps cross
      // midnight, and a since-midnight window dropped a finished 11pm-6am sleep
      // from every list the moment it ended.
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const [kidsRes, todayRes, openRes] = await Promise.all([
        supabase.from("kids").select("id, name, birth_date").eq("family_id", familyId).order("name"),
        supabase
          .from("baby_events")
          .select("*")
          .eq("family_id", familyId)
          .gte("started_at", since)
          .order("started_at", { ascending: false }),
        // A sleep started at 11pm is still running at 1am and is not "today".
        supabase
          .from("baby_events")
          .select("*")
          .eq("family_id", familyId)
          .in("event_type", OPEN_TYPES)
          .is("ended_at", null)
          .order("started_at", { ascending: false })
          .limit(20),
      ]);
      if (kidsRes.error || todayRes.error || openRes.error) {
        e.failed = true;
        return;
      }
      const merged = new Map<string, BabyEvent>();
      for (const ev of [...(openRes.data ?? []), ...(todayRes.data ?? [])]) merged.set(ev.id, ev as BabyEvent);
      e.server = { kids: (kidsRes.data ?? []) as Kid[], events: sortEvents([...merged.values()]), readAt: Date.now() };
      e.failed = false;
      e.loaded = true;
      // A finished write's guess is dropped only once a read that started after
      // the write landed has replaced it, so nothing blinks out in between.
      e.ops = e.ops.filter((op) => op.doneAt === null || op.doneAt > startedAt);
      save(familyId, e.server);
    } catch {
      e.failed = true;
    } finally {
      // A first visit with no saved copy still has to leave the loading state.
      e.loaded = e.loaded || e.failed;
      e.inflight = null;
      emit(familyId);
    }
  })();
  return e.inflight;
}

let tempSeq = 0;

/** A row that exists on screen only, until its write comes back. */
export function tempId() {
  tempSeq += 1;
  return `local-${Date.now().toString(36)}-${tempSeq}`;
}

export function isLocalId(id: string) {
  return id.startsWith("local-");
}

/**
 * Show a change now. Returns `settle(ok)`: call it when the write answers.
 * ok=false takes the change back; ok=true keeps it until the next read replaces it.
 */
export function applyLocal(
  familyId: string,
  change: { kind: "add"; event: BabyEvent } | { kind: "patch"; target: string; fields: Partial<BabyEvent> }
): (ok: boolean) => void {
  const e = entryFor(familyId);
  const op: Op =
    change.kind === "add"
      ? { id: tempId(), kind: "add", event: change.event, doneAt: null }
      : { id: tempId(), kind: "patch", target: change.target, fields: change.fields, doneAt: null };
  e.ops.push(op);
  emit(familyId);
  let settled = false;
  return (ok: boolean) => {
    if (settled) return;
    settled = true;
    if (ok) {
      op.doneAt = Date.now();
      void refresh(familyId);
    } else {
      e.ops = e.ops.filter((o) => o !== op);
      emit(familyId);
    }
  };
}

/** Which family a row belongs to, for writes that only know the row's id. */
export function familyOfEvent(eventId: string): string | null {
  for (const [familyId, e] of entries) {
    if (e.snapshot.events.some((ev) => ev.id === eventId)) return familyId;
  }
  return null;
}

/**
 * The running row a toggle would stop, by fn_baby_toggle's own rule: same type,
 * no end, and the same child when a child is given (no child given matches any).
 * Events are sorted newest first, as the function's `order by started_at desc`.
 */
export function openRowFor(familyId: string, type: string, kidId: string | null): BabyEvent | null {
  return (
    entryFor(familyId).snapshot.events.find(
      (ev) => ev.event_type === type && ev.ended_at === null && (kidId === null || ev.kid_id === kidId)
    ) ?? null
  );
}

/** Test-only: forget everything held in memory. */
export function __resetForTests() {
  entries.clear();
  listeners.clear();
  live.clear();
}

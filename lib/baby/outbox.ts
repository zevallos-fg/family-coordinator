"use client";

import { createClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";
import type { BabyEvent } from "./events";
import { applyLocal } from "./laneStore";

/**
 * Baby saves made with no signal, kept on the phone and sent in order when the
 * signal comes back.
 *
 * Only a save that never reached the database waits here (the connection
 * failed, status 0). A save the database refused is not retried: it is taken
 * back on screen and reported, as before.
 *
 * Sending twice is safe. Each new log carries the phone's own id for it
 * (`client_ref`), and the database returns the row it already has for that id
 * instead of writing a second one (migration 20261208230000). Edits set fields
 * to fixed values, so repeating one changes nothing. That is what allows "send
 * again" after a connection dropped mid-save without ever double-logging.
 *
 * What is waiting stays visible on screen (it is re-applied to the lane when the
 * app reopens) and is counted in a banner until it is sent.
 */

type Show = { kind: "add"; event: BabyEvent } | { kind: "patch"; target: string; fields: Partial<BabyEvent> };

export type OutboxLog = {
  id: string;
  kind: "log";
  familyId: string;
  ref: string;
  type: string;
  kidId: string | null;
  payload: Record<string, Json> | null;
  at: string;
  note: string | null;
  /** Set for something already finished (a manual entry, or a timer stopped before it synced). */
  endedAt: string | null;
  show: Show;
  queuedAt: number;
};

export type OutboxUpdate = {
  id: string;
  kind: "update";
  familyId: string;
  /** A row the database already has (id), or one still waiting here (ref). */
  target: { id: string } | { ref: string };
  fields: { startedAt?: string; endedAt?: string; payload?: Json; note?: string };
  show: Show;
  queuedAt: number;
};

export type OutboxEntry = OutboxLog | OutboxUpdate;

type Saved = { entries: OutboxEntry[]; refIds: Record<string, string> };

const KEY = "baby.outbox.v1";
let state: Saved = { entries: [], refIds: {} };
const settles = new Map<string, (ok: boolean) => void>();
const listeners = new Set<() => void>();
let flushing: Promise<void> | null = null;
let started = false;
let timer: ReturnType<typeof setInterval> | null = null;

function persist() {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage full or disabled: what's queued still sends this session.
  }
}

function notify() {
  for (const fn of listeners) fn();
}

/** Called once in the browser: reload what was waiting and put it back on screen. */
export function startOutbox() {
  if (started || typeof window === "undefined") return;
  started = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Saved;
      if (Array.isArray(parsed?.entries)) state = { entries: parsed.entries, refIds: parsed.refIds ?? {} };
    }
  } catch {
    state = { entries: [], refIds: {} };
  }
  for (const e of state.entries) settles.set(e.id, applyLocal(e.familyId, e.show));
  window.addEventListener("online", () => void flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void flush();
  });
  void flush();
}

export function subscribeOutbox(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function pendingCount(): number {
  return state.entries.length;
}

/** Is a new log with this ref still waiting to be sent? */
export function isQueued(ref: string): boolean {
  return state.entries.some((e) => e.kind === "log" && e.ref === ref);
}

export function serverIdFor(ref: string): string | null {
  return state.refIds[ref] ?? null;
}

/**
 * Keep a save for later. `settle` is the on-screen change already shown for it;
 * it stays on screen until the save is sent (or refused).
 */
export function enqueue(entry: Omit<OutboxLog, "id" | "queuedAt"> | Omit<OutboxUpdate, "id" | "queuedAt">, settle: (ok: boolean) => void) {
  startOutbox();
  const full = { ...entry, id: crypto.randomUUID(), queuedAt: Date.now() } as OutboxEntry;
  state.entries.push(full);
  settles.set(full.id, settle);
  persist();
  notify();
  if (!timer) timer = setInterval(() => void flush(), 20_000);
}

/** True when a Supabase answer means the request never got through. */
export function isNetworkFailure(res: { status?: number; error?: unknown } | null | undefined): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return !!res && res.status === 0;
}

type SendResult = "sent" | "network" | "refused";

async function send(e: OutboxEntry): Promise<SendResult> {
  const supabase = createClient();
  if (e.kind === "log") {
    const res = await supabase.rpc("fn_baby_log", {
      p_family_id: e.familyId,
      p_event_type: e.type,
      p_kid_id: e.kidId ?? undefined,
      ...(e.payload ? { p_payload: e.payload as never } : {}),
      p_at: e.at,
      ...(e.note ? { p_note: e.note } : {}),
      p_client_ref: e.ref,
    });
    if (res.error) return isNetworkFailure(res) ? "network" : "refused";
    const id = typeof res.data === "string" ? res.data : null;
    if (!id) return "refused";
    state.refIds[e.ref] = id;
    if (e.endedAt) {
      const closed = await supabase.rpc("fn_baby_update", { p_id: id, p_ended_at: e.endedAt });
      // The log itself is in. A retry repeats both halves safely (same ref, same end).
      if (closed.error) return isNetworkFailure(closed) ? "network" : "refused";
    }
    return "sent";
  }
  let id: string | undefined = "id" in e.target ? e.target.id : state.refIds[e.target.ref];
  if (!id && "ref" in e.target) {
    const found = await supabase
      .from("baby_events")
      .select("id")
      .eq("family_id", e.familyId)
      .eq("client_ref", e.target.ref)
      .maybeSingle();
    if (found.error) return isNetworkFailure(found) ? "network" : "refused";
    id = found.data?.id;
  }
  if (!id) return "refused";
  const res = await supabase.rpc("fn_baby_update", {
    p_id: id,
    ...(e.fields.startedAt ? { p_started_at: e.fields.startedAt } : {}),
    ...(e.fields.endedAt ? { p_ended_at: e.fields.endedAt } : {}),
    ...(e.fields.payload !== undefined ? { p_payload: e.fields.payload } : {}),
    ...(e.fields.note !== undefined ? { p_note: e.fields.note } : {}),
  });
  if (res.error) return isNetworkFailure(res) ? "network" : "refused";
  return "sent";
}

/** Send what is waiting, oldest first; stop at the first save the network can't carry. */
export function flush(): Promise<void> {
  // A send already running may be about to stop on a failure that predates this
  // call (the signal just came back): wait for it, then try again.
  if (flushing) return flushing.then(() => flush());
  // Nothing waiting: done. (An async body with nothing to await would clear
  // `flushing` before the assignment below set it, leaving it stuck forever.)
  if (!state.entries.length) return Promise.resolve();
  flushing = (async () => {
    await Promise.resolve();
    try {
      while (state.entries.length) {
        const e = state.entries[0];
        let result: SendResult;
        try {
          result = await send(e);
        } catch {
          result = "network";
        }
        if (result === "network") break;
        state.entries.shift();
        persist();
        settles.get(e.id)?.(result === "sent");
        settles.delete(e.id);
        if (result === "refused") {
          window.dispatchEvent(
            new CustomEvent("baby-outbox-refused", {
              detail: { message: "A save made without signal was refused by the database and taken back." },
            })
          );
        }
        notify();
      }
    } finally {
      flushing = null;
      if (!state.entries.length && timer) {
        clearInterval(timer);
        timer = null;
      }
      notify();
    }
  })();
  return flushing;
}

/** Test-only. */
export function __resetOutboxForTests() {
  state = { entries: [], refIds: {} };
  settles.clear();
  listeners.clear();
  flushing = null;
  started = false;
  if (timer) clearInterval(timer);
  timer = null;
}

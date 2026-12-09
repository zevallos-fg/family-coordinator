import { createClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";
import type { FeedPayload } from "./nursing";
import type { BabyEvent } from "./events";
import { applyLocal, familyOfEvent, isLocalId, openRowFor } from "./laneStore";
import { enqueue, flush, isNetworkFailure, isQueued, serverIdFor } from "./outbox";

/**
 * The three ways a baby event gets written, in one place.
 *
 * Which RPC applies is a property of the event type, not of the screen, and
 * getting it wrong is quiet: `fn_baby_toggle` finds the open row of a type and
 * closes it, so pointing it at a diaper would "stop" one logged an hour ago,
 * while `fn_baby_log` never sets ended_at, so using it for a sleep would leave a
 * timer that can never be stopped.
 *
 * Every write shows itself on screen before the database answers (laneStore.ts).
 * If the database refuses it, it is taken back and the screen says so. If the
 * request never got there (no signal), it waits on the phone and is sent when the
 * signal returns (outbox.ts); the result is then { ok: true, queued: true }.
 *
 * Each new row is named by the phone (`ref`, stored as client_ref) before it is
 * sent, and its on-screen copy is `local-<ref>`, so a retry can never create a
 * second row and an edit to a row still on its way can find it.
 */

export type WriteResult =
  | { ok: true; id: string | null; state?: "started" | "stopped" | string; queued?: boolean }
  | { ok: false; message: string };

const FAILED = "That didn't save. Tap again?";

/** Saves still on their way to the database, by ref, resolving to the row's id. */
const inflight = new Map<string, Promise<string | null>>();

function newRef(): string {
  return crypto.randomUUID();
}

function refOf(localId: string): string {
  return localId.slice("local-".length);
}

function localRow(opts: {
  ref: string;
  familyId: string;
  type: string;
  kidId: string | null;
  startedAt: string;
  endedAt?: string | null;
  payload?: Record<string, Json>;
  note?: string | null;
}): BabyEvent {
  const now = new Date().toISOString();
  return {
    id: `local-${opts.ref}`,
    client_ref: opts.ref,
    family_id: opts.familyId,
    kid_id: opts.kidId,
    event_type: opts.type,
    started_at: opts.startedAt,
    ended_at: opts.endedAt ?? null,
    payload: (opts.payload ?? {}) as Json,
    note: opts.note ?? null,
    source: "app",
    written_by: "app",
    logged_by_user_id: null,
    created_at: now,
  };
}

/**
 * Send one new row with fn_baby_log, or keep it for later if there is no signal.
 * Shared by logPoint and logCompleted.
 */
async function sendLog(opts: {
  familyId: string;
  type: string;
  kidId: string | null;
  payload?: Record<string, Json>;
  at: string;
  explicitAt: boolean;
  note?: string | null;
  endedAt?: string | null;
}): Promise<WriteResult> {
  const ref = newRef();
  const show = {
    kind: "add" as const,
    event: localRow({ ref, ...opts, startedAt: opts.at, endedAt: opts.endedAt ?? null }),
  };
  const settle = applyLocal(opts.familyId, show);
  let resolveId: (id: string | null) => void = () => {};
  inflight.set(ref, new Promise((r) => (resolveId = r)));
  try {
    const supabase = createClient();
    const res = await supabase.rpc("fn_baby_log", {
      p_family_id: opts.familyId,
      p_event_type: opts.type,
      // The generated RPC types take undefined, not null, for an absent kid.
      p_kid_id: opts.kidId ?? undefined,
      ...(opts.payload ? { p_payload: opts.payload as never } : {}),
      // A queued save must keep the time of the tap, not the time it was sent.
      ...(opts.explicitAt ? { p_at: opts.at } : {}),
      ...(opts.note ? { p_note: opts.note } : {}),
      p_client_ref: ref,
    });
    if (res.error && isNetworkFailure(res)) {
      enqueue(
        {
          kind: "log",
          familyId: opts.familyId,
          ref,
          type: opts.type,
          kidId: opts.kidId,
          payload: opts.payload ?? null,
          at: opts.at,
          note: opts.note ?? null,
          endedAt: opts.endedAt ?? null,
          show,
        },
        settle
      );
      resolveId(null);
      return { ok: true, id: null, queued: true };
    }
    if (res.error) {
      settle(false);
      resolveId(null);
      return { ok: false, message: FAILED };
    }
    const id = typeof res.data === "string" ? res.data : null;
    if (id && opts.endedAt) {
      // Closed through the same correction path everything else uses, so the
      // table is never written to directly from a browser.
      const closed = await supabase.rpc("fn_baby_update", { p_id: id, p_ended_at: opts.endedAt });
      if (closed.error && isNetworkFailure(closed)) {
        // The start is in; the end waits. Same ref, so re-sending is harmless.
        enqueue({ kind: "log", familyId: opts.familyId, ref, type: opts.type, kidId: opts.kidId, payload: opts.payload ?? null, at: opts.at, note: opts.note ?? null, endedAt: opts.endedAt, show }, settle);
        resolveId(id);
        return { ok: true, id, queued: true };
      }
      settle(true);
      resolveId(id);
      if (closed.error) return { ok: false, message: "Saved the start, but couldn't set the end time. Fix it in today's list." };
      return { ok: true, id };
    }
    settle(true);
    resolveId(id);
    return { ok: true, id };
  } finally {
    inflight.delete(ref);
  }
}

/** A point event: diaper, growth. Logged and finished in the same instant. */
export async function logPoint(opts: {
  familyId: string;
  type: string;
  kidId: string | null;
  payload?: Record<string, Json>;
  at?: string | null;
  note?: string | null;
}): Promise<WriteResult> {
  return sendLog({ ...opts, at: opts.at ?? new Date().toISOString(), explicitAt: true });
}

/**
 * The server id of a row shown on screen. For a row still on its way, waits for
 * its save; null if it is waiting for signal (then use its ref).
 */
async function serverId(id: string): Promise<{ id: string } | { ref: string } | null> {
  if (!isLocalId(id)) return { id };
  const ref = refOf(id);
  const known = serverIdFor(ref);
  if (known) return { id: known };
  if (isQueued(ref)) return { ref };
  const pending = inflight.get(ref);
  if (pending) {
    const got = await pending;
    if (got) return { id: got };
    if (isQueued(ref)) return { ref };
  }
  return null;
}

/** A timer: feed, sleep, pump, contraction. Starts if stopped, stops if running. */
export async function toggleTimer(opts: {
  familyId: string;
  type: string;
  kidId?: string | null;
  payload?: Record<string, Json>;
  at?: string | null;
}): Promise<WriteResult> {
  // The same decision fn_baby_toggle makes, made here first so the timer
  // starts or stops on screen at the tap. If the guess is wrong (someone else
  // stopped it a second ago), the re-read after the write corrects it.
  const running = openRowFor(opts.familyId, opts.type, opts.kidId ?? null);
  const at = opts.at ?? new Date().toISOString();

  // Stopping a timer the database doesn't have yet (started without signal, or
  // a moment ago): fn_baby_toggle can't see it and would start a second one, so
  // it is closed by its own id instead, in order behind its start.
  if (running && isLocalId(running.id)) {
    return updateEvent({ id: running.id, endedAt: at });
  }

  const ref = newRef();
  const show = running
    ? { kind: "patch" as const, target: running.id, fields: { ended_at: at } }
    : {
        kind: "add" as const,
        event: localRow({ ref, familyId: opts.familyId, type: opts.type, kidId: opts.kidId ?? null, startedAt: at, payload: opts.payload }),
      };
  const settle = applyLocal(opts.familyId, show);
  const supabase = createClient();
  const res = await supabase.rpc("fn_baby_toggle", {
    p_family_id: opts.familyId,
    p_event_type: opts.type,
    // Contractions pass no kid at all: baby_events allows a null kid_id only for
    // that type, which is what lets the timer work before the baby exists.
    ...(opts.kidId ? { p_kid_id: opts.kidId } : {}),
    ...(opts.payload ? { p_payload: opts.payload as never } : {}),
    ...(opts.at ? { p_at: opts.at } : {}),
    p_client_ref: ref,
  });
  if (res.error && isNetworkFailure(res)) {
    // Kept as what the tap meant on screen: a start at the tap time, or a stop
    // of that row at the tap time. Both are safe to send twice.
    if (running) {
      enqueue({ kind: "update", familyId: opts.familyId, target: { id: running.id }, fields: { endedAt: at }, show }, settle);
    } else {
      enqueue(
        { kind: "log", familyId: opts.familyId, ref, type: opts.type, kidId: opts.kidId ?? null, payload: opts.payload ?? null, at, note: null, endedAt: null, show },
        settle
      );
    }
    return { ok: true, id: null, state: running ? "stopped" : "started", queued: true };
  }
  settle(!res.error);
  if (res.error) return { ok: false, message: FAILED };
  // fn_baby_toggle returns TABLE(id, event_type, started_at, ended_at, state),
  // so PostgREST hands back an array of rows rather than a scalar. `state` says
  // which way it went, which is the only way to know whether a tap started or
  // stopped something without re-reading the row.
  const row = Array.isArray(res.data) ? (res.data[0] as { id?: string; state?: string } | undefined) : null;
  return { ok: true, id: row?.id ?? null, state: row?.state };
}

/**
 * Something that already finished — the manual-entry path.
 *
 * Two steps, because no RPC takes both ends: create the row at its real start,
 * then close it. The window between them is one round trip during which the row
 * looks like a running timer, which is why the failure is reported rather than
 * swallowed — a half-written entry that claims to be running is worse than none,
 * and the person needs to know to fix it.
 */
export async function logCompleted(opts: {
  familyId: string;
  type: string;
  kidId: string | null;
  startIso: string;
  endIso: string;
  payload?: Record<string, Json>;
  note?: string | null;
}): Promise<WriteResult> {
  return sendLog({
    familyId: opts.familyId,
    type: opts.type,
    kidId: opts.kidId,
    payload: opts.payload,
    note: opts.note,
    at: opts.startIso,
    explicitAt: true,
    endedAt: opts.endIso,
  });
}

/**
 * A correction to an event that already exists.
 *
 * Every edit in the lane goes through here, and here goes through
 * `fn_baby_update` rather than a table UPDATE: the function is SECURITY INVOKER
 * with a pinned search_path, so RLS decides who may fix what, exactly as it
 * decides who may read it.
 *
 * Omitting a field means LEAVE IT ALONE — which is what lets a running timer
 * have its start corrected without being stopped. A note is the one field that
 * can also be erased, by passing an empty string.
 */
export async function updateEvent(opts: {
  id: string;
  startedAt?: string;
  endedAt?: string;
  // FeedPayload is spelled out rather than widened away: it is a real shape with
  // ordered segments, and losing it here would make a typo in `segments` a
  // runtime discovery. Everything else the lane stores is loose by design.
  payload?: Record<string, Json> | FeedPayload;
  note?: string;
}): Promise<WriteResult> {
  const familyId = familyOfEvent(opts.id);
  const fields: Partial<BabyEvent> = {};
  if (opts.startedAt) fields.started_at = opts.startedAt;
  if (opts.endedAt) fields.ended_at = opts.endedAt;
  if (opts.payload) fields.payload = opts.payload as Json;
  if (opts.note !== undefined) fields.note = opts.note === "" ? null : opts.note;
  const show = { kind: "patch" as const, target: opts.id, fields };
  const settle = familyId ? applyLocal(familyId, show) : () => {};

  const outboxFields = {
    ...(opts.startedAt ? { startedAt: opts.startedAt } : {}),
    ...(opts.endedAt ? { endedAt: opts.endedAt } : {}),
    ...(opts.payload ? { payload: opts.payload as Json } : {}),
    ...(opts.note !== undefined ? { note: opts.note } : {}),
  };

  const target = await serverId(opts.id);
  if (!target) {
    settle(false);
    return { ok: false, message: "Couldn't save that change." };
  }
  if ("ref" in target) {
    // Its row is itself waiting for signal: this edit goes in line behind it.
    if (!familyId) return { ok: false, message: "Couldn't save that change." };
    enqueue({ kind: "update", familyId, target, fields: outboxFields, show }, settle);
    void flush();
    return { ok: true, id: null, queued: true };
  }

  const supabase = createClient();
  const res = await supabase.rpc("fn_baby_update", {
    p_id: target.id,
    ...(opts.startedAt ? { p_started_at: opts.startedAt } : {}),
    ...(opts.endedAt ? { p_ended_at: opts.endedAt } : {}),
    // FeedPayload is JSON-shaped in every field, but an interface without an
    // index signature is not assignable to Json, so the conversion is spelled
    // out once here rather than as `as never` at each call site.
    ...(opts.payload ? { p_payload: opts.payload as Json } : {}),
    // Compared against undefined, not truthiness: "" is the value that clears it.
    ...(opts.note !== undefined ? { p_note: opts.note } : {}),
  });

  if (res.error && isNetworkFailure(res) && familyId) {
    enqueue({ kind: "update", familyId, target, fields: outboxFields, show }, settle);
    return { ok: true, id: target.id, queued: true };
  }
  settle(!res.error);
  if (res.error) {
    // 23514 is baby_events_interval_sane — an end before a start.
    return {
      ok: false,
      message: res.error.message.includes("interval_sane")
        ? "That would end before it starts."
        : "Couldn't save that change.",
    };
  }
  return { ok: true, id: target.id };
}

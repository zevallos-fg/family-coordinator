import { createClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";
import type { FeedPayload } from "./nursing";
import type { BabyEvent } from "./events";
import { applyLocal, familyOfEvent, openRowFor, tempId } from "./laneStore";

/**
 * The three ways a baby event gets written, in one place.
 *
 * Which RPC applies is a property of the event type, not of the screen, and
 * getting it wrong is quiet: `fn_baby_toggle` finds the open row of a type and
 * closes it, so pointing it at a diaper would "stop" one logged an hour ago,
 * while `fn_baby_log` never sets ended_at, so using it for a sleep would leave a
 * timer that can never be stopped.
 */

export type WriteResult =
  | { ok: true; id: string | null; state?: "started" | "stopped" | string }
  | { ok: false; message: string };

const FAILED = "That didn't save. Tap again?";

/**
 * Every write below shows itself on screen before the database answers (see
 * laneStore.ts), and takes itself back if the database says no. `local: false`
 * is for a write another helper already showed.
 */
function localRow(opts: {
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
    id: tempId(),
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

/** A point event: diaper, growth. Logged and finished in the same instant. */
export async function logPoint(opts: {
  familyId: string;
  type: string;
  kidId: string | null;
  payload?: Record<string, Json>;
  at?: string | null;
  note?: string | null;
  local?: boolean;
}): Promise<WriteResult> {
  const settle =
    opts.local === false
      ? null
      : applyLocal(opts.familyId, {
          kind: "add",
          event: localRow({
            familyId: opts.familyId,
            type: opts.type,
            kidId: opts.kidId,
            startedAt: opts.at ?? new Date().toISOString(),
            payload: opts.payload,
            note: opts.note,
          }),
        });
  const supabase = createClient();
  const { data, error } = await supabase.rpc("fn_baby_log", {
    p_family_id: opts.familyId,
    p_event_type: opts.type,
    // The generated RPC types take undefined, not null, for an absent kid.
    p_kid_id: opts.kidId ?? undefined,
    ...(opts.payload ? { p_payload: opts.payload as never } : {}),
    ...(opts.at ? { p_at: opts.at } : {}),
    ...(opts.note ? { p_note: opts.note } : {}),
  });
  settle?.(!error);
  if (error) return { ok: false, message: FAILED };
  return { ok: true, id: typeof data === "string" ? data : null };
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
  const settle = running
    ? applyLocal(opts.familyId, { kind: "patch", target: running.id, fields: { ended_at: at } })
    : applyLocal(opts.familyId, {
        kind: "add",
        event: localRow({ familyId: opts.familyId, type: opts.type, kidId: opts.kidId ?? null, startedAt: at, payload: opts.payload }),
      });
  const supabase = createClient();
  const { data, error } = await supabase.rpc("fn_baby_toggle", {
    p_family_id: opts.familyId,
    p_event_type: opts.type,
    // Contractions pass no kid at all: baby_events allows a null kid_id only for
    // that type, which is what lets the timer work before the baby exists.
    ...(opts.kidId ? { p_kid_id: opts.kidId } : {}),
    ...(opts.payload ? { p_payload: opts.payload as never } : {}),
    ...(opts.at ? { p_at: opts.at } : {}),
  });
  settle(!error);
  if (error) return { ok: false, message: FAILED };
  // fn_baby_toggle returns TABLE(id, event_type, started_at, ended_at, state),
  // so PostgREST hands back an array of rows rather than a scalar. `state` says
  // which way it went, which is the only way to know whether a tap started or
  // stopped something without re-reading the row.
  const row = Array.isArray(data) ? (data[0] as { id?: string; state?: string } | undefined) : null;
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
  // Shown once, already finished; the two writes underneath stay off screen.
  const settle = applyLocal(opts.familyId, {
    kind: "add",
    event: localRow({
      familyId: opts.familyId,
      type: opts.type,
      kidId: opts.kidId,
      startedAt: opts.startIso,
      endedAt: opts.endIso,
      payload: opts.payload,
      note: opts.note,
    }),
  });
  const created = await logPoint({
    familyId: opts.familyId,
    type: opts.type,
    kidId: opts.kidId,
    payload: opts.payload,
    at: opts.startIso,
    note: opts.note,
    local: false,
  });
  if (!created.ok) {
    settle(false);
    return created;
  }
  if (!created.id) {
    // The start row exists on the server; keep showing it (the re-read will).
    settle(true);
    return { ok: false, message: "Saved the start but couldn't read the row back to close it." };
  }

  // Closed through the same correction path everything else uses, so the table
  // is never written to directly from a browser.
  const closed = await updateEvent({ id: created.id, endedAt: opts.endIso, local: false });
  // Either way the server now holds a row; the re-read shows what it really is.
  settle(true);
  if (!closed.ok) {
    return {
      ok: false,
      message: "Saved the start, but couldn't set the end time. Fix it in today's list.",
    };
  }
  return { ok: true, id: created.id };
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
  local?: boolean;
}): Promise<WriteResult> {
  const familyId = opts.local === false ? null : familyOfEvent(opts.id);
  const fields: Partial<BabyEvent> = {};
  if (opts.startedAt) fields.started_at = opts.startedAt;
  if (opts.endedAt) fields.ended_at = opts.endedAt;
  if (opts.payload) fields.payload = opts.payload as Json;
  if (opts.note !== undefined) fields.note = opts.note === "" ? null : opts.note;
  const settle = familyId ? applyLocal(familyId, { kind: "patch", target: opts.id, fields }) : null;
  const supabase = createClient();
  const { error } = await supabase.rpc("fn_baby_update", {
    p_id: opts.id,
    ...(opts.startedAt ? { p_started_at: opts.startedAt } : {}),
    ...(opts.endedAt ? { p_ended_at: opts.endedAt } : {}),
    // FeedPayload is JSON-shaped in every field, but an interface without an
    // index signature is not assignable to Json, so the conversion is spelled
    // out once here rather than as `as never` at each call site.
    ...(opts.payload ? { p_payload: opts.payload as Json } : {}),
    // Compared against undefined, not truthiness: "" is the value that clears it.
    ...(opts.note !== undefined ? { p_note: opts.note } : {}),
  });

  settle?.(!error);
  if (error) {
    // 23514 is baby_events_interval_sane — an end before a start.
    return {
      ok: false,
      message: error.message.includes("interval_sane")
        ? "That would end before it starts."
        : "Couldn't save that change.",
    };
  }
  return { ok: true, id: opts.id };
}

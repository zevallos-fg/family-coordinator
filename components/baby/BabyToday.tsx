"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { Json } from "@/lib/supabase/database.types";
import { deleteWithUndo } from "@/lib/undo";
import { updateEvent } from "@/lib/baby/write";
import { trueSleepPayload, workedAnswer } from "@/lib/baby/settle";
import {
  EVENT_LABEL,
  type BabyEvent,
  visibleChipGroups,
} from "@/lib/baby/events";
import { formatDuration, formatTimeOfDay } from "@/lib/baby/format";
import { eventDurationSeconds } from "@/lib/baby/nursing";

interface Props {
  events: BabyEvent[];
  /** Refetch from the server once a write settles. */
  onChanged: () => void;
}

/**
 * Everything logged today, and the only place details are ever asked for.
 *
 * The tiles above take a tap and ask nothing. This is where a tap becomes "left
 * side, 12 minutes" — afterwards, when there is a free hand, or never. A row that
 * is never opened is still a complete, useful record of when it happened.
 */
export function BabyToday({ events, onChanged }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (events.length === 0) {
    return (
      <section className="space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-wide text-stone-400">
          Last 24 hours
        </h3>
        <p className="text-xs text-stone-400">Nothing logged in the last 24 hours.</p>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <h3 className="text-xs font-medium uppercase tracking-wide text-stone-400">
        Last 24 hours
      </h3>
      <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
        {events.map((e) => (
          <EventRow
            key={e.id}
            event={e}
            expanded={expandedId === e.id}
            onToggleExpand={() =>
              setExpandedId((current) => (current === e.id ? null : e.id))
            }
            onChanged={onChanged}
          />
        ))}
      </ul>
    </section>
  );
}

function EventRow({
  event,
  expanded,
  onToggleExpand,
  onChanged,
}: {
  event: BabyEvent;
  expanded: boolean;
  onToggleExpand: () => void;
  onChanged: () => void;
}) {
  const [note, setNote] = useState(event.note ?? "");
  const [saving, setSaving] = useState(false);

  const payload = (event.event_type === "sleep" ? trueSleepPayload(event.payload as Record<string, Json> | null) : (event.payload ?? {})) as Record<string, Json>;
  const running =
    event.ended_at === null && !["diaper", "growth", "medicine"].includes(event.event_type);

  // A breast feed is Left + Right, not end − start; everything else is unchanged.
  const durationSeconds = eventDurationSeconds(event);

  /**
   * Corrections go through fn_baby_update, never a table UPDATE — the same path
   * the per-type pages use, so the dashboard and the pages cannot disagree about
   * who is allowed to fix what.
   */
  async function save(patch: { note?: string; payload?: Record<string, Json> }) {
    setSaving(true);
    const result = await updateEvent({
      id: event.id,
      // The chips send one key at a time, so the merge happens here; the function
      // replaces rather than merges, which is what makes a chip clearable.
      ...(patch.payload !== undefined ? { payload: { ...payload, ...patch.payload } } : {}),
      // "" is meaningful: it is how a note is erased.
      ...(patch.note !== undefined ? { note: patch.note } : {}),
    });
    setSaving(false);

    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    onChanged();
  }

  async function remove() {
    await deleteWithUndo({
      table: "baby_events",
      ids: [event.id],
      message: `${EVENT_LABEL[event.event_type] ?? "Entry"} removed`,
      // The list is server-derived, so both directions are just a refetch.
      onShow: onChanged,
      onHide: onChanged,
      onSettled: onChanged,
    });
  }

  // Only the groups whose question still makes sense given what is answered.
  const visibleGroups = visibleChipGroups(event.event_type, payload);
  // The collapsed row shows the first answered chip, which is the headline detail.
  const summaryChip = visibleGroups
    .map((g) => payload[g.key])
    .find((v): v is string => typeof v === "string" && v.length > 0);

  return (
    <li>
      <button
        type="button"
        onClick={onToggleExpand}
        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left active:bg-stone-50"
      >
        <span className="min-w-0">
          <span className="text-sm text-stone-800">
            {EVENT_LABEL[event.event_type] ?? event.event_type}
          </span>
          {summaryChip && (
            <span className="ml-2 rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
              {summaryChip}
            </span>
          )}
          {event.note && (
            <span className="ml-2 truncate text-xs text-stone-400">{event.note}</span>
          )}
        </span>
        <span className="shrink-0 text-xs text-stone-400">
          {formatTimeOfDay(event.started_at)}
          {running
            ? " · running"
            : durationSeconds !== null
              ? ` · ${formatDuration(durationSeconds)}`
              : ""}
        </span>
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-stone-100 bg-stone-50 px-3 py-3">
          {visibleGroups.map((group) => {
            const current = payload[group.key] as string | undefined;
            return (
              <div key={group.key} className="space-y-1">
                <p className="text-[11px] uppercase tracking-wide text-stone-400">
                  {group.label}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {group.options.map((option) => (
                    <button
                      key={option}
                      type="button"
                      disabled={saving}
                      data-testid={`chip-${group.key}-${option}`}
                      onClick={() =>
                        // Tapping the answer again clears it. Nothing here is
                        // required, and a wrong chip must be as cheap to undo as
                        // it was to set.
                        save({ payload: group.key === "worked" ? workedAnswer(current === option ? null : option) : { [group.key]: current === option ? null : option } })
                      }
                      className={`rounded-full px-3 py-1 text-xs disabled:opacity-50 ${
                        current === option
                          ? "bg-stone-800 text-white"
                          : "bg-white text-stone-600 ring-1 ring-stone-200"
                      }`}
                    >
                      {group.optionLabels?.[option] ?? option}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          <div className="flex gap-2">
            <input
              value={note}
              onChange={(ev) => setNote(ev.target.value)}
              placeholder="Note"
              className="flex-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-sm text-stone-800 placeholder-stone-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
            <button
              type="button"
              disabled={saving || note === (event.note ?? "")}
              onClick={() => save({ note })}
              className="rounded-lg bg-stone-800 px-3 py-1.5 text-xs text-white disabled:opacity-40"
            >
              Save
            </button>
          </div>

          <button
            type="button"
            onClick={remove}
            className="text-xs text-rose-600 underline underline-offset-2"
          >
            Remove
          </button>
        </div>
      )}
    </li>
  );
}

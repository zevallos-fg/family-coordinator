"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { updateEvent } from "@/lib/baby/write";
import { formatElapsed, formatTimeOfDay, secondsBetween } from "@/lib/baby/format";
import { SettleError, fmtMin } from "@/lib/baby/settle";
import { HELP_METHODS, clockInSleep, helpLabel, helpOf, openHelp, putHelp, removeHelp, type Help } from "@/lib/baby/help";
import type { BabyEvent } from "@/lib/baby/events";
import type { Json } from "@/lib/supabase/database.types";

function useSaveHelp(event: BabyEvent, onChanged: () => void | Promise<void>) {
  const [busy, setBusy] = useState(false);
  const sleep = { startedAt: event.started_at, endedAt: event.ended_at };
  async function save(change: (current: Help[]) => Help[]): Promise<boolean> {
    if (busy) return false;
    let help: Help[];
    try {
      help = change(helpOf(event.payload));
    } catch (e) {
      toast.error(e instanceof SettleError ? e.message : "Check the time.");
      return false;
    }
    setBusy(true);
    const payload = { ...((event.payload ?? {}) as Record<string, Json>), help: help as unknown as Json };
    const result = await updateEvent({ id: event.id, payload });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    await onChanged();
    return true;
  }
  return { save, busy, sleep };
}

const big = "w-full rounded-2xl px-4 text-lg font-medium disabled:opacity-50 min-h-16";
const chip = (on: boolean) => `min-h-11 rounded-full px-4 text-sm disabled:opacity-50 ${on ? "bg-violet-600 text-white" : "bg-white text-stone-700 ring-1 ring-stone-200"}`;

/**
 * While a sleep is running: one tap says "they needed help now", one says what
 * was done, one says "back asleep". The sleep itself keeps running throughout.
 */
export function NightHelp({ event, onChanged }: { event: BabyEvent; onChanged: () => void | Promise<void> }) {
  const { save, busy, sleep } = useSaveHelp(event, onChanged);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const current = openHelp(helpOf(event.payload), nowMs);
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), current ? 1000 : 30_000);
    return () => clearInterval(id);
  }, [current]);

  const now = () => new Date().toISOString();

  return (
    <section className="space-y-3" data-testid="night-help">
      {current === null ? (
        <button
          type="button"
          disabled={busy}
          data-testid="help-start"
          onClick={() => {
            setNowMs(Date.now());
            void save((h) => putHelp(h, { at: now(), end: null, did: null }, sleep, Date.now()));
          }}
          className={`${big} bg-violet-600 text-white`}
        >
          I helped them
        </button>
      ) : (
        <div className="space-y-3 rounded-2xl border-2 border-violet-600 bg-white p-3" data-testid="help-open">
          <p className="text-center text-sm text-stone-600">
            Helping since {formatTimeOfDay(current.at)} · <span className="tabular-nums">{formatElapsed(secondsBetween(current.at, nowMs) ?? 0)}</span>
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {HELP_METHODS.map((m) => (
              <button
                key={m}
                type="button"
                disabled={busy}
                aria-pressed={current.did === m}
                data-testid={`help-did-${m}`}
                onClick={() => void save((h) => putHelp(h, { ...current, did: current.did === m ? null : m }, sleep, Date.now(), current.at))}
                className={chip(current.did === m)}
              >
                {helpLabel(m)}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy}
            data-testid="help-end"
            onClick={() => void save((h) => putHelp(h, { ...current, end: now() }, sleep, Date.now(), current.at))}
            className={`${big} bg-violet-600 text-white`}
          >
            Back asleep
          </button>
        </div>
      )}
      <HelpList event={event} onChanged={onChanged} />
    </section>
  );
}

/** Every help in one sleep: fix it, remove it, or add one that was missed. */
export function HelpList({ event, onChanged }: { event: BabyEvent; onChanged: () => void | Promise<void> }) {
  const { save, busy, sleep } = useSaveHelp(event, onChanged);
  const help = helpOf(event.payload);
  /** The `at` of the one being edited, "new" for one being added, or null. */
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div className="space-y-2" data-testid="help-list">
      {help.length > 0 && (
        <ul className="space-y-1">
          {help.map((h) =>
            editing === h.at ? (
              <li key={h.at}>
                <HelpForm
                  initial={h}
                  busy={busy}
                  onCancel={() => setEditing(null)}
                  onRemove={() => void save((x) => removeHelp(x, h.at)).then((ok) => ok && setEditing(null))}
                  onSave={(v) => void save((x) => putHelp(x, resolve(v, sleep, h), sleep, Date.now(), h.at)).then((ok) => ok && setEditing(null))}
                />
              </li>
            ) : (
              <li key={h.at}>
                <button
                  type="button"
                  onClick={() => setEditing(h.at)}
                  data-testid="help-row"
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-white px-3 text-left text-sm text-stone-700 ring-1 ring-stone-200"
                >
                  <span>
                    {formatTimeOfDay(h.at)} · {helpLabel(h.did)}
                  </span>
                  <span className="text-xs text-stone-500">
                    {h.end ? `back asleep in ${fmtMin(Math.round((Date.parse(h.end) - Date.parse(h.at)) / 60_000))}` : "end not recorded"}
                  </span>
                </button>
              </li>
            )
          )}
        </ul>
      )}
      {editing === "new" ? (
        <HelpForm
          initial={null}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(v) => void save((x) => putHelp(x, resolve(v, sleep, null), sleep, Date.now())).then((ok) => ok && setEditing(null))}
        />
      ) : (
        <button type="button" onClick={() => setEditing("new")} data-testid="help-add" className="min-h-11 text-xs text-violet-600">
          + Add help you gave earlier
        </button>
      )}
    </div>
  );
}

type FormValue = { from: string; to: string; did: string | null };

/** Clock times to moments in this sleep. An untouched time keeps its seconds. */
function resolve(v: FormValue, sleep: { startedAt: string; endedAt: string | null }, was: Help | null): Help {
  const pick = (typed: string, old: string | null) => {
    if (old && hhmm(old) === typed) return old;
    const iso = clockInSleep(typed, sleep, Date.now());
    if (!iso) throw new SettleError("that time is outside this sleep");
    return iso;
  };
  if (!v.from) throw new SettleError("when did they need help?");
  return { at: pick(v.from, was?.at ?? null), end: v.to ? pick(v.to, was?.end ?? null) : null, did: v.did };
}

function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function HelpForm({
  initial,
  busy,
  onSave,
  onCancel,
  onRemove,
}: {
  initial: Help | null;
  busy: boolean;
  onSave: (v: FormValue) => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const [from, setFrom] = useState(initial ? hhmm(initial.at) : "");
  const [to, setTo] = useState(initial?.end ? hhmm(initial.end) : "");
  const [did, setDid] = useState<string | null>(initial?.did ?? null);
  const field = "rounded-lg border border-stone-200 bg-white px-2 py-2 text-sm text-stone-800";
  return (
    <div className="space-y-3 rounded-xl bg-white p-3 ring-1 ring-stone-200" data-testid="help-form">
      <div className="flex flex-wrap gap-4 text-xs text-stone-500">
        <label className="space-y-1">
          <span className="block">Needed help at</span>
          <input type="time" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="help-from" className={field} />
        </label>
        <label className="space-y-1">
          <span className="block">Back asleep (blank if unsure)</span>
          <input type="time" value={to} onChange={(e) => setTo(e.target.value)} data-testid="help-to" className={field} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {HELP_METHODS.map((m) => (
          <button key={m} type="button" aria-pressed={did === m} data-testid={`help-form-${m}`} onClick={() => setDid(did === m ? null : m)} className={chip(did === m)}>
            {helpLabel(m)}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-4">
        <button type="button" disabled={busy} data-testid="help-save" onClick={() => onSave({ from, to, did })} className="min-h-11 rounded-xl bg-violet-600 px-5 text-sm text-white disabled:opacity-50">
          Save
        </button>
        <button type="button" onClick={onCancel} className="min-h-11 text-sm text-stone-500">
          Cancel
        </button>
        {onRemove && (
          <button type="button" disabled={busy} onClick={onRemove} data-testid="help-remove" className="ml-auto min-h-11 text-sm text-rose-600">
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

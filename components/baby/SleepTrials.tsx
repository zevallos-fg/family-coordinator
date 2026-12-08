"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { logPoint, updateEvent } from "@/lib/baby/write";
import { APPLIES_TO, SettleError, appliesLabel, notePayload, trialPayload, trialsFrom, type SleepNote, type Trial } from "@/lib/baby/settle";
import type { Json } from "@/lib/supabase/database.types";

const field =
  "w-full rounded-lg border border-stone-200 bg-white px-3 py-2.5 text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-violet-600";
const chip = (on: boolean) => `rounded-full px-3 py-1.5 text-xs ${on ? "bg-violet-600 text-white" : "bg-stone-100 text-stone-700"}`;
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Trials and notes for one child: note rows with kind 'trial' or 'sleep_note'. */
export function useSleepTrials(kidId: string | null) {
  const [state, setState] = useState<{ key: string; trials: Trial[]; notes: SleepNote[]; failed: boolean } | null>(null);
  const [version, setVersion] = useState(0);
  const key = `${kidId}:${version}`;
  useEffect(() => {
    if (!kidId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await createClient()
        .from("baby_events")
        .select("id, event_type, started_at, ended_at, payload")
        .eq("kid_id", kidId)
        .eq("event_type", "note")
        .in("payload->>kind", ["trial", "sleep_note"])
        .order("started_at", { ascending: false })
        .limit(500);
      if (cancelled) return;
      const { trials, notes } = trialsFrom((data ?? []) as never);
      setState({ key, trials, notes, failed: !!error });
    })();
    return () => {
      cancelled = true;
    };
  }, [kidId, key]);
  const refresh = useCallback(async () => setVersion((v) => v + 1), []);
  // Keep showing the last list while a refresh loads, so the card doesn't blink.
  const ready = state !== null && state.key.startsWith(`${kidId}:`);
  return { trials: ready ? state.trials : [], notes: ready ? state.notes : [], failed: ready ? state.failed : false, refresh };
}

/**
 * "What we're trying": one line per thing they decided to try (crib for the
 * first nap, swaddle, put down asleep…), and a running notebook. The patterns
 * page compares each trial's sleeps with the week before it started.
 */
export function SleepTrials({ familyId, kidId }: { familyId: string; kidId: string | null }) {
  const { trials, notes, failed, refresh } = useSleepTrials(kidId);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [applies, setApplies] = useState("nap1");
  const [details, setDetails] = useState("");
  const [startOn, setStartOn] = useState(today);
  const [note, setNote] = useState("");
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const active = trials.filter((t) => t.end === null);
  const titleOf = (id: string | null) => trials.find((t) => t.id === id)?.title ?? null;

  async function addTrial() {
    if (!kidId) return;
    let payload: Record<string, Json>;
    try {
      payload = trialPayload({ title, appliesTo: applies, details });
    } catch (e) {
      toast.error(e instanceof SettleError ? e.message : "Check the details.");
      return;
    }
    const [y, m, d] = startOn.split("-").map(Number);
    const at = new Date(y, (m ?? 1) - 1, d ?? 1).toISOString();
    setBusy(true);
    const r = await logPoint({ familyId, type: "note", kidId, payload, at, note: payload.title as string });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    setTitle("");
    setDetails("");
    setAdding(false);
    setNoteFor(r.id);
    await refresh();
  }

  async function stopTrial(t: Trial) {
    const r = await updateEvent({ id: t.id, endedAt: new Date().toISOString() });
    if (!r.ok) toast.error(r.message);
    else {
      toast(`Stopped: ${t.title}`);
      await refresh();
    }
  }

  async function addNote() {
    if (!kidId) return;
    let payload: Record<string, Json>;
    try {
      payload = notePayload({ text: note, trialId: noteFor });
    } catch (e) {
      toast.error(e instanceof SettleError ? e.message : "Write something first.");
      return;
    }
    setBusy(true);
    const r = await logPoint({ familyId, type: "note", kidId, payload, note: payload.text as string });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message);
      return;
    }
    setNote("");
    await refresh();
  }

  async function removeNote(id: string) {
    const { error } = await createClient().rpc("fn_soft_delete", { p_table: "baby_events", p_row_id: id });
    if (error) toast.error("Couldn't remove it.");
    else await refresh();
  }

  return (
    <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4" data-testid="sleep-trials">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-stone-800">What we&apos;re trying</h2>
        <Link href="/baby/sleep/patterns" className="text-xs text-violet-600">
          Is it helping? →
        </Link>
      </div>
      {failed && <p className="text-xs text-rose-700">Couldn&apos;t load trials. Reload to try again.</p>}

      {active.length === 0 && !adding && <p className="text-xs text-stone-500">Nothing yet. Add what you&apos;re testing, like “crib for the first nap”.</p>}
      <ul className="space-y-2">
        {active.map((t) => (
          <li key={t.id} className="rounded-xl bg-stone-100 px-3 py-2" data-testid={`trial-${t.id}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm text-stone-800">{t.title}</p>
                <p className="text-[11px] text-stone-500">
                  Since {day(t.start)} · {appliesLabel(t.appliesTo)}
                </p>
                {t.details && <p className="mt-0.5 text-xs text-stone-600">{t.details}</p>}
              </div>
              <button type="button" onClick={() => void stopTrial(t)} className="shrink-0 text-xs text-stone-500" data-testid="trial-stop">
                Stop
              </button>
            </div>
          </li>
        ))}
      </ul>

      {adding ? (
        <div className="space-y-2 rounded-xl bg-stone-100 p-3" data-testid="trial-form">
          <input className={field} placeholder="What are you trying? e.g. Crib for the first nap" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus data-testid="trial-title" />
          <div className="flex flex-wrap gap-1.5">
            {APPLIES_TO.map((a) => (
              <button key={a.value} type="button" onClick={() => setApplies(a.value)} aria-pressed={applies === a.value} className={chip(applies === a.value)}>
                {a.label}
              </button>
            ))}
          </div>
          <input className={field} placeholder="How (optional): swaddled, put down asleep" value={details} onChange={(e) => setDetails(e.target.value)} />
          <label className="flex items-center gap-2 text-xs text-stone-600">
            Starting
            <input type="date" className={`${field} w-auto`} value={startOn} onChange={(e) => setStartOn(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => void addTrial()} disabled={busy} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm text-white disabled:opacity-50" data-testid="trial-save">
              Start trying it
            </button>
            <button type="button" onClick={() => setAdding(false)} className="px-3 text-sm text-stone-500">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="text-xs text-violet-600" data-testid="trial-add">
          + Try something new
        </button>
      )}

      <div className="space-y-2 border-t border-stone-100 pt-3">
        <textarea
          className={`${field} min-h-[64px]`}
          placeholder="Note… e.g. swaddled, put in the crib asleep for nap 1"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          data-testid="sleep-note"
        />
        {active.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {active.map((t) => (
              <button key={t.id} type="button" onClick={() => setNoteFor(noteFor === t.id ? null : t.id)} aria-pressed={noteFor === t.id} className={chip(noteFor === t.id)}>
                {t.title}
              </button>
            ))}
          </div>
        )}
        <button type="button" onClick={() => void addNote()} disabled={busy || !note.trim()} className="w-full rounded-lg bg-stone-800 py-2 text-sm text-white disabled:opacity-40" data-testid="sleep-note-save">
          Save note
        </button>
      </div>

      {notes.length > 0 && (
        <ul className="space-y-1.5" data-testid="sleep-notes">
          {notes.slice(0, 5).map((n) => (
            <li key={n.id} className="flex items-start justify-between gap-2 text-xs">
              <span className="min-w-0 text-stone-700">
                <span className="text-stone-500">{day(n.at)} · </span>
                {n.text}
                {titleOf(n.trialId) && <span className="text-stone-500"> — {titleOf(n.trialId)}</span>}
              </span>
              <button type="button" onClick={() => void removeNote(n.id)} className="shrink-0 p-0.5 text-stone-400" aria-label="Remove note">
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

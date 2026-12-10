"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveMoneyCallNotes } from "@/app/(app)/finance/actions";
import { Card, inputClass, primaryButton, secondaryButton } from "./parts";

export type PastCall = { slug: string; title: string; body: string };

/**
 * The weekly money call: one tap copies a prompt that has this week's numbers,
 * goals, last call and waiting questions; paste it into a Claude voice chat and
 * talk it through together. Claude saves the notes through the connector; the
 * box here saves them if it couldn't. Past calls stay readable below.
 */
export function WeeklyMoneyCall({
  prompt,
  calls,
  daysSince,
  openQuestions,
}: {
  prompt: string;
  calls: PastCall[];
  daysSince: number | null;
  openQuestions: number;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [showPrompt, setShowPrompt] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const due = daysSince === null || daysSince >= 7;

  async function start() {
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success("Call prompt copied. Open Claude, paste it, then tap the voice button.");
    } catch {
      setShowPrompt(true);
      toast.message("Couldn't copy on this device. Select the prompt below and copy it.");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const r = await saveMoneyCallNotes(notes);
    setSaving(false);
    if (!r.ok) {
      toast.error(r.error.userMessage);
      return;
    }
    setNotes("");
    setShowSave(false);
    toast.success("Call notes saved.");
    startTransition(() => router.refresh());
  }

  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between gap-2" data-testid="weekly-money-call">
        <h2 className="text-sm font-medium text-stone-800">Weekly money call</h2>
        <span className={`text-xs ${due ? "text-amber-700" : "text-stone-500"}`}>
          {daysSince === null ? "No call saved yet" : daysSince === 0 ? "Last call today" : `Last call ${daysSince} day${daysSince === 1 ? "" : "s"} ago`}
        </span>
      </div>
      <p className="mt-0.5 text-xs text-stone-500">
        You and Yenny, about 20 minutes, by voice with Claude. It brings this week&apos;s numbers, your goals, last call&apos;s
        commitments{openQuestions > 0 ? ` and the ${openQuestions} waiting question${openQuestions === 1 ? "" : "s"}` : ""}.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={start} className={primaryButton} data-testid="start-money-call">
          Copy the call prompt
        </button>
        <a href="https://claude.ai/new" target="_blank" rel="noreferrer" className={secondaryButton}>
          Open Claude
        </a>
      </div>
      <div className="mt-2 flex gap-3 text-xs">
        <button type="button" onClick={() => setShowPrompt((s) => !s)} className="text-stone-500 underline-offset-2 active:underline">
          {showPrompt ? "Hide prompt" : "Show prompt"}
        </button>
        <button type="button" onClick={() => setShowSave((s) => !s)} className="text-stone-500 underline-offset-2 active:underline">
          {showSave ? "Cancel" : "Save call notes"}
        </button>
      </div>

      {showPrompt && (
        <textarea readOnly value={prompt} rows={10} aria-label="Call prompt" className={`${inputClass} mt-2 font-mono text-xs`} />
      )}

      {showSave && (
        <form onSubmit={save} className="mt-2 space-y-2">
          <p className="text-xs text-stone-500">Only if Claude couldn&apos;t save them itself: paste the notes it wrote at the end of the call.</p>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={8}
            placeholder="Call notes"
            aria-label="Call notes"
            className={inputClass}
          />
          <button type="submit" disabled={saving || notes.trim().length < 10} className={primaryButton}>
            {saving ? "Saving…" : "Save notes"}
          </button>
        </form>
      )}

      {calls.length > 0 && (
        <div className="mt-4 border-t border-stone-100 pt-2">
          <p className="text-xs text-stone-500">Past calls</p>
          <ul className="divide-y divide-stone-100">
            {calls.map((c) => (
              <li key={c.slug} className="py-2">
                <details>
                  <summary className="cursor-pointer text-sm text-stone-700">{c.title}</summary>
                  <p className="mt-1 whitespace-pre-line text-sm text-stone-600">{c.body}</p>
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

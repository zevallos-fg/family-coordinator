"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { answerMoneyQuestion } from "@/app/(app)/finance/actions";
import { Card, inputClass, primaryButton, secondaryButton } from "./parts";

export type MoneyQuestion = { slug: string; title: string; body: string };

/**
 * The money agent's to-do list: questions only Fernando and Yenny can answer.
 * Answer one here, or leave it for the weekly call, which goes through them.
 */
export function MoneyQuestions({ questions }: { questions: MoneyQuestion[] }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const visible = questions.filter((q) => !done.has(q.slug));

  return (
    <Card className="p-4" >
      <div className="flex items-baseline justify-between gap-2" data-testid="money-questions">
        <h2 className="text-sm font-medium text-stone-800">Questions for you</h2>
        <span className="text-xs text-stone-500">{visible.length === 0 ? "All answered" : `${visible.length} waiting`}</span>
      </div>
      <p className="mt-0.5 text-xs text-stone-500">The money agent&apos;s to-do. Answer here, or save them for the weekly call.</p>
      {visible.length === 0 ? (
        <p className="mt-3 text-sm text-stone-500">Nothing waiting on you.</p>
      ) : (
        <ul className="mt-3 divide-y divide-stone-100">
          {visible.map((q) => (
            <QuestionRow key={q.slug} q={q} onDone={() => setDone((d) => new Set(d).add(q.slug))} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function QuestionRow({ q, onDone }: { q: MoneyQuestion; onDone: () => void }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const r = await answerMoneyQuestion(q.slug, answer);
    setSaving(false);
    if (!r.ok) {
      toast.error(r.error.userMessage);
      return;
    }
    onDone();
    toast.success("Answer saved. The money agent picks it up on the next run or call.");
    startTransition(() => router.refresh());
  }

  return (
    <li className="py-3" data-testid={`question-${q.slug}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full text-left">
        <p className="text-[15px] font-medium text-stone-800">{q.title}</p>
        {!open && q.body && <p className="mt-0.5 line-clamp-2 text-xs text-stone-500">{q.body}</p>}
      </button>
      {open && (
        <form onSubmit={save} className="mt-2 space-y-2">
          {q.body && <p className="whitespace-pre-line text-sm text-stone-600">{q.body}</p>}
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            rows={3}
            placeholder="Your answer"
            aria-label={`Answer: ${q.title}`}
            className={inputClass}
          />
          <div className="flex gap-2">
            <button type="submit" disabled={saving || answer.trim() === ""} className={primaryButton}>
              {saving ? "Saving…" : "Save answer"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={secondaryButton}>
              Later
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

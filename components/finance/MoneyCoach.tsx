"use client";

import { useState } from "react";
import Link from "next/link";
import { Card } from "./parts";
import { MoneyQuestions, type MoneyQuestion } from "./MoneyQuestions";
import { WeeklyMoneyCall, type PastCall } from "./WeeklyMoneyCall";

/**
 * The money coach: the agent's waiting questions and the weekly call, folded
 * into one line. It stays shut until it matters: it opens by itself only when
 * the weekly call is a week or more overdue, and otherwise shows a one-line
 * status to tap.
 */
export function MoneyCoach({
  questions,
  prompt,
  calls,
  daysSince,
  mode = "inline",
}: {
  questions: MoneyQuestion[];
  prompt: string;
  calls: PastCall[];
  daysSince: number | null;
  /** inline: one line that opens in place. link: one line to the coach page. page: everything, open. */
  mode?: "inline" | "link" | "page";
}) {
  const callDue = daysSince !== null && daysSince >= 7;
  const [open, setOpen] = useState(callDue || mode === "page");

  const parts: string[] = [];
  if (questions.length > 0) parts.push(`${questions.length} question${questions.length === 1 ? "" : "s"}`);
  parts.push(
    daysSince === null ? "no call yet" : daysSince === 0 ? "call today" : callDue ? "call due" : `call ${daysSince}d ago`
  );
  const attention = callDue || questions.length > 0;

  if (mode === "link") {
    return (
      <Link href="/finance/coach" className="block" data-testid="money-coach">
        <Card>
          <span className="flex w-full items-center justify-between gap-3 px-4 py-3">
            <span className="flex items-center gap-2">
              <span className="text-sm font-medium text-stone-800">Money coach</span>
              {attention && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-600" />}
            </span>
            <span className={`text-xs ${callDue ? "text-amber-700" : "text-stone-500"}`}>
              {parts.join(" · ")} <span className="text-stone-400">›</span>
            </span>
          </span>
        </Card>
      </Link>
    );
  }

  if (mode === "page") {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start [&>*]:min-w-0">
        <Card className="p-4">
          <WeeklyMoneyCall prompt={prompt} calls={calls} />
        </Card>
        <Card className="p-4">
          <MoneyQuestions questions={questions} />
        </Card>
      </div>
    );
  }

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="money-coach-panel"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left active:bg-stone-50"
        data-testid="money-coach"
      >
        <span className="flex items-center gap-2">
          <span aria-hidden className={`text-xs text-stone-400 transition-transform ${open ? "rotate-90" : ""}`}>
            ›
          </span>
          <span className="text-sm font-medium text-stone-800">Money coach</span>
          {attention && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-600" />}
        </span>
        <span className={`text-xs ${callDue ? "text-amber-700" : "text-stone-500"}`}>{parts.join(" · ")}</span>
      </button>
      {open && (
        <div id="money-coach-panel" className="space-y-4 border-t border-stone-100 px-4 pb-4 pt-3">
          <WeeklyMoneyCall prompt={prompt} calls={calls} />
          <MoneyQuestions questions={questions} />
        </div>
      )}
    </Card>
  );
}

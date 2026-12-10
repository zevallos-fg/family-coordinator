"use client";

import { useState } from "react";
import { formatCents } from "@/lib/finance/ui";
import type { IncomeSource, Leftover } from "@/lib/finance/leftover";
import { Card, FALLING_TEXT, RISING_TEXT } from "./parts";

/**
 * Month-end left over, as a score to protect: it starts at the plan (this
 * month's pay minus every budget) and each category that goes over takes a
 * bite. Under it: does cash now plus pay still coming cover the budget still
 * to spend.
 */
export function LeftoverCard({
  data,
  income,
  cashCents,
  monthName,
}: {
  data: Leftover;
  income: IncomeSource[];
  cashCents: number | null;
  monthName: string;
}) {
  const [open, setOpen] = useState(false);
  const { plannedCents, leftoverCents, bites, bitesCents } = data;
  const kept = plannedCents > 0 ? Math.max(0, Math.min(1, leftoverCents / plannedCents)) : leftoverCents >= 0 ? 1 : 0;
  const negative = leftoverCents < 0;
  const grade =
    plannedCents <= 0
      ? { label: "No room planned", tone: RISING_TEXT }
      : kept >= 0.9
        ? { label: "On plan", tone: FALLING_TEXT }
        : kept >= 0.5
          ? { label: "Bitten", tone: "text-amber-500" }
          : { label: negative ? "Under water" : "Mostly eaten", tone: RISING_TEXT };
  const available = cashCents === null ? null : cashCents + data.payStillComingCents;
  const cover = available === null ? null : available - data.budgetLeftCents;

  return (
    <Card className="p-4">
      <div data-testid="leftover-card">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium text-stone-800">Left over at the end of {monthName}</h2>
          <span className={`text-xs font-medium ${grade.tone}`}>{grade.label}</span>
        </div>
        <p className={`mt-1 text-3xl font-semibold tabular-nums ${negative ? RISING_TEXT : "text-stone-800"}`} data-testid="leftover-amount">
          {negative ? "−" : ""}
          {formatCents(Math.abs(leftoverCents), { whole: true })}
        </p>
        <p className="text-xs text-stone-500">
          Plan was {plannedCents < 0 ? "−" : ""}
          {formatCents(Math.abs(plannedCents), { whole: true })}
          {bitesCents > 0 ? ` · overspending has taken ${formatCents(bitesCents, { whole: true })}` : " · nothing over budget yet"}
        </p>

        <div className="mt-3 h-3 overflow-hidden rounded-full bg-stone-100" aria-hidden>
          <div className={`h-full rounded-full ${negative ? "bg-red-500" : kept >= 0.9 ? "bg-[#8fd6a6]" : "bg-amber-500"}`} style={{ width: `${negative ? 100 : Math.max(2, kept * 100)}%` }} />
        </div>
        <p className="mt-1 text-[11px] text-stone-500">
          {data.onTrack} of {data.withLimit} budgets on track. Every dollar over a budget comes off this number.
        </p>

        {bites.length > 0 && (
          <ul className="mt-3 space-y-1" data-testid="leftover-bites">
            {bites.slice(0, open ? bites.length : 4).map((b) => (
              <li key={b.key} className="flex justify-between gap-3 text-sm">
                <span className="truncate text-stone-700">
                  {b.label}
                  <span className="text-[11px] text-stone-500">
                    {" "}
                    {b.limitCents !== null ? `${formatCents(b.spentCents, { whole: true })} of ${formatCents(b.limitCents, { whole: true })}` : "no budget set"}
                  </span>
                </span>
                <span className={`shrink-0 tabular-nums ${RISING_TEXT}`}>−{formatCents(b.overCents, { whole: true })}</span>
              </li>
            ))}
          </ul>
        )}

        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-3 text-xs text-stone-500" data-testid="leftover-details">
          {open ? "Hide the math" : "Show the math"}
        </button>
        {open && (
          <div className="mt-2 space-y-1 rounded-xl bg-stone-50 px-3 py-2 text-sm tabular-nums ring-1 ring-stone-100">
            {income.map((i) => (
              <Row
                key={i.name}
                label={`${/pay/i.test(i.name) ? i.name : `${i.name} pay`}${i.receivedCents >= i.expectedCents ? "" : `, ${formatCents(i.receivedCents, { whole: true })} in so far`}`}
                value={`+${formatCents(Math.max(i.expectedCents, i.receivedCents))}`}
                tone={FALLING_TEXT}
              />
            ))}
            {data.extraCents > 0 && <Row label="Other money in (Misc income)" value={`+${formatCents(data.extraCents)}`} tone={FALLING_TEXT} />}
            <Row label="Every budget, in full" value={`−${formatCents(data.limitsCents)}`} />
            <div className="border-t border-stone-200 pt-1">
              <Row label="Plan" value={formatCents(plannedCents)} strong />
            </div>
            <Row label="Over budget so far" value={`−${formatCents(bitesCents)}`} tone={RISING_TEXT} />
            <div className="border-t border-stone-200 pt-1">
              <Row label="Left over" value={formatCents(leftoverCents)} strong tone={negative ? RISING_TEXT : "text-stone-800"} />
            </div>
            <p className="pt-1 text-[11px] text-stone-500">
              Pay is last month&apos;s paychecks by source (more if more has come in). Budgets include Fees &amp; Interest; Business
              counts what&apos;s been spent. Money under budget isn&apos;t counted until the month ends.
            </p>
          </div>
        )}

        {available !== null && cover !== null && (
          <div className="mt-3 border-t border-stone-100 pt-3 text-xs" data-testid="leftover-cover">
            <p className="text-stone-700">
              Cash now {formatCents(cashCents ?? 0, { whole: true })} + pay still coming {formatCents(data.payStillComingCents, { whole: true })}{" "}
              vs budget still to spend {formatCents(data.budgetLeftCents, { whole: true })}
            </p>
            <p className={`mt-0.5 font-medium ${cover < 0 ? RISING_TEXT : FALLING_TEXT}`}>
              {cover < 0 ? `Short ${formatCents(-cover, { whole: true })} for the rest of ${monthName}` : `Covered, with ${formatCents(cover, { whole: true })} to spare`}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500">Card balances already owed aren&apos;t in this; minimums will be once they&apos;re saved.</p>
          </div>
        )}
      </div>
    </Card>
  );
}

function Row({ label, value, tone = "text-stone-800", strong = false }: { label: string; value: string; tone?: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <span className={`truncate ${strong ? "font-medium text-stone-800" : "text-stone-600"}`}>{label}</span>
      <span className={`shrink-0 ${strong ? "font-semibold" : ""} ${tone}`}>{value}</span>
    </div>
  );
}

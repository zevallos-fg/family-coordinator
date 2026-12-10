import { formatCents } from "@/lib/finance/ui";
import { Card, FALLING_TEXT, RISING_TEXT } from "./parts";

/**
 * The dashboard header, after Rocket Money's: this month's spending so far in
 * large type, how it compares with last month on the same day, a sparkline of
 * the month against last month (dashed), and the payday chip.
 */
export function SpendHeader({
  thisMonth,
  lastMonth,
  spentCents,
  lastSameDayCents,
  daysInMonth,
  paydayLabel,
  compact = false,
  inCents,
  outCents,
  budgetCents,
}: {
  thisMonth: number[];
  lastMonth: number[];
  spentCents: number;
  lastSameDayCents: number;
  daysInMonth: number;
  paydayLabel: string | null;
  compact?: boolean;
  /** Money in and out this month (transfers left out); shown under the line when given. */
  inCents?: number;
  outCents?: number;
  /** The budget's household limit; when given, "spent" reads against it, exactly as the budget's own total does. */
  budgetCents?: number | null;
}) {
  const left = budgetCents == null ? null : budgetCents - spentCents;
  const diff = spentCents - lastSameDayCents;
  const W = 300;
  const H = compact ? 44 : 64;
  const max = Math.max(1, ...thisMonth, ...lastMonth);
  const x = (i: number) => (i / Math.max(1, daysInMonth - 1)) * W;
  const y = (v: number) => H - 4 - (Math.max(0, v) / max) * (H - 8);
  const path = (xs: number[]) => xs.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = thisMonth.length - 1;

  const body = (
    <div data-testid="spend-header">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] text-stone-500">Spent this month</p>
          <p className={`${compact ? "text-2xl" : "text-3xl"} font-semibold tabular-nums text-stone-800`}>
            {formatCents(spentCents, { whole: true })}
          </p>
          {budgetCents != null && left !== null && (
            <p className="text-xs text-stone-500" data-testid="spend-vs-budget">
              of {formatCents(budgetCents, { whole: true })} budget ·{" "}
              <span className={left < 0 ? RISING_TEXT : "text-stone-700"}>
                {left < 0 ? `${formatCents(-left, { whole: true })} over` : `${formatCents(left, { whole: true })} left`}
              </span>
            </p>
          )}
        </div>
        {lastSameDayCents > 0 && (
          <span className={`mt-1 rounded-full px-2 py-0.5 text-[11px] ring-1 ring-stone-200 ${diff <= 0 ? FALLING_TEXT : RISING_TEXT}`}>
            {formatCents(Math.abs(diff), { whole: true })} {diff <= 0 ? "below" : "above"} last month
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" style={{ height: H }} aria-hidden preserveAspectRatio="none">
        {lastMonth.length > 1 && (
          <path d={path(lastMonth)} fill="none" stroke="currentColor" className="text-stone-300" strokeWidth="1.5" strokeDasharray="4 4" />
        )}
        {thisMonth.length > 0 && (
          <>
            <path d={path(thisMonth)} fill="none" stroke="#60a5fa" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={x(last)} cy={y(thisMonth[last])} r="4" fill="white" stroke="#60a5fa" strokeWidth="2.5" />
          </>
        )}
      </svg>
      <p className="mt-1 flex items-center justify-between text-[10px] text-stone-500">
        <span>— this month · - - last month</span>
        {paydayLabel && <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-700">{paydayLabel}</span>}
      </p>
      {inCents !== undefined && outCents !== undefined && (
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-stone-100 pt-3 text-center">
          <div>
            <p className="text-[11px] text-stone-500">Money in</p>
            <p className={`text-sm font-medium tabular-nums ${FALLING_TEXT}`}>+{formatCents(inCents, { whole: true })}</p>
          </div>
          <div>
            <p className="text-[11px] text-stone-500">Money out</p>
            <p className={`text-sm font-medium tabular-nums ${RISING_TEXT}`}>−{formatCents(outCents, { whole: true })}</p>
          </div>
          <div>
            <p className="text-[11px] text-stone-500">Net</p>
            <p className={`text-sm font-medium tabular-nums ${inCents - outCents < 0 ? RISING_TEXT : FALLING_TEXT}`}>
              {inCents - outCents < 0 ? "−" : "+"}
              {formatCents(Math.abs(inCents - outCents), { whole: true })}
            </p>
          </div>
          <p className="col-span-3 text-[10px] text-stone-500">
            Money out also counts fees, interest and business costs; money in counts pay and refunds. Card payments and
            transfers aren&apos;t in either.
          </p>
        </div>
      )}
    </div>
  );
  return compact ? body : <Card className="p-4">{body}</Card>;
}

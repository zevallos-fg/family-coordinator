import { dayLabel, formatCents, merchantName } from "@/lib/finance/ui";
import { Card } from "./parts";
import { CategoryIcon, MerchantAvatar } from "./icons";

export type CategorySpend = { key: string; label: string; spent_cents: number };
export type BreakdownTxn = { id: string; posted_on: string; amount_cents: number; description: string; counterparty: string | null };

// Distinct hues that stay readable on the dark card; the legend carries names too.
const COLORS = ["#60a5fa", "#f97316", "#a78bfa", "#34d399", "#f472b6", "#facc15", "#94a3b8"];

/** Ring slices: the six biggest categories plus "Everything else", each with its color. */
export function ringSlices(categories: CategorySpend[]) {
  const positive = categories.filter((c) => c.spent_cents > 0).sort((a, b) => b.spent_cents - a.spent_cents);
  const total = positive.reduce((s, c) => s + c.spent_cents, 0);
  const top = positive.slice(0, 6);
  const rest = positive.slice(6).reduce((s, c) => s + c.spent_cents, 0);
  const slices = rest > 0 ? [...top, { key: "_rest", label: "Everything else", spent_cents: rest }] : top;
  const colorOf: Record<string, string> = {};
  slices.forEach((sl, i) => (colorOf[sl.key] = COLORS[i % COLORS.length]));
  for (const c of positive.slice(6)) colorOf[c.key] = COLORS[6];
  return { slices, total, colorOf };
}

/** Just the ring with the total inside: the picture at the top of the budget. */
export function SpendingRing({ categories, size = 160 }: { categories: CategorySpend[]; size?: number }) {
  const { slices, total } = ringSlices(categories);
  const R = 42;
  const C = 2 * Math.PI * R;
  const starts = slices.map((_, i) => slices.slice(0, i).reduce((sum, x) => sum + x.spent_cents, 0));
  return (
    <div className="relative mx-auto" style={{ height: size, width: size }} data-testid="spending-ring">
      <svg viewBox="0 0 100 100" className="-rotate-90" style={{ height: size, width: size }} aria-hidden>
        <circle cx="50" cy="50" r={R} fill="none" stroke="currentColor" strokeWidth="10" className="text-stone-100" />
        {slices.map((sl, i) => {
          const len = total ? (sl.spent_cents / total) * C : 0;
          const off = total ? (starts[i] / total) * C : 0;
          return (
            <circle key={sl.key} cx="50" cy="50" r={R} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="10"
              strokeDasharray={`${Math.max(len - 1, 0.5)} ${C}`} strokeDashoffset={-off} />
          );
        })}
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-semibold tabular-nums text-stone-800">{formatCents(total, { whole: true })}</span>
        <span className="text-[11px] text-stone-500">spent</span>
      </span>
    </div>
  );
}

/**
 * Spending by category this month as a ring with the total inside, the top
 * categories with their share, then the largest purchases and the fees and
 * interest paid. Categories that came out net negative (a refund bigger than
 * the month's spending) are listed but left out of the ring.
 */
export function SpendingBreakdown({
  categories,
  largest,
  fees,
  today,
  monthLabel,
  only,
}: {
  /** "where": just the largest purchases and fees (the ring and legend live in the budget). */
  only?: "where";
  categories: CategorySpend[];
  largest: BreakdownTxn[];
  fees: BreakdownTxn[];
  today: string;
  monthLabel: string;
}) {
  const positive = categories.filter((c) => c.spent_cents > 0).sort((a, b) => b.spent_cents - a.spent_cents);
  const refunds = categories.filter((c) => c.spent_cents < 0);
  const total = positive.reduce((s, c) => s + c.spent_cents, 0);
  const top = positive.slice(0, 6);
  const rest = positive.slice(6).reduce((s, c) => s + c.spent_cents, 0);
  const slices = rest > 0 ? [...top, { key: "_rest", label: "Everything else", spent_cents: rest }] : top;

  // Ring: one circle per slice, offset along the circumference.
  const R = 42;
  const C = 2 * Math.PI * R;
  const arcs = slices.map((sl, i) => {
    const before = slices.slice(0, i).reduce((sum, x) => sum + x.spent_cents, 0);
    return { len: total ? (sl.spent_cents / total) * C : 0, offset: total ? (before / total) * C : 0 };
  });

  const row = (t: BreakdownTxn) => (
    <li key={t.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
      <MerchantAvatar name={merchantName(t.description, t.counterparty)} size={28} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-stone-800">{merchantName(t.description, t.counterparty)}</span>
        <span className="block text-[11px] text-stone-500">{dayLabel(t.posted_on, today)}</span>
      </span>
      <span className="shrink-0 tabular-nums text-stone-800">{formatCents(t.amount_cents)}</span>
    </li>
  );

  return (
    <Card className="p-4">
      <div data-testid="spending-breakdown">
        <h2 className="text-sm font-medium text-stone-800">{only === "where" ? `Where it went ${monthLabel}` : `Spending by category ${monthLabel}`}</h2>
        {only === "where" ? null : total === 0 ? (
          <p className="mt-2 text-sm text-stone-500">No spending recorded yet.</p>
        ) : (
          <>
            <div className="relative mx-auto mt-3 h-40 w-40">
              <svg viewBox="0 0 100 100" className="h-40 w-40 -rotate-90" aria-hidden>
                <circle cx="50" cy="50" r={R} fill="none" stroke="currentColor" strokeWidth="10" className="text-stone-100" />
                {slices.map((s, i) => (
                    <circle
                      key={s.key}
                      cx="50"
                      cy="50"
                      r={R}
                      fill="none"
                      stroke={COLORS[i % COLORS.length]}
                      strokeWidth="10"
                      strokeDasharray={`${Math.max(arcs[i].len - 1, 0.5)} ${C}`}
                      strokeDashoffset={-arcs[i].offset}
                    />
                ))}
              </svg>
              <span className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xl font-semibold tabular-nums text-stone-800">{formatCents(total, { whole: true })}</span>
                <span className="text-[11px] text-stone-500">Total</span>
              </span>
            </div>
            <ul className="mt-3 space-y-1.5">
              {slices.map((s, i) => (
                <li key={s.key} className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />
                    {s.key !== "_rest" && <CategoryIcon groupKey={s.key} size={22} />}
                    <span className="truncate text-stone-800">{s.label}</span>
                    <span className="text-stone-500">{Math.round((s.spent_cents / total) * 100)}%</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-stone-800">{formatCents(s.spent_cents, { whole: true })}</span>
                </li>
              ))}
              {refunds.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-stone-500">{s.label} (refunds exceed spending)</span>
                  <span className="shrink-0 tabular-nums text-[#8fd6a6]">+{formatCents(-s.spent_cents, { whole: true })}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        {largest.length > 0 && (
          <>
            <h3 className="mt-4 text-[11px] font-medium uppercase tracking-wide text-stone-400">Largest purchases</h3>
            <ul className="divide-y divide-stone-100">{largest.map(row)}</ul>
          </>
        )}
        {fees.length > 0 && (
          <>
            <h3 className="mt-4 text-[11px] font-medium uppercase tracking-wide text-stone-400">
              Fees & interest · {formatCents(fees.reduce((s, f) => s + f.amount_cents, 0))}
            </h3>
            <ul className="divide-y divide-stone-100">{fees.map(row)}</ul>
          </>
        )}
      </div>
    </Card>
  );
}

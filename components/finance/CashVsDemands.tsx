import { formatCents } from "@/lib/finance/ui";
import { Card, FALLING_TEXT, RISING_TEXT } from "./parts";
import { MerchantAvatar } from "./icons";

export type Demand = { name: string; due_on: string; amount_cents: number; kind: "bill" | "income"; source: "recurring" | "bill" };

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const when = (today: string, d: string) => {
  const n = dayDiff(today, d);
  return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
};

/**
 * The next 7 days, the question that matters between paychecks: cash in
 * checking against what has to leave it. Bills come from the saved bills and
 * from charges that repeat in history; a paycheck landing inside the week is
 * counted. If the week ends short, the shortfall is the headline.
 */
export function CashVsDemands({
  cashCents,
  demands,
  today,
  cardBalanceCents,
  liveAccounts,
}: {
  cashCents: number | null;
  demands: Demand[];
  today: string;
  cardBalanceCents: number;
  liveAccounts: number;
}) {
  const out = demands.filter((d) => d.kind === "bill");
  const pay = demands.filter((d) => d.kind === "income");
  const dueCents = out.reduce((s, d) => s + d.amount_cents, 0);
  const payCents = pay.reduce((s, d) => s + d.amount_cents, 0);
  const after = cashCents === null ? null : cashCents - dueCents + payCents;
  const short = after !== null && after < 0;

  return (
    <Card className="p-4">
      <div data-testid="cash-vs-demands">
        <h2 className="text-sm font-medium text-stone-800">Next 7 days</h2>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-stone-50 px-2 py-2 ring-1 ring-stone-100">
            <p className="text-[11px] text-stone-500">Cash on hand</p>
            <p className="text-lg font-semibold tabular-nums text-stone-800">{cashCents === null ? "—" : formatCents(cashCents, { whole: true })}</p>
          </div>
          <div className="rounded-xl bg-stone-50 px-2 py-2 ring-1 ring-stone-100">
            <p className="text-[11px] text-stone-500">Due out</p>
            <p className={`text-lg font-semibold tabular-nums ${dueCents > 0 ? RISING_TEXT : "text-stone-800"}`}>−{formatCents(dueCents, { whole: true })}</p>
          </div>
          <div className={`rounded-xl px-2 py-2 ring-1 ${short ? "bg-red-500/10 ring-red-500/30" : "bg-stone-50 ring-stone-100"}`}>
            <p className="text-[11px] text-stone-500">{payCents > 0 ? "After pay" : "Left"}</p>
            <p className={`text-lg font-semibold tabular-nums ${short ? RISING_TEXT : FALLING_TEXT}`}>
              {after === null ? "—" : `${after < 0 ? "−" : ""}${formatCents(Math.abs(after), { whole: true })}`}
            </p>
          </div>
        </div>
        {short && (
          <p className="mt-2 text-xs text-red-500">
            {formatCents(-after!, { whole: true })} short this week. Move money in or push a bill before it bounces or lands on a card.
          </p>
        )}
        {demands.length === 0 ? (
          <p className="mt-3 text-sm text-stone-500">Nothing due in the next 7 days.</p>
        ) : (
          <ul className="mt-3 divide-y divide-stone-100">
            {demands.map((d) => (
              <li key={`${d.name}-${d.due_on}-${d.amount_cents}`} className="flex items-center gap-3 py-2">
                <MerchantAvatar name={d.name} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-stone-800">{d.name}</span>
                  <span className="block text-[11px] text-stone-500">
                    {when(today, d.due_on)}
                    {d.source === "recurring" ? " · repeats" : ""}
                  </span>
                </span>
                <span className={`shrink-0 text-sm tabular-nums ${d.kind === "income" ? FALLING_TEXT : "text-stone-800"}`}>
                  {d.kind === "income" ? "+" : "−"}
                  {formatCents(d.amount_cents)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[11px] text-stone-500">
          Cards owe {formatCents(cardBalanceCents, { whole: true })} across {liveAccounts} linked accounts. Card minimums show here once each card&apos;s due day and minimum are saved.
        </p>
      </div>
    </Card>
  );
}

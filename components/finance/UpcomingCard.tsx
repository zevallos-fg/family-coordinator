import { addDays } from "@/lib/finance/normalize";
import { formatCents } from "@/lib/finance/ui";
import { safeToSpend, type RecurringItem } from "@/lib/finance/recurring";
import { Card, FALLING_TEXT } from "./parts";

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function DateBadge({ iso }: { iso: string }) {
  const d = new Date(`${iso}T12:00:00Z`);
  return (
    <span className="flex w-10 shrink-0 flex-col overflow-hidden rounded-lg text-center ring-1 ring-stone-200">
      <span className="bg-red-500 text-[9px] font-semibold uppercase leading-4 text-white">
        {d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}
      </span>
      <span className="text-sm font-medium leading-6 text-stone-800">{d.getUTCDate()}</span>
    </span>
  );
}

/**
 * Upcoming, from the family's own rhythm: the next seven days as a strip,
 * payday and what checking can spend until then, then the next bills and
 * paychecks with their dates. Found from history, so nothing is typed in.
 */
export function UpcomingCard({
  items,
  checkingCents,
  today,
}: {
  items: RecurringItem[];
  checkingCents: number | null;
  today: string;
}) {
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const weekEnd = week[6];
  const thisWeek = items.filter((i) => i.kind === "bill" && i.next_on <= weekEnd);
  const { payday, safeCents, billsCents } = safeToSpend(checkingCents, items, today);
  const list = items.slice(0, 8);

  return (
    <Card className="p-4">
      <div data-testid="upcoming">
        <h2 className="text-sm font-medium text-stone-800">Coming up</h2>
        <p className="mt-0.5 text-xs text-stone-500">
          {thisWeek.length === 0
            ? "No recurring charges in the next 7 days."
            : `${thisWeek.length} recurring charge${thisWeek.length === 1 ? "" : "s"} for ${formatCents(
                thisWeek.reduce((s, i) => s + i.amount_cents, 0),
                { whole: true }
              )} in the next 7 days.`}
        </p>

        <div className="mt-3 grid grid-cols-7 gap-1 text-center">
          {week.map((d) => {
            const date = new Date(`${d}T12:00:00Z`);
            const bills = items.filter((i) => i.next_on === d && i.kind === "bill").length;
            const pay = items.some((i) => i.next_on === d && i.kind === "income");
            return (
              <span key={d} className="flex flex-col items-center">
                <span className="text-[10px] text-stone-500">{date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span>
                <span
                  className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs ${
                    d === today ? "bg-amber-700 text-white" : "text-stone-800"
                  }`}
                >
                  {date.getUTCDate()}
                </span>
                <span className="mt-0.5 h-3 text-[10px] leading-3">
                  {pay ? <span className={FALLING_TEXT}>$</span> : bills > 0 ? <span className="text-red-500">{"•".repeat(Math.min(bills, 3))}</span> : null}
                </span>
              </span>
            );
          })}
        </div>

        {payday && (
          <div className="mt-3 rounded-xl bg-stone-50 px-3 py-2 text-xs ring-1 ring-stone-100">
            <p className="text-stone-800">
              Payday {dayDiff(today, payday.next_on) === 0 ? "today" : `in ${dayDiff(today, payday.next_on)} days`}
              <span className={`ml-1 tabular-nums ${FALLING_TEXT}`}>+{formatCents(payday.amount_cents, { whole: true })}</span>
              <span className="text-stone-500"> · {payday.name}</span>
            </p>
            {safeCents !== null && (
              <p className="mt-0.5 text-stone-500">
                Safe to spend until then:{" "}
                <span className={`tabular-nums ${safeCents < 0 ? "text-red-500" : "text-stone-800"}`}>{formatCents(safeCents, { whole: true })}</span>
                {billsCents > 0 && ` (checking less ${formatCents(billsCents, { whole: true })} in bills first)`}
              </p>
            )}
          </div>
        )}

        {list.length === 0 ? (
          <p className="mt-3 text-sm text-stone-500">No steady bills found yet. They appear once a charge repeats three times.</p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {list.map((i) => (
              <li key={`${i.name}-${i.amount_cents}-${i.next_on}`} className="flex items-center gap-3">
                <DateBadge iso={i.next_on} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-stone-800">{i.name}</span>
                  <span className="block text-[11px] capitalize text-stone-500">{i.cadence}</span>
                </span>
                <span className={`shrink-0 text-sm tabular-nums ${i.kind === "income" ? FALLING_TEXT : "text-stone-800"}`}>
                  {i.kind === "income" ? "+" : ""}
                  {formatCents(i.amount_cents)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

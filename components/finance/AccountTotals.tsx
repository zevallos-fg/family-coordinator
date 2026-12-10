import { formatCents } from "@/lib/finance/ui";
import { Card, RISING_TEXT } from "./parts";

/**
 * Checking, card balances and net cash, from the accounts the bank feed
 * reports a balance for. It says how many accounts that is, so a total that
 * leaves banks out never passes for the whole picture.
 */
export function AccountTotals({
  checkingCents,
  cardCents,
  reporting,
  total,
}: {
  checkingCents: number;
  cardCents: number;
  reporting: number;
  total: number;
}) {
  const net = checkingCents - cardCents;
  const line = (label: string, value: string, tone = "text-stone-800") => (
    <div className="flex items-center justify-between py-2 text-sm">
      <span className="text-stone-600">{label}</span>
      <span className={`tabular-nums ${tone}`}>{value}</span>
    </div>
  );
  return (
    <Card className="px-4 py-2">
      <div className="divide-y divide-stone-100" data-testid="account-totals">
        {line("Checking", formatCents(checkingCents, { whole: true }))}
        {line("Card balance", formatCents(cardCents, { whole: true }), cardCents > 0 ? RISING_TEXT : "text-stone-800")}
        {line("Net cash", `${net < 0 ? "−" : ""}${formatCents(Math.abs(net), { whole: true })}`, net < 0 ? RISING_TEXT : "text-stone-800")}
        <p className="py-2 text-[11px] text-stone-500">
          From {reporting} of {total} account{total === 1 ? "" : "s"} with a live balance. Link the rest in SimpleFIN to complete it.
        </p>
      </div>
    </Card>
  );
}

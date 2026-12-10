import { formatCents } from "@/lib/finance/ui";
import { Card, FALLING_TEXT, RISING_TEXT } from "./parts";

/**
 * Cash flow this month: the net in large type, then money in and money out as
 * two bars on the same scale. Transfers between our own accounts and card
 * payments are left out, so a card payment is not counted as money out twice.
 */
export function CashFlowCard({
  inCents,
  outCents,
  monthLabel,
  error,
  compact = false,
}: {
  inCents: number;
  outCents: number;
  monthLabel: string;
  error?: string | null;
  compact?: boolean;
}) {
  const net = inCents - outCents;
  const scale = Math.max(inCents, outCents, 1);
  const pct = (c: number) => `${Math.max(c > 0 ? 3 : 0, Math.round((c / scale) * 100))}%`;

  return (
    <Card className={compact ? "p-0" : "p-4"}>
      <div data-testid="cash-flow">
        {!compact && <h2 className="text-sm font-medium text-stone-800">Cash flow {monthLabel}</h2>}
        {error ? (
          <p className="mt-2 text-sm text-stone-500">{error}</p>
        ) : (
          <>
            <p className={`${compact ? "text-xl" : "mt-2 text-3xl"} font-semibold tabular-nums ${net < 0 ? RISING_TEXT : FALLING_TEXT}`}>
              {net < 0 ? "−" : "+"}
              {formatCents(Math.abs(net), { whole: true })}
            </p>
            <p className="text-[11px] text-stone-500">Net</p>
            <div className={compact ? "mt-2 space-y-1.5" : "mt-4 space-y-3"}>
              <Bar label="Money in" amount={formatCents(inCents, { whole: true })} width={pct(inCents)} tone="bg-[#8fd6a6]" />
              <Bar label="Money out" amount={`−${formatCents(outCents, { whole: true })}`} width={pct(outCents)} tone="bg-red-500" amountTone={RISING_TEXT} />
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function Bar({ label, amount, width, tone, amountTone = "text-stone-800" }: { label: string; amount: string; width: string; tone: string; amountTone?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-stone-600">{label}</span>
        <span className={`tabular-nums ${amountTone}`}>{amount}</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-stone-100">
        <div className={`h-2 rounded-full ${tone}`} style={{ width }} />
      </div>
    </div>
  );
}

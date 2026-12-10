import Link from "next/link";
import { MoneyHeader } from "@/components/finance/MoneyTabs";
import { SpendHeader } from "@/components/finance/SpendHeader";
import { CashFlowCard } from "@/components/finance/CashFlowCard";
import { NextSevenDays } from "@/components/finance/NextSevenDays";
import { MoneyCoach } from "@/components/finance/MoneyCoach";
import { ReturnWindows, type OpenPurchase } from "@/components/finance/ReturnWindows";
import { daysSinceCall } from "@/lib/finance/call";
import { splitGroups } from "@/lib/finance/ui";
import { loadMoney, readError } from "./data";
import { NotSetUp, PAGE, TWO_COL } from "./shell";

export const dynamic = "force-dynamic";

/**
 * /finance — the Money overview: spending against the budget (opens the
 * budget), the next one or two weeks (opens cash flow), and the coach.
 */
export default async function MoneyOverview({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const d = await loadMoney(searchParams);
  if (d.notSetUp) return <NotSetUp />;
  const purchases = (d.purchasesRes.data ?? []) as OpenPurchase[];

  return (
    <div className={PAGE}>
      <MoneyHeader title="Money" blurb="Spending against the budget, the next two weeks, and the coach." />
      <div className={TWO_COL}>
        <div className="space-y-5">
          {!d.historyRes.error && !d.flowRes.error ? (
            <Link href="/finance/budget" className="block" aria-label="Open the budget" data-testid="overview-spent">
              <SpendHeader
                {...d.series}
                paydayLabel={null}
                inCents={d.flow.inCents}
                outCents={d.flow.outCents}
                budgetCents={splitGroups(d.lines).householdLimitCents}
              />
            </Link>
          ) : (
            <CashFlowCard inCents={d.flow.inCents} outCents={d.flow.outCents} monthLabel={d.monthLabel} error={readError("this month's cash flow", d.flowRes.error)} />
          )}
          {d.wikiRes.error ? (
            <p className="px-1 text-sm text-stone-500">{readError("the money coach", d.wikiRes.error)}</p>
          ) : (
            <MoneyCoach
              mode="link"
              questions={d.agent.open.map((q) => ({ slug: q.slug, title: q.title, body: q.body }))}
              prompt={d.callPrompt}
              calls={[]}
              daysSince={daysSinceCall(d.agent.calls, d.today)}
            />
          )}
          {purchases.length > 0 && <ReturnWindows items={purchases} today={d.today} />}
        </div>
        <div className="space-y-2">
          {d.historyRes.error && <p className="px-1 text-sm text-stone-500">{readError("history for repeating bills", d.historyRes.error)}</p>}
          <NextSevenDays plans={{ 7: d.week, 14: d.week14 }} cardDebt={d.cardDebt} moreHref="/finance/cash-flow" />
        </div>
      </div>
    </div>
  );
}

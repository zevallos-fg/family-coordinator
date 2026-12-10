import { MoneyHeader } from "@/components/finance/MoneyTabs";
import { GroupsSection } from "@/components/finance/GroupsSection";
import { SpendingBreakdown, SpendingRing, ringSlices } from "@/components/finance/SpendingBreakdown";
import { shiftMonth } from "@/lib/finance/ui";
import { loadMoney, readError } from "../data";
import { NotSetUp, PAGE } from "../shell";

export const dynamic = "force-dynamic";

/** /finance/budget — the month against the budget: the spending ring, then every category, each opening to its transactions. */
export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const d = await loadMoney(searchParams);
  if (d.notSetUp) return <NotSetUp />;
  const { colorOf } = ringSlices(d.categorySpend);

  return (
    <div className={PAGE}>
      <MoneyHeader title="Budget" blurb="Where the month's money went, by category. Tap a category to see its transactions or change its limit." />
      <GroupsSection
        lines={d.lines}
        error={d.groupsError}
        month={d.month}
        prevParam={shiftMonth(d.month, -1).slice(0, 7)}
        nextParam={d.month < d.currentMonth ? d.nextMonthStart.slice(0, 7) : null}
        txnsByGroup={d.txnsByGroup}
        txnError={readError("this month's transactions", d.monthTxnsRes.error)}
        chart={<SpendingRing categories={d.categorySpend} />}
        colors={colorOf}
      />
      <SpendingBreakdown only="where" categories={d.categorySpend} largest={d.largest} fees={d.fees} today={d.today} monthLabel={d.monthLabel} />
    </div>
  );
}

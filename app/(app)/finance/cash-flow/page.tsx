import { MoneyHeader } from "@/components/finance/MoneyTabs";
import { LeftoverCard } from "@/components/finance/LeftoverCard";
import { SheetCheckCard } from "@/components/finance/SheetCheckCard";
import { CashFlowCard } from "@/components/finance/CashFlowCard";
import { NextSevenDays } from "@/components/finance/NextSevenDays";
import { BillsSection } from "@/components/finance/BillsSection";
import { ReturnWindows, type OpenPurchase } from "@/components/finance/ReturnWindows";
import type { BillRow } from "@/components/finance/types";
import { checkingCash } from "@/lib/finance/ui";
import { loadMoney, readError } from "../data";
import { NotSetUp, PAGE, TWO_COL } from "../shell";

export const dynamic = "force-dynamic";

/** /finance/cash-flow — will the month's pay cover the month, what lands and leaves in the next two weeks, and the saved bills. */
export default async function CashFlowPage() {
  const d = await loadMoney(Promise.resolve({}));
  if (d.notSetUp) return <NotSetUp />;
  const purchases = (d.purchasesRes.data ?? []) as OpenPurchase[];
  const monthName = new Date(`${d.currentMonth}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

  return (
    <div className={PAGE}>
      <MoneyHeader title="Cash flow" blurb="Will this month's pay cover it, does the cash-flow sheet match the bank, and what comes in and goes out next." />
      {d.monthLeft ? (
        <LeftoverCard data={d.monthLeft} income={d.income} cashCents={d.week.cashCents} monthName={monthName} />
      ) : (
        <p className="px-1 text-sm text-stone-500">{readError("the month's history", d.historyRes.error) ?? "No month-end forecast yet."}</p>
      )}
      <div className={TWO_COL}>
        <div className="space-y-5">
          <SheetCheckCard sheet={d.sheet} now={d.now} today={d.today} />
          <CashFlowCard inCents={d.flow.inCents} outCents={d.flow.outCents} monthLabel={d.monthLabel} error={readError("this month's cash flow", d.flowRes.error)} />
          {purchases.length > 0 && <ReturnWindows items={purchases} today={d.today} />}
        </div>
        <div className="space-y-5">
          <NextSevenDays plans={{ 7: d.week, 14: d.week14 }} initialDays={14} cardDebt={d.cardDebt} />
          <BillsSection
            due={d.billsDueRes.data ?? []}
            dueError={readError("bills due soon", d.billsDueRes.error)}
            bills={(d.billsRes.data ?? []) as BillRow[]}
            billsError={readError("your bills", d.billsRes.error)}
            checkingCashCents={d.accountsRes.error ? null : checkingCash(d.rawAccounts)}
            accounts={d.accountOptions}
            debts={d.debts.map((x) => ({ id: x.id, name: x.name }))}
            today={d.today}
          />
        </div>
      </div>
    </div>
  );
}

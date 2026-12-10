import { MoneyHeader } from "@/components/finance/MoneyTabs";
import { CardUtilization } from "@/components/finance/CardUtilization";
import { DebtSection } from "@/components/finance/DebtSection";
import { AccountsSection } from "@/components/finance/AccountsSection";
import { loadMoney, readError } from "../data";
import { NotSetUp, PAGE, TWO_COL } from "../shell";

export const dynamic = "force-dynamic";

/** /finance/cards — what's owed and how much of each limit it uses, the payoff order, and the accounts feeding it. */
export default async function CardsPage() {
  const d = await loadMoney(Promise.resolve({}));
  if (d.notSetUp) return <NotSetUp />;

  return (
    <div className={PAGE}>
      <MoneyHeader title="Cards & debt" blurb="What's owed, how much of each limit it uses, what to pay first, and the accounts behind it." />
      <div className={TWO_COL}>
        <div className="space-y-5">
          <CardUtilization debts={d.debts} lastSnapshots={d.lastSnapshots} />
          <AccountsSection
            accounts={d.accounts}
            accountsError={readError("accounts", d.accountsRes.error)}
            enrollments={d.enrollments}
            enrollmentsError={readError("bank connections", d.enrollmentsRes.error)}
            nowIso={d.now.toISOString()}
          />
        </div>
        <div className="space-y-5">
          <DebtSection
            summary={d.summaryRes.data?.[0] ?? null}
            summaryError={readError("the debt total", d.summaryRes.error)}
            payoff={d.payoffRes.data ?? []}
            payoffError={readError("the payoff order", d.payoffRes.error)}
            debts={d.debts}
            debtsError={readError("your debts", d.debtsRes.error) ?? readError("logged balances", d.snapshotsRes.error)}
            lastSnapshots={d.lastSnapshots}
            accounts={d.accountOptions}
            currentMonth={d.currentMonth}
            today={d.today}
          />
        </div>
      </div>
    </div>
  );
}

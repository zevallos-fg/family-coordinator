import Link from "next/link";
import { MoneyHeader } from "@/components/finance/MoneyTabs";
import { RecentTransactions } from "@/components/finance/RecentTransactions";
import { NeedsReview } from "@/components/finance/NeedsReview";
import { ChecksSection } from "@/components/finance/ChecksSection";
import { ImportSection } from "@/components/finance/ImportSection";
import { loadMoney, readError } from "../data";
import { NotSetUp, PAGE, TWO_COL } from "../shell";

export const dynamic = "force-dynamic";

/** /finance/transactions — every transaction: recent, anything to sort, the feed and pass-through checks, and statement imports. */
export default async function TransactionsPage() {
  const d = await loadMoney(Promise.resolve({}));
  if (d.notSetUp) return <NotSetUp />;

  return (
    <div className={PAGE}>
      <MoneyHeader title="Transactions" blurb="What came through, anything to sort, the checks, and statement imports." />
      <form action="/finance/search" className="flex gap-2">
        <input
          name="q"
          placeholder="Search merchant or description"
          aria-label="Search transactions"
          className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-sm text-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
        />
        <button type="submit" className="rounded-lg bg-amber-700 px-3 py-2 text-sm font-medium text-white">
          Search
        </button>
      </form>
      <div className={TWO_COL}>
        <div className="space-y-5">
          <NeedsReview
            txns={d.review}
            total={d.reviewRes.count ?? null}
            groups={d.groups.map((g) => ({ key: g.key, label: g.label }))}
            error={readError("transactions to review", d.reviewRes.error)}
          />
          {d.recentRes.error ? (
            <p className="px-1 text-sm text-stone-500">{readError("recent transactions", d.recentRes.error)}</p>
          ) : (
            <RecentTransactions
              txns={d.recent}
              accounts={d.rawAccounts.map((a) => ({ id: a.id, label: d.shortAccount.get(a.id) ?? a.name }))}
              today={d.today}
              pageSize={20}
            />
          )}
          <p className="px-1 text-xs text-stone-500">
            Older ones: <Link href="/finance/search" className="underline">search</Link> by merchant, or open a category on the{" "}
            <Link href="/finance/budget" className="underline">budget</Link>.
          </p>
        </div>
        <div className="space-y-5">
          <ChecksSection
            unmatched={d.unmatchedRes.data ?? []}
            unmatchedError={readError("the pension pass-through check", d.unmatchedRes.error)}
            stale={d.accounts.filter((a) => a.is_stale)}
            coverageError={readError("the account feed check", d.coverageRes.error)}
            hasAccounts={d.accounts.length > 0}
          />
          <ImportSection />
        </div>
      </div>
    </div>
  );
}

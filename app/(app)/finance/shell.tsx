import { MoneyHeader } from "@/components/finance/MoneyTabs";

/** Width for Money pages: one phone column, two columns from a laptop up. */
export const PAGE = "mx-auto max-w-md space-y-5 pb-4 lg:max-w-5xl";
export const TWO_COL = "grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start [&>*]:min-w-0";

export function NotSetUp() {
  return (
    <div className={PAGE}>
      <MoneyHeader title="Money" blurb="Nothing to show yet." />
      <p className="rounded-2xl bg-white px-4 py-5 text-sm text-stone-600 ring-1 ring-stone-200" data-testid="finance-not-set-up">
        The money tables aren&apos;t set up in this database yet, so there&apos;s nothing to show. Once the finance migration is applied,
        debts, bills, budgets and accounts appear here.
      </p>
    </div>
  );
}

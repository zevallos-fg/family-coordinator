import Link from "next/link";
import { PiggyBank } from "lucide-react";
import { financeClient } from "@/lib/finance/ui-server";
import { formatCents, monthStart, splitGroups, type GroupLine } from "@/lib/finance/ui";

/**
 * Home's Money card: this month's household spending against the budget, and
 * how many transactions still need a group. The whole card opens /finance.
 * A failed read says so and still links through; it never shows $0.
 */
export async function MoneyCard({ familyId }: { familyId: string }) {
  const supabase = await financeClient();
  const month = monthStart(new Date());

  const [groupsRes, monthlyRes, reviewRes] = await Promise.all([
    supabase
      .from("fin_groups")
      .select("key, label, is_household, is_excluded, monthly_limit_cents, sort")
      .eq("family_id", familyId),
    supabase.from("v_fin_monthly_by_group").select("group_key, spent_cents").eq("family_id", familyId).eq("month", month),
    supabase
      .from("fin_transactions")
      .select("id", { count: "exact", head: true })
      .eq("family_id", familyId)
      .is("group_key", null),
  ]);

  let line: string;
  let sub: string | null = null;
  let over = false;
  if (groupsRes.error || monthlyRes.error) {
    line = "Couldn't load this month's budget. Open Money to see it.";
  } else {
    const spent = new Map((monthlyRes.data ?? []).map((m) => [m.group_key, m.spent_cents ?? 0]));
    const lines: GroupLine[] = (groupsRes.data ?? []).map((g) => ({
      key: g.key,
      label: g.label,
      is_household: g.is_household,
      is_excluded: g.is_excluded,
      sort: g.sort,
      spent_cents: spent.get(g.key) ?? 0,
      limit_cents: g.monthly_limit_cents,
    }));
    const { householdSpentCents, householdLimitCents } = splitGroups(lines);
    if (householdLimitCents === null) {
      line = `${formatCents(householdSpentCents, { whole: true })} spent this month`;
    } else {
      const left = householdLimitCents - householdSpentCents;
      over = left < 0;
      line = `${formatCents(householdSpentCents, { whole: true })} of ${formatCents(householdLimitCents, { whole: true })} · ${
        over ? `${formatCents(-left, { whole: true })} over` : `${formatCents(left, { whole: true })} left`
      }`;
    }
    const toSort = reviewRes.error ? 0 : reviewRes.count ?? 0;
    if (toSort > 0) sub = `${toSort} to sort`;
  }

  return (
    <Link href="/finance" className="block rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-money">
      <span className="mb-1 flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium text-violet-600">
          <PiggyBank className="h-4 w-4" aria-hidden /> Money
        </span>
        {sub && <span className="text-xs text-stone-500">{sub}</span>}
      </span>
      <span className={`block text-xs tabular-nums ${over ? "text-red-700" : "text-stone-800"}`}>{line}</span>
    </Link>
  );
}

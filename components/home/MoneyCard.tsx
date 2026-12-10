import Link from "next/link";
import { PiggyBank } from "lucide-react";
import { financeClient } from "@/lib/finance/ui-server";
import {
  cashFlow,
  dayLabel,
  formatCents,
  localDate,
  merchantName,
  monthStart,
  shiftMonth,
  splitGroups,
  type FlowRow,
  type GroupLine,
} from "@/lib/finance/ui";

/**
 * Home's Money card, in the shape of the Personal Finance screen: this month's
 * net cash flow with money in and out, the budget left, and the last three
 * transactions. The whole card opens Money. A failed read says so; it never
 * shows $0.
 */
export async function MoneyCard({ familyId }: { familyId: string }) {
  const supabase = await financeClient();
  const now = new Date();
  const today = localDate(now);
  const month = monthStart(now);
  const next = shiftMonth(month, 1);

  const [groupsRes, monthlyRes, flowRes, recentRes, reviewRes] = await Promise.all([
    supabase
      .from("fin_groups")
      .select("key, label, is_household, is_excluded, monthly_limit_cents, sort")
      .eq("family_id", familyId),
    supabase.from("v_fin_monthly_by_group").select("group_key, spent_cents").eq("family_id", familyId).eq("month", month),
    supabase.from("fin_transactions").select("amount_cents, group_key").eq("family_id", familyId).gte("posted_on", month).lt("posted_on", next).limit(5000),
    supabase
      .from("fin_transactions")
      .select("id, posted_on, amount_cents, description, counterparty, status")
      .eq("family_id", familyId)
      .order("posted_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(3),
    supabase.from("fin_transactions").select("id", { count: "exact", head: true }).eq("family_id", familyId).is("group_key", null),
  ]);

  const toSort = reviewRes.error ? 0 : reviewRes.count ?? 0;

  let budget: { spent: number; limit: number | null } | null = null;
  if (!groupsRes.error && !monthlyRes.error) {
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
    budget = { spent: householdSpentCents, limit: householdLimitCents };
  }
  const flow = flowRes.error ? null : cashFlow((flowRes.data ?? []) as FlowRow[]);
  const scale = flow ? Math.max(flow.inCents, flow.outCents, 1) : 1;
  const bar = (c: number) => `${Math.max(c > 0 ? 3 : 0, Math.round((c / scale) * 100))}%`;
  const left = budget?.limit != null ? budget.limit - budget.spent : null;
  const usedPct = budget?.limit ? Math.min(100, Math.round((budget.spent / budget.limit) * 100)) : 0;

  return (
    <Link href="/finance" className="block space-y-3 rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-money">
      <span className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium text-violet-600">
          <PiggyBank className="h-4 w-4" aria-hidden /> Money
        </span>
        {toSort > 0 && <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600">{toSort} to sort</span>}
      </span>

      {flow ? (
        <span className="block">
          <span className="flex items-baseline justify-between">
            <span className="text-[11px] text-stone-500">Cash flow this month</span>
            <span className={`text-lg font-semibold tabular-nums ${flow.netCents < 0 ? "text-red-500" : "text-[#8fd6a6]"}`}>
              {flow.netCents < 0 ? "−" : "+"}
              {formatCents(Math.abs(flow.netCents), { whole: true })}
            </span>
          </span>
          <span className="mt-1 grid grid-cols-[4.5rem_1fr_auto] items-center gap-x-2 gap-y-1 text-[11px]">
            <span className="text-stone-500">Money in</span>
            <span className="h-1.5 rounded-full bg-stone-100">
              <span className="block h-1.5 rounded-full bg-[#8fd6a6]" style={{ width: bar(flow.inCents) }} />
            </span>
            <span className="tabular-nums text-stone-700">{formatCents(flow.inCents, { whole: true })}</span>
            <span className="text-stone-500">Money out</span>
            <span className="h-1.5 rounded-full bg-stone-100">
              <span className="block h-1.5 rounded-full bg-red-500" style={{ width: bar(flow.outCents) }} />
            </span>
            <span className="tabular-nums text-stone-700">−{formatCents(flow.outCents, { whole: true })}</span>
          </span>
        </span>
      ) : (
        <span className="block text-xs text-stone-500">Couldn&apos;t load this month&apos;s cash flow.</span>
      )}

      {budget && budget.limit != null && left != null && (
        <span className="block">
          <span className="flex items-baseline justify-between text-[11px]">
            <span className="text-stone-500">Budget</span>
            <span className={`tabular-nums ${left < 0 ? "text-red-500" : "text-stone-700"}`}>
              {formatCents(budget.spent, { whole: true })} of {formatCents(budget.limit, { whole: true })} ·{" "}
              {left < 0 ? `${formatCents(-left, { whole: true })} over` : `${formatCents(left, { whole: true })} left`}
            </span>
          </span>
          <span className="mt-1 block h-1.5 rounded-full bg-stone-100">
            <span className={`block h-1.5 rounded-full ${left < 0 ? "bg-red-500" : "bg-amber-600"}`} style={{ width: `${usedPct}%` }} />
          </span>
        </span>
      )}

      {!recentRes.error && (recentRes.data ?? []).length > 0 && (
        <span className="block divide-y divide-stone-100 border-t border-stone-100">
          {(recentRes.data ?? []).map((t) => {
            const credit = t.amount_cents < 0;
            return (
              <span key={t.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                <span className="min-w-0 truncate text-stone-800">{merchantName(t.description, t.counterparty)}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] text-stone-500">
                    {dayLabel(t.posted_on, today)}
                    {t.status === "pending" ? " · Pending" : ""}
                  </span>
                  <span className={`tabular-nums ${credit ? "text-[#8fd6a6]" : "text-stone-800"}`}>
                    {credit ? "+" : ""}
                    {formatCents(Math.abs(t.amount_cents))}
                  </span>
                </span>
              </span>
            );
          })}
        </span>
      )}
    </Link>
  );
}

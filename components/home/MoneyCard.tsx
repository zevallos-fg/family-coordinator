import Link from "next/link";
import { PiggyBank } from "lucide-react";
import { financeClient, readAll } from "@/lib/finance/ui-server";
import { addDays } from "@/lib/finance/normalize";
import { detectRecurring, type HistoryRow } from "@/lib/finance/recurring";
import { budgetSpendKeys, dayLabel, formatCents, localDate, merchantName, monthStart, spendSeries, splitGroups, type FlowRow, type GroupLine } from "@/lib/finance/ui";
import { SpendHeader } from "@/components/finance/SpendHeader";
import { MerchantAvatar } from "@/components/finance/icons";

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const whenLabel = (d: number) => (d <= 0 ? "TODAY" : d === 1 ? "TOMORROW" : `IN ${d} DAYS`);

/**
 * Home's Money card in the Rocket Money dashboard shape: spend so far against
 * last month with the sparkline and payday chip, budget left, the next three
 * recurring charges as tiles, and the latest transactions. Every part opens
 * Money. A failed read says so; it never shows $0.
 */
export async function MoneyCard({ familyId }: { familyId: string }) {
  const supabase = await financeClient();
  const now = new Date();
  const today = localDate(now);
  const month = monthStart(now);

  const [groupsRes, monthlyRes, historyRes, recentRes, reviewRes, returnsRes] = await Promise.all([
    supabase
      .from("fin_groups")
      .select("key, label, is_household, is_excluded, monthly_limit_cents, sort")
      .eq("family_id", familyId),
    supabase.from("v_fin_monthly_by_group").select("group_key, spent_cents").eq("family_id", familyId).eq("month", month),
    readAll<{ posted_on: string; amount_cents: number; description: string; counterparty: string | null; group_key: string | null }>((from, to) =>
      supabase
        .from("fin_transactions")
        .select("posted_on, amount_cents, description, counterparty, group_key")
        .eq("family_id", familyId)
        .gte("posted_on", addDays(today, -210))
        .order("posted_on", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to)
    ),
    supabase
      .from("fin_transactions")
      .select("id, posted_on, amount_cents, description, counterparty, status")
      .eq("family_id", familyId)
      .order("posted_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(4),
    supabase.from("fin_transactions").select("id", { count: "exact", head: true }).eq("family_id", familyId).is("group_key", null),
    supabase
      .from("fin_purchases")
      .select("amount_cents, return_by")
      .eq("family_id", familyId)
      .eq("status", "open")
      .gte("return_by", today)
      .lte("return_by", addDays(today, 7))
      .limit(100),
  ]);

  const toSort = reviewRes.error ? 0 : reviewRes.count ?? 0;

  let budget: { spent: number; limit: number | null } | null = null;
  let counted = new Set<string>();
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
    counted = budgetSpendKeys(lines);
  }
  const left = budget?.limit != null ? budget.limit - budget.spent : null;
  const usedPct = budget?.limit ? Math.min(100, Math.round((budget.spent / budget.limit) * 100)) : 0;

  const history = (historyRes.data ?? []) as HistoryRow[];
  const recurring = historyRes.error ? [] : detectRecurring(history, today);
  const upcoming = recurring.filter((r) => r.kind === "bill").slice(0, 3);
  const pay = recurring.find((r) => r.kind === "income");
  const payDays = pay ? dayDiff(today, pay.next_on) : null;
  const series = spendSeries(history as Array<FlowRow & { posted_on: string }>, month, today, counted);

  return (
    <Link href="/finance" className="block space-y-3 rounded-2xl border border-stone-200 bg-white p-3" data-testid="home-money">
      <span className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium text-violet-600">
          <PiggyBank className="h-4 w-4" aria-hidden /> Money
        </span>
        {toSort > 0 && <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] text-stone-600">{toSort} to sort</span>}
      </span>

      {historyRes.error ? (
        <span className="block text-xs text-stone-500">Couldn&apos;t load this month&apos;s spending. Open Money to see it.</span>
      ) : (
        <SpendHeader
          {...series}
          paydayLabel={payDays === null ? null : payDays <= 0 ? "Payday today" : `Payday in ${payDays} day${payDays === 1 ? "" : "s"}`}
          compact
        />
      )}

      {!returnsRes.error && (returnsRes.data ?? []).length > 0 && (
        <span className="block rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">
          {(returnsRes.data ?? []).length} return window{(returnsRes.data ?? []).length === 1 ? "" : "s"} close this week ·{" "}
          {formatCents((returnsRes.data ?? []).reduce((s, r) => s + (r.amount_cents ?? 0), 0), { whole: true })} could come back
        </span>
      )}

      {budget && budget.limit != null && left != null && (
        <span className="block">
          <span className="flex items-baseline justify-between text-[11px]">
            <span className="text-stone-500">Left for spending</span>
            <span className={`tabular-nums ${left < 0 ? "text-red-500" : "text-stone-700"}`}>
              {left < 0 ? `${formatCents(-left, { whole: true })} over` : formatCents(left, { whole: true })} of{" "}
              {formatCents(budget.limit, { whole: true })}
            </span>
          </span>
          <span className="mt-1 block h-1.5 rounded-full bg-stone-100">
            <span className={`block h-1.5 rounded-full ${left < 0 ? "bg-red-500" : "bg-[#60a5fa]"}`} style={{ width: `${usedPct}%` }} />
          </span>
        </span>
      )}

      {upcoming.length > 0 && (
        <span className="block">
          <span className="text-[11px] font-medium uppercase tracking-wide text-stone-400">Upcoming</span>
          <span className="mt-1.5 grid grid-cols-3 gap-2">
            {upcoming.map((u) => (
              <span key={`${u.name}-${u.next_on}-${u.amount_cents}`} className="flex flex-col items-center rounded-xl bg-stone-50 px-1 py-2 text-center ring-1 ring-stone-100">
                <MerchantAvatar name={u.name} size={30} />
                <span className="mt-1 w-full truncate text-[11px] text-stone-600">{u.name}</span>
                <span className="text-sm font-medium tabular-nums text-stone-800">{formatCents(u.amount_cents)}</span>
                <span className="text-[9px] tracking-wide text-stone-500">{whenLabel(dayDiff(today, u.next_on))}</span>
              </span>
            ))}
          </span>
        </span>
      )}

      {!recentRes.error && (recentRes.data ?? []).length > 0 && (
        <span className="block border-t border-stone-100 pt-1">
          {(recentRes.data ?? []).map((t) => {
            const credit = t.amount_cents < 0;
            const name = merchantName(t.description, t.counterparty);
            return (
              <span key={t.id} className="flex items-center gap-2 py-1.5">
                <MerchantAvatar name={name} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-stone-800">{name}</span>
                  <span className="block text-[10px] text-stone-500">
                    {dayLabel(t.posted_on, today)}
                    {t.status === "pending" ? " · Pending" : ""}
                  </span>
                </span>
                <span className={`shrink-0 text-xs tabular-nums ${credit ? "text-[#8fd6a6]" : "text-stone-800"}`}>
                  {credit ? "+" : ""}
                  {formatCents(Math.abs(t.amount_cents))}
                </span>
              </span>
            );
          })}
        </span>
      )}
    </Link>
  );
}

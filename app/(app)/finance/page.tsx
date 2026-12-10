import { requireFamily } from "@/lib/auth/current-family";
import { financeClient, readAll } from "@/lib/finance/ui-server";
import { buildCallPrompt, daysSinceCall, sortAgentPages, type WikiPage } from "@/lib/finance/call";
import { MoneyQuestions } from "@/components/finance/MoneyQuestions";
import { WeeklyMoneyCall } from "@/components/finance/WeeklyMoneyCall";
import { cashFlow, spendSeries, checkingCash, isMissingRelation, localDate, monthFromParam, monthStart, nestGroups, shiftMonth, splitGroups, type FlowRow, type GroupLine } from "@/lib/finance/ui";
import { DebtSection } from "@/components/finance/DebtSection";
import { BillsSection } from "@/components/finance/BillsSection";
import { GroupsSection, type GroupTxn } from "@/components/finance/GroupsSection";
import { NeedsReview } from "@/components/finance/NeedsReview";
import { ChecksSection } from "@/components/finance/ChecksSection";
import { AccountsSection } from "@/components/finance/AccountsSection";
import { CashFlowCard } from "@/components/finance/CashFlowCard";
import { UpcomingCard } from "@/components/finance/UpcomingCard";
import { SpendingBreakdown, type BreakdownTxn } from "@/components/finance/SpendingBreakdown";
import { CashVsDemands, type Demand } from "@/components/finance/CashVsDemands";
import { ReturnWindows, type OpenPurchase } from "@/components/finance/ReturnWindows";
import { CardUtilization } from "@/components/finance/CardUtilization";
import { SpendHeader } from "@/components/finance/SpendHeader";
import { detectRecurring, type HistoryRow } from "@/lib/finance/recurring";
import { addDays } from "@/lib/finance/normalize";
import Link from "next/link";
import { RecentTransactions, type RecentTxn } from "@/components/finance/RecentTransactions";
import { ImportSection } from "@/components/finance/ImportSection";
import type {
  AccountOption,
  AccountView,
  BillRow,
  DebtRow,
  EnrollmentView,
  LastSnapshot,
  ReviewTxn,
} from "@/components/finance/types";

export const dynamic = "force-dynamic";

const REVIEW_LIMIT = 50;

type ReadError = { code?: string; message: string } | null;

/** Which read failed, in a sentence, with "not set up" kept apart from "failed". */
function readError(what: string, error: ReadError): string | null {
  if (!error) return null;
  if (isMissingRelation(error)) return `Couldn't load ${what}: the money tables aren't set up in this database yet.`;
  return `Couldn't load ${what}. Reload to try again. (${error.message})`;
}

/**
 * /finance — Money.
 *
 * One place both of us see: is debt falling, what's due and can we cover it,
 * are we within budget, what needs sorting, and whether the feeds are alive.
 * Debt is first because getting out of debt is the goal.
 *
 * Every read goes through the authenticated server client, so RLS scopes it to
 * this family; the family_id filters are belt and braces, not the control.
 */
export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const { familyId } = await requireFamily();
  const supabase = await financeClient();

  const now = new Date();
  const today = localDate(now);
  const currentMonth = monthStart(now);
  // ?month=YYYY-MM browses past budgets; a future or malformed month shows this one.
  const sp = await searchParams;
  const requested = monthFromParam(typeof sp.month === "string" ? sp.month : null);
  const month = requested && requested <= currentMonth ? requested : currentMonth;
  const nextMonthStart = shiftMonth(month, 1);

  const [
    summaryRes,
    payoffRes,
    debtsRes,
    snapshotsRes,
    accountsRes,
    coverageRes,
    enrollmentsRes,
    billsDueRes,
    billsRes,
    groupsRes,
    monthlyRes,
    reviewRes,
    unmatchedRes,
    monthTxnsRes,
    flowRes,
    recentRes,
    historyRes,
    purchasesRes,
    wikiRes,
  ] = await Promise.all([
    supabase
      .from("v_fin_debt_summary")
      .select("*")
      .eq("family_id", familyId)
      .order("as_of_month", { ascending: false })
      .limit(1),
    supabase.from("v_fin_payoff_order").select("*").eq("family_id", familyId).order("rank", { ascending: true }),
    supabase
      .from("fin_debts")
      .select("id, name, kind, owner_label, account_id, apr_bps, min_payment_cents, due_day, credit_limit_cents")
      .eq("family_id", familyId)
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("fin_debt_snapshots")
      .select("debt_id, as_of, balance_cents")
      .eq("family_id", familyId)
      .order("as_of", { ascending: false })
      .limit(500),
    supabase
      .from("fin_accounts")
      .select("id, name, institution_name, type, subtype, last_four, owner_label, status, balance_cents, enrollment_id, provider_account_id")
      .eq("family_id", familyId)
      .order("owner_label", { ascending: true })
      .order("name", { ascending: true }),
    supabase.from("v_fin_account_coverage").select("*").eq("family_id", familyId),
    supabase
      .from("fin_enrollments")
      .select("id, owner_label, institution_name, status, last_synced_at, last_error")
      .eq("family_id", familyId)
      .order("created_at", { ascending: true }),
    supabase.from("v_fin_bills_due").select("*").eq("family_id", familyId).order("due_on", { ascending: true }),
    supabase
      .from("fin_bills")
      .select("id, name, owner_label, amount_cents, due_day, autopay, pay_from_account_id, debt_id, match_text")
      .eq("family_id", familyId)
      .eq("is_active", true)
      .order("due_day", { ascending: true }),
    supabase
      .from("fin_groups")
      .select("key, label, is_household, is_excluded, monthly_limit_cents, sort")
      .eq("family_id", familyId)
      .order("sort", { ascending: true }),
    supabase.from("v_fin_monthly_by_group").select("*").eq("family_id", familyId).eq("month", month),
    supabase
      .from("fin_transactions")
      .select("id, posted_on, amount_cents, description, counterparty, status, account_id", { count: "exact" })
      .eq("family_id", familyId)
      .is("group_key", null)
      .order("posted_on", { ascending: false })
      .limit(REVIEW_LIMIT),
    supabase
      .from("v_fin_pass_through_unmatched")
      .select("*")
      .eq("family_id", familyId)
      .order("posted_on", { ascending: false }),
    supabase
      .from("fin_transactions")
      .select("id, posted_on, amount_cents, description, counterparty, group_key")
      .eq("family_id", familyId)
      .not("group_key", "is", null)
      .gte("posted_on", month)
      .lt("posted_on", nextMonthStart)
      .order("posted_on", { ascending: false })
      .order("amount_cents", { ascending: false })
      .limit(3000),
    // Every row of the month, grouped or not, for money in and out.
    supabase
      .from("fin_transactions")
      .select("amount_cents, group_key")
      .eq("family_id", familyId)
      .gte("posted_on", month)
      .lt("posted_on", nextMonthStart)
      .limit(5000),
    supabase
      .from("fin_transactions")
      .select("id, posted_on, amount_cents, description, counterparty, status, account_id, group_key")
      .eq("family_id", familyId)
      .order("posted_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(60),
    // Seven months of history for finding bills and paychecks that repeat.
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
      .from("fin_purchases")
      .select("id, merchant, item, amount_cents, return_by, return_by_estimated, status")
      .eq("family_id", familyId)
      .in("status", ["open", "returning"])
      .gte("return_by", addDays(today, -1))
      .order("return_by", { ascending: true })
      .limit(100),
    supabase
      .from("v_memory_pages_current")
      .select("slug, title, kind, status, body, version, created_at, links")
      .eq("family_id", familyId)
      .or("slug.like.q-*,slug.like.money-call-*,kind.eq.goal")
      .limit(300),
  ]);

  // The migration ships unapplied. When the core tables are missing every read
  // fails the same way, so say it once instead of nine times.
  if (isMissingRelation(debtsRes.error) && isMissingRelation(accountsRes.error)) {
    return (
      <div className="mx-auto max-w-md space-y-4 pb-4">
        <h1 className="text-lg font-medium text-stone-800">Money</h1>
        <p className="rounded-2xl bg-white px-4 py-5 text-sm text-stone-600 ring-1 ring-stone-200" data-testid="finance-not-set-up">
          The money tables aren&apos;t set up in this database yet, so there&apos;s nothing to show. Once the finance migration is
          applied, debts, bills, budgets and accounts appear here.
        </p>
      </div>
    );
  }

  // Debts --------------------------------------------------------------------
  const debts: DebtRow[] = debtsRes.data ?? [];
  const lastSnapshots: Record<string, LastSnapshot> = {};
  for (const s of snapshotsRes.data ?? []) {
    if (!lastSnapshots[s.debt_id]) lastSnapshots[s.debt_id] = { as_of: s.as_of, balance_cents: s.balance_cents };
  }

  // Accounts -----------------------------------------------------------------
  const coverageById = new Map((coverageRes.data ?? []).map((c) => [c.account_id, c]));
  const rawAccounts = accountsRes.data ?? [];
  const accounts: AccountView[] = rawAccounts.map((a) => {
    const c = coverageById.get(a.id);
    return {
      id: a.id,
      name: a.name,
      institution_name: a.institution_name,
      last_four: a.last_four,
      owner_label: a.owner_label,
      type: a.type,
      balance_cents: a.balance_cents,
      last_txn_on: c?.last_txn_on ?? null,
      last_synced_at: c?.last_synced_at ?? null,
      is_stale: c?.is_stale === true,
      imported: a.enrollment_id === null || a.provider_account_id.startsWith("import:"),
    };
  });
  const accountLabel = new Map(
    rawAccounts.map((a) => [a.id, [a.institution_name, a.name].filter(Boolean).join(" ") + (a.last_four ? ` ••${a.last_four}` : "")])
  );
  const accountOptions: AccountOption[] = rawAccounts
    .filter((a) => a.status === "open")
    .map((a) => ({ id: a.id, type: a.type, label: `${accountLabel.get(a.id)} (${a.owner_label})` }));
  const enrollments: EnrollmentView[] = enrollmentsRes.data ?? [];

  // Groups -------------------------------------------------------------------
  // A family created after the migration has no groups or rules yet. Seed them
  // the first time this page sees that (fn_fin_seed_rules is idempotent and
  // seeds the groups too), then read again. Only when the read worked and came
  // back empty: a failed read is not "no groups".
  let groupsData = groupsRes.data ?? [];
  let groupsReadError: ReadError = groupsRes.error;
  let monthlyData = monthlyRes.data ?? [];
  let monthlyReadError: ReadError = monthlyRes.error;
  let seedError: string | null = null;
  if (!groupsRes.error && groupsData.length === 0) {
    const seeded = await supabase.rpc("fn_fin_seed_rules", { p_family_id: familyId });
    if (seeded.error) {
      seedError = isMissingRelation(seeded.error)
        ? "Couldn't set up budget groups: the seeding function isn't in this database yet."
        : `Couldn't set up this household's budget groups. Reload to try again. (${seeded.error.message})`;
    } else {
      const [g2, m2] = await Promise.all([
        supabase
          .from("fin_groups")
          .select("key, label, is_household, is_excluded, monthly_limit_cents, sort")
          .eq("family_id", familyId)
          .order("sort", { ascending: true }),
        supabase.from("v_fin_monthly_by_group").select("*").eq("family_id", familyId).eq("month", month),
      ]);
      groupsData = g2.data ?? [];
      groupsReadError = g2.error;
      monthlyData = m2.data ?? [];
      monthlyReadError = m2.error;
    }
  }

  const spentByKey = new Map(monthlyData.map((m) => [m.group_key, m]));
  const groups = groupsData;
  const lines: GroupLine[] = groups.map((g) => ({
    key: g.key,
    label: g.label,
    is_household: g.is_household,
    is_excluded: g.is_excluded,
    sort: g.sort,
    spent_cents: spentByKey.get(g.key)?.spent_cents ?? 0,
    limit_cents: g.monthly_limit_cents,
  }));
  // A group the view reports but fin_groups doesn't list still gets a line,
  // rather than its spending vanishing from the month.
  for (const m of monthlyData) {
    if (m.group_key && !groups.some((g) => g.key === m.group_key)) {
      lines.push({
        key: m.group_key,
        label: m.label ?? m.group_key,
        is_household: m.is_household ?? true,
        is_excluded: false,
        sort: m.sort ?? 999,
        spent_cents: m.spent_cents ?? 0,
        limit_cents: m.limit_cents,
      });
    }
  }
  const groupsError =
    seedError ?? readError("this month's groups", groupsReadError) ?? readError("this month's spending", monthlyReadError);

  // The month's rows behind each group total, for the expandable rows.
  const txnsByGroup: Record<string, GroupTxn[]> = {};
  for (const t of (monthTxnsRes.data ?? []) as GroupTxn[]) {
    (txnsByGroup[t.group_key] ??= []).push(t);
  }

  // Review -------------------------------------------------------------------
  const review: ReviewTxn[] = (reviewRes.data ?? []).map((t) => ({
    id: t.id,
    posted_on: t.posted_on,
    amount_cents: t.amount_cents,
    description: t.description,
    counterparty: t.counterparty,
    status: t.status,
    account_label: accountLabel.get(t.account_id) ?? null,
  }));

  // Cash flow and recent ---------------------------------------------------
  const flow = cashFlow((flowRes.data ?? []) as FlowRow[]);
  const monthLabel = month === currentMonth
    ? "this month"
    : new Date(`${month}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const groupLabel = new Map(groups.map((g) => [g.key, g.label]));
  const recent: RecentTxn[] = (recentRes.data ?? []).map((t) => ({
    id: t.id,
    posted_on: t.posted_on,
    amount_cents: t.amount_cents,
    description: t.description,
    counterparty: t.counterparty,
    status: t.status,
    account_id: t.account_id,
    group_label: t.group_key ? groupLabel.get(t.group_key) ?? t.group_key : null,
  }));
  const shortAccount = new Map(
    rawAccounts.map((a) => [a.id, a.name.replace(/\s*-\s*\d{3,4}\s*\(\d{3,4}\)\s*$/, "").replace(/\s*\.{3}\d{4}$/, "")])
  );

  // Upcoming, totals, breakdown ----------------------------------------------
  const recurring = historyRes.error ? [] : detectRecurring((historyRes.data ?? []) as HistoryRow[], today);
  const live = rawAccounts.filter((a) => a.balance_cents !== null && a.status === "open");
  const checkingLive = live.filter((a) => a.type === "depository").reduce((s2, a) => s2 + (a.balance_cents ?? 0), 0);
  const cardsLive = live.filter((a) => a.type === "credit").reduce((s2, a) => s2 + (a.balance_cents ?? 0), 0);
  const transfer = new Set(["card_payment", "not_spending", "investment", "pass_through", "ignored", "income"]);
  const monthRows = (monthTxnsRes.data ?? []) as Array<GroupTxn & { group_key: string }>;
  const largest: BreakdownTxn[] = monthRows
    .filter((t) => t.amount_cents > 0 && !transfer.has(t.group_key) && t.group_key !== "interest_fees")
    .sort((a, b) => b.amount_cents - a.amount_cents)
    .slice(0, 3);
  const fees: BreakdownTxn[] = monthRows.filter((t) => t.group_key === "interest_fees" && t.amount_cents > 0).slice(0, 5);
  const categorySpend = lines
    .filter((l) => !l.is_excluded && l.spent_cents !== 0)
    .map((l) => ({ key: l.key, label: l.label, spent_cents: l.spent_cents }));

  // Next 7 days: saved bills not yet paid, plus charges and paychecks that repeat in history.
  const weekEnd = addDays(today, 6);
  const saved: Demand[] = (billsDueRes.data ?? [])
    .filter((b) => b.due_on && b.due_on >= today && b.due_on <= weekEnd && !b.paid && b.amount_cents)
    .map((b) => ({ name: b.name ?? "Bill", due_on: b.due_on as string, amount_cents: b.amount_cents as number, kind: "bill" as const, source: "bill" as const }));
  const near = (a: Demand, r: { amount_cents: number; next_on: string }) =>
    Math.abs(a.amount_cents - r.amount_cents) <= Math.max(500, a.amount_cents * 0.1) &&
    Math.abs(Date.parse(a.due_on) - Date.parse(r.next_on)) <= 3 * 86_400_000;
  const repeating: Demand[] = recurring
    .filter((r) => r.next_on >= today && r.next_on <= weekEnd)
    .filter((r) => r.kind === "income" || !saved.some((b) => near(b, r)))
    .map((r) => ({ name: r.name, due_on: r.next_on, amount_cents: r.amount_cents, kind: r.kind, source: "recurring" as const }));
  const demands = [...saved, ...repeating].sort((a, b) => a.due_on.localeCompare(b.due_on) || b.amount_cents - a.amount_cents);

  // Money agent: questions waiting, the weekly call -----------------------------
  const agent = sortAgentPages((wikiRes.data ?? []) as WikiPage[]);
  const { household: hhLines, householdSpentCents, householdLimitCents } = splitGroups(lines);
  const overLines = nestGroups(hhLines)
    .map((e) =>
      e.kind === "line"
        ? { label: e.line.label, spent_cents: e.line.spent_cents, limit_cents: e.line.limit_cents }
        : { label: e.label, spent_cents: e.spent_cents, limit_cents: e.limit_cents }
    )
    .filter((o): o is { label: string; spent_cents: number; limit_cents: number } => o.limit_cents !== null && o.spent_cents > o.limit_cents);
  const cardDebts = debts.filter((d) => d.kind === "credit_card" && lastSnapshots[d.id]);
  const callPrompt = buildCallPrompt(
    {
      today,
      spentCents: householdSpentCents,
      limitCents: householdLimitCents,
      over: month === currentMonth ? overLines : [],
      cards: cardDebts.length
        ? {
            balanceCents: cardDebts.reduce((s2, d) => s2 + lastSnapshots[d.id].balance_cents, 0),
            limitCents: cardDebts.reduce((s2, d) => s2 + (d.credit_limit_cents ?? 0), 0),
          }
        : null,
      returnsDue: ((purchasesRes.data ?? []) as OpenPurchase[]).filter(
        (p) => p.status === "open" && Date.parse(p.return_by) - Date.parse(today) <= 7 * 86_400_000
      ).length,
    },
    agent
  );

  const series = spendSeries((historyRes.data ?? []) as Array<FlowRow & { posted_on: string }>, currentMonth, today);
  const nextPay = recurring.find((r) => r.kind === "income" && r.next_on >= today) ?? null;
  const payDays = nextPay ? Math.round((Date.parse(nextPay.next_on) - Date.parse(today)) / 86_400_000) : null;
  const paydayLabel = nextPay ? (payDays === 0 ? "Payday today" : `Payday in ${payDays} day${payDays === 1 ? "" : "s"}`) : null;

  return (
    <div className="mx-auto max-w-md space-y-6 pb-4">
      <header>
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-medium text-stone-800">Money</h1>
          <Link href="/finance/search" className="rounded-full px-3 py-1 text-xs text-stone-600 ring-1 ring-stone-200 active:bg-stone-100" data-testid="finance-search-link">
            Search
          </Link>
        </div>
        <p className="mt-0.5 text-xs text-stone-500">Cash flow, what&apos;s coming, the budget, then where it went.</p>
      </header>

      {month === currentMonth && !historyRes.error && !flowRes.error ? (
        <SpendHeader {...series} paydayLabel={paydayLabel} inCents={flow.inCents} outCents={flow.outCents} />
      ) : (
        <CashFlowCard
          inCents={flow.inCents}
          outCents={flow.outCents}
          monthLabel={monthLabel}
          error={readError("this month's cash flow", flowRes.error)}
        />
      )}

      <CashVsDemands
        cashCents={live.some((a) => a.type === "depository") ? checkingLive : null}
        demands={demands}
        today={today}
        cardBalanceCents={cardsLive}
        liveAccounts={live.length}
      />

      {purchasesRes.error && !isMissingRelation(purchasesRes.error) ? (
        <p className="px-1 text-sm text-stone-500">{readError("return windows", purchasesRes.error)}</p>
      ) : (
        <ReturnWindows items={(purchasesRes.data ?? []) as OpenPurchase[]} today={today} />
      )}

      {wikiRes.error ? (
        <p className="px-1 text-sm text-stone-500">{readError("the money agent's questions", wikiRes.error)}</p>
      ) : (
        <>
          <MoneyQuestions questions={agent.open.map((q) => ({ slug: q.slug, title: q.title, body: q.body }))} />
          <WeeklyMoneyCall
            prompt={callPrompt}
            calls={agent.calls.slice(0, 8).map((c) => ({ slug: c.slug, title: c.title, body: c.body }))}
            daysSince={daysSinceCall(agent.calls, today)}
            openQuestions={agent.open.length}
          />
        </>
      )}

      {historyRes.error ? (
        <p className="px-1 text-sm text-stone-500">{readError("history for upcoming bills", historyRes.error)}</p>
      ) : (
        <UpcomingCard items={recurring} checkingCents={live.some((a) => a.type === "depository") ? checkingLive : null} today={today} />
      )}

      <GroupsSection
        lines={lines}
        error={groupsError}
        month={month}
        prevParam={shiftMonth(month, -1).slice(0, 7)}
        nextParam={month < currentMonth ? nextMonthStart.slice(0, 7) : null}
        txnsByGroup={txnsByGroup}
        txnError={readError("this month's transactions", monthTxnsRes.error)}
      />

      <SpendingBreakdown categories={categorySpend} largest={largest} fees={fees} today={today} monthLabel={monthLabel} />

      {recentRes.error ? (
        <p className="px-1 text-sm text-stone-500">{readError("recent transactions", recentRes.error)}</p>
      ) : (
        <RecentTransactions
          txns={recent}
          accounts={rawAccounts.map((a) => ({ id: a.id, label: shortAccount.get(a.id) ?? a.name }))}
          today={today}
        />
      )}

      <CardUtilization debts={debts} lastSnapshots={lastSnapshots} />

      <DebtSection
        summary={summaryRes.data?.[0] ?? null}
        summaryError={readError("the debt total", summaryRes.error)}
        payoff={payoffRes.data ?? []}
        payoffError={readError("the payoff order", payoffRes.error)}
        debts={debts}
        debtsError={readError("your debts", debtsRes.error) ?? readError("logged balances", snapshotsRes.error)}
        lastSnapshots={lastSnapshots}
        accounts={accountOptions}
        currentMonth={currentMonth}
        today={today}
      />

      <BillsSection
        due={billsDueRes.data ?? []}
        dueError={readError("bills due soon", billsDueRes.error)}
        bills={(billsRes.data ?? []) as BillRow[]}
        billsError={readError("your bills", billsRes.error)}
        checkingCashCents={accountsRes.error ? null : checkingCash(rawAccounts)}
        accounts={accountOptions}
        debts={debts.map((d) => ({ id: d.id, name: d.name }))}
        today={today}
      />

      <NeedsReview
        txns={review}
        total={reviewRes.count ?? null}
        groups={groups.map((g) => ({ key: g.key, label: g.label }))}
        error={readError("transactions to review", reviewRes.error)}
      />

      <ChecksSection
        unmatched={unmatchedRes.data ?? []}
        unmatchedError={readError("the pension pass-through check", unmatchedRes.error)}
        stale={accounts.filter((a) => a.is_stale)}
        coverageError={readError("the account feed check", coverageRes.error)}
        hasAccounts={accounts.length > 0}
      />

      <AccountsSection
        accounts={accounts}
        accountsError={readError("accounts", accountsRes.error)}
        enrollments={enrollments}
        enrollmentsError={readError("bank connections", enrollmentsRes.error)}
        nowIso={now.toISOString()}
      />

      <ImportSection />
    </div>
  );
}

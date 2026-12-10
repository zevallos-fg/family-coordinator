import "server-only";
import { requireFamily } from "@/lib/auth/current-family";
import { financeClient, readAll } from "@/lib/finance/ui-server";
import { buildCallPrompt, sortAgentPages, type WikiPage } from "@/lib/finance/call";
import { cashFlow, spendSeries, isMissingRelation, localDate, budgetSpendKeys, monthFromParam, monthStart, nestGroups, GROUP_PARENTS, PARENT_ICON_KEY, shiftMonth, splitGroups, type FlowRow, type GroupLine } from "@/lib/finance/ui";
import type { GroupTxn } from "@/components/finance/GroupsSection";
import type { BreakdownTxn } from "@/components/finance/SpendingBreakdown";
import type { OpenPurchase } from "@/components/finance/ReturnWindows";
import { weekPlan } from "@/lib/finance/week";
import { incomeSources, leftover, type IncomeRow } from "@/lib/finance/leftover";
import { checkSection, parseSheet, sheetPlan, type BankAccount, type Section, type SheetPayload } from "@/lib/finance/sheet";

/** Which checking account each section of the cash-flow sheet ties to. */
const SECTION_ACCOUNT: Record<Section, { institution: RegExp; lastFour: string }> = {
  fz: { institution: /bank of america/i, lastFour: "0176" },
  ym: { institution: /wells fargo/i, lastFour: "1199" },
};
import { detectRecurring, type HistoryRow } from "@/lib/finance/recurring";
import { addDays } from "@/lib/finance/normalize";
import type { RecentTxn } from "@/components/finance/RecentTransactions";
import type {
  AccountOption,
  AccountView,
  DebtRow,
  EnrollmentView,
  LastSnapshot,
  ReviewTxn,
} from "@/components/finance/types";

const REVIEW_LIMIT = 50;

type ReadError = { code?: string; message: string } | null;

/** Which read failed, in a sentence, with "not set up" kept apart from "failed". */
export function readError(what: string, error: ReadError): string | null {
  if (!error) return null;
  if (isMissingRelation(error)) return `Couldn't load ${what}: the money tables aren't set up in this database yet.`;
  return `Couldn't load ${what}. Reload to try again. (${error.message})`;
}


/**
 * Everything the Money pages read, in one pass: every read goes through the
 * authenticated server client, so RLS scopes it to this family; the family_id
 * filters are belt and braces, not the control. Each Money page renders the
 * part it needs.
 */
export async function loadMoney(searchParams: Promise<{ month?: string | string[] }>) {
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
    sheetRes,
    checkingTxnsRes,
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
    // The newest read of the cash-flow Google Sheet.
    supabase
      .from("fin_sheet_snapshots")
      .select("payload, taken_at, sheet_id, tab")
      .eq("family_id", familyId)
      .order("taken_at", { ascending: false })
      .limit(1),
    // Ten weeks of checking-account lines, to rebuild each Friday's balance for the sheet's tie-out.
    readAll<{ posted_on: string; amount_cents: number; account_id: string; status: string }>((from, to) =>
      supabase
        .from("fin_transactions")
        .select("posted_on, amount_cents, account_id, status")
        .eq("family_id", familyId)
        .gte("posted_on", addDays(today, -70))
        .order("posted_on", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);

  // The migration ships unapplied. When the core tables are missing every read
  // fails the same way, so say it once instead of nine times.
  if (isMissingRelation(debtsRes.error) && isMissingRelation(accountsRes.error)) {
    return { notSetUp: true as const };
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
  // One definition of "spent" everywhere: the budget's household lines.
  const counted = budgetSpendKeys(lines);
  const monthRows = (monthTxnsRes.data ?? []) as Array<GroupTxn & { group_key: string }>;
  const largest: BreakdownTxn[] = monthRows
    .filter((t) => t.amount_cents > 0 && counted.has(t.group_key))
    .sort((a, b) => b.amount_cents - a.amount_cents)
    .slice(0, 3);
  const fees: BreakdownTxn[] = monthRows.filter((t) => t.group_key === "interest_fees" && t.amount_cents > 0).slice(0, 5);
  const categorySpend = nestGroups(splitGroups(lines).household)
    .map((e) =>
      e.kind === "line"
        ? { key: e.line.key, label: e.line.label, spent_cents: e.line.spent_cents }
        : { key: PARENT_ICON_KEY[e.label] ?? e.label, label: e.label, spent_cents: e.spent_cents }
    )
    .filter((c) => c.spent_cents !== 0);

  // Next 7 days: checking, saved bills, repeating charges and paychecks, as one plan.
  const cashAccounts = live
    .filter((a) => a.type === "depository")
    .map((a) => ({ name: shortAccount.get(a.id) ?? a.name, balance_cents: a.balance_cents ?? 0 }));
  // The cash-flow sheet, checked against each person's checking account.
  const sheetRow = sheetRes.error ? null : (sheetRes.data?.[0] ?? null);
  const sheetWeeks = sheetRow ? parseSheet(sheetRow.payload as SheetPayload) : [];
  const checkingFor = (section: Section): BankAccount | null => {
    const rule = SECTION_ACCOUNT[section];
    const matches = rawAccounts.filter(
      (a) => a.type === "depository" && rule.institution.test(a.institution_name ?? "") && (a.last_four ?? "").padStart(4, "0") === rule.lastFour
    );
    const live = matches.find((a) => a.balance_cents !== null && a.status === "open");
    if (!live) return null;
    const ids = new Set(matches.map((a) => a.id));
    // The bank's balance is the posted (ledger) balance, so pending lines are left out of the walk-back.
    const txns = (checkingTxnsRes.data ?? []).filter((t) => ids.has(t.account_id) && t.status !== "pending");
    return { balanceCents: live.balance_cents ?? 0, txns, firstOn: txns[0]?.posted_on ?? null };
  };
  const sheetAccounts = { fz: checkingFor("fz"), ym: checkingFor("ym") };
  const sheet = sheetRow
    ? {
        takenAt: sheetRow.taken_at as string,
        checks: (["fz", "ym"] as const).map((sec) => checkSection(sheetWeeks, sec, checkingTxnsRes.error ? null : sheetAccounts[sec], today)),
      }
    : null;
  // The sheet's plan from this week through four weeks out: the source of what's paid and what's due.
  const planned = sheetRow && !checkingTxnsRes.error ? sheetPlan(sheetWeeks, today, addDays(today, 27), sheetAccounts) : null;

  const week = weekPlan({
    today,
    accounts: accountsRes.error ? null : cashAccounts,
    savedDue: billsDueRes.data ?? [],
    planned,
    recurring,
  });
  const week14 = weekPlan({
    today,
    accounts: accountsRes.error ? null : cashAccounts,
    savedDue: billsDueRes.data ?? [],
    planned,
    recurring,
    days: 14,
  });

  // Month-end left over: this month's pay against every budget, each overspend taking a bite.
  const history = (historyRes.data ?? []) as IncomeRow[];
  const extraInCents = history
    .filter((r) => r.group_key === "misc_income" && r.amount_cents < 0 && r.posted_on.startsWith(currentMonth.slice(0, 7)))
    .reduce((s2, r) => s2 - r.amount_cents, 0);
  const childLabels: Record<string, string> = {};
  for (const l of lines) if (GROUP_PARENTS[l.key]) childLabels[l.key] = `${GROUP_PARENTS[l.key]} · ${l.label}`;
  const monthLeft =
    month === currentMonth && !historyRes.error ? leftover(lines, incomeSources(history, currentMonth), extraInCents, childLabels) : null;
  const income = incomeSources(history, currentMonth);

  const cardsWithBalance = debts.filter((d) => d.kind === "credit_card" && lastSnapshots[d.id]);
  const cardDebt = cardsWithBalance.length
    ? {
        balanceCents: cardsWithBalance.reduce((s2, d) => s2 + lastSnapshots[d.id].balance_cents, 0),
        cards: cardsWithBalance.filter((d) => lastSnapshots[d.id].balance_cents > 0).length,
      }
    : null;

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

  const series = spendSeries((historyRes.data ?? []) as Array<FlowRow & { posted_on: string }>, currentMonth, today, counted);

  return {
    notSetUp: false as const,
    month, currentMonth, today, now, monthLabel, nextMonthStart,
    historyRes, flowRes, purchasesRes, wikiRes, monthTxnsRes, recentRes, summaryRes, payoffRes, debtsRes, snapshotsRes,
    billsDueRes, billsRes, accountsRes, reviewRes, unmatchedRes, coverageRes, enrollmentsRes,
    series, flow, lines, groups, groupsError, txnsByGroup, categorySpend, largest, fees, counted,
    week, week14, sheet, sheetRes, cardDebt, recurring, cashAccounts, monthLeft, income,
    agent, callPrompt,
    recent, rawAccounts, shortAccount, debts, lastSnapshots, accountOptions, review, accounts, enrollments,
  };
}

export type MoneyData = Extract<Awaited<ReturnType<typeof loadMoney>>, { notSetUp: false }>;

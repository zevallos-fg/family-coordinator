/**
 * Budget-group rule matcher. A pure mirror of fn_fin_apply_rules
 * (supabase/migrations/20261209170000_finance.sql, section 13), used by
 * the import route (which decides the Rocket Money fallback before insert) and
 * by tests and previews.
 *
 * - a rule matches when match_text is a case-insensitive substring of the
 *   description (SQL: strpos(upper(description), upper(match_text)) > 0) and
 *   every optional field agrees: owner_label exact, account_type, absolute amount
 * - first match wins, ordered by priority, then longer match_text, then
 *   match_text, then id
 * - 'manual' rows are never touched; 'rule' rows with no matching rule go back
 *   to needs-review; 'default' rows (Rocket Money fallback) keep their group
 *   until a rule matches, then the rule replaces it
 */

import type { AccountType } from "./normalize";

export type GroupSource = "rule" | "manual" | "default";

export interface Rule {
  id?: string;
  priority: number;
  match_text: string;
  group_key: string;
  owner_label?: string | null;
  account_type?: string | null;
  amount_cents?: number | null;
}

export interface MatchInput {
  description: string;
  amount_cents: number;
  owner_label?: string | null;
  account_type?: AccountType | string | null;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function sortRules<R extends Rule>(rules: readonly R[]): R[] {
  return [...rules].sort(
    (a, b) =>
      a.priority - b.priority ||
      b.match_text.length - a.match_text.length ||
      cmp(a.match_text, b.match_text) ||
      cmp(a.id ?? "", b.id ?? "")
  );
}

export function ruleMatches(rule: Rule, txn: MatchInput): boolean {
  // Runs of spaces count as one: banks pad descriptions ("ZELLE TO  RENATO").
  const squash = (x: string) => x.toUpperCase().replace(/\s+/g, " ");
  const needle = squash(rule.match_text);
  if (!needle.trim() || !squash(txn.description).includes(needle)) return false;
  if (rule.owner_label != null && rule.owner_label !== txn.owner_label) return false;
  if (rule.account_type != null && rule.account_type !== txn.account_type) return false;
  if (rule.amount_cents != null && Math.abs(rule.amount_cents) !== Math.abs(txn.amount_cents)) {
    return false;
  }
  return true;
}

/** First matching rule's group, or null. Pass rules already sorted for speed, or not. */
export function matchGroup(rules: readonly Rule[], txn: MatchInput, presorted = false): string | null {
  for (const rule of presorted ? rules : sortRules(rules)) {
    if (ruleMatches(rule, txn)) return rule.group_key;
  }
  return null;
}

/**
 * Rocket Money category -> group key, used only for Rocket Money imports and
 * only when no rule matched. Keys are the exact category labels Rocket Money
 * exports, per the contract.
 */
export const ROCKET_MONEY_CATEGORY_MAP: Readonly<Record<string, string>> = {
  Groceries: "groceries",
  "Dining & Drinks": "dining",
  Shopping: "shopping",
  "Shopping - Y": "shopping",
  "Shopping - F": "shopping",
  "Home & Garden": "shopping",
  Gifts: "shopping",
  "Personal Care": "shopping",
  "Auto & Transport": "transport",
  "Auto Insurance": "transport",
  Subscriptions: "subscriptions",
  "Software & Tech": "subscriptions",
  "Entertainment & Rec.": "subscriptions",
  Medical: "health",
  "Health & Wellness": "health",
  "Travel & Vacation": "travel",
  Leo: "kids",
  Education: "kids",
  "Family Care": "kids",
  "Bills & Utilities": "housing",
  "Loan Payment": "debt",
  "Student Loan - F": "debt",
  "Loan Repayment Da": "debt",
  Fees: "interest_fees",
  Business: "bankforge",
  "Move In": "one_off",
  Taxes: "one_off",
  Legal: "one_off",
  "Credit Card Payment": "not_spending",
  "Internal Transfers": "not_spending",
  Income: "not_spending",
  Investment: "not_spending",
};

export function rocketMoneyCategoryGroup(category: string | null | undefined): string | null {
  if (!category) return null;
  return ROCKET_MONEY_CATEGORY_MAP[category.trim()] ?? null;
}

export interface Assignment {
  group_key: string | null;
  group_source: GroupSource | null;
}

/**
 * Rule first; for Rocket Money rows, the category fallback second
 * (group_source 'default'); otherwise null (needs review).
 */
export function assignGroup(
  rules: readonly Rule[],
  txn: MatchInput,
  opts: { rocketMoneyCategory?: string | null; presorted?: boolean } = {}
): Assignment {
  const byRule = matchGroup(rules, txn, opts.presorted);
  if (byRule) return { group_key: byRule, group_source: "rule" };
  const fallback = rocketMoneyCategoryGroup(opts.rocketMoneyCategory);
  if (fallback) return { group_key: fallback, group_source: "default" };
  return { group_key: null, group_source: null };
}

/**
 * What fn_fin_apply_rules does to one existing row: the mirror for previews
 * and tests. Returns the row's assignment after a rules run.
 */
export function reapplyRules(
  rules: readonly Rule[],
  txn: MatchInput & Assignment,
  presorted = false
): Assignment {
  if (txn.group_source === "manual") return { group_key: txn.group_key, group_source: "manual" };
  const byRule = matchGroup(rules, txn, presorted);
  if (byRule) return { group_key: byRule, group_source: "rule" };
  if (txn.group_source === "default") return { group_key: txn.group_key, group_source: "default" };
  return { group_key: null, group_source: null };
}

/**
 * The seed rules exactly as fn_fin_seed_rules writes them (same text, group
 * and priority), so tests run against what a family actually gets:
 *   10 LOAN REPAYMENT (beats the pass-through Zelles) · 20 interest and fees ·
 *   30 pension pass-through · 40 lenders · 50 card payments, payroll, own
 *   transfers · 100 merchants. No bare AUTOPAY rule: an unknown biller's
 *   autopay goes to Needs review instead of leaving spending.
 * Both 'CREDIT CRD EPAY' (contract) and 'CREDIT CRD DES:EPAY' (what the bank
 * actually writes) are seeded.
 */
const seed = (priority: number, group_key: string, texts: string[]): Rule[] =>
  texts.map((match_text) => ({ priority, group_key, match_text }));

export const SEED_RULES: readonly Rule[] = [
  ...seed(10, "debt", ["LOAN REPAYMENT"]),
  ...seed(20, "interest_fees", [
    "INTEREST CHARGE", "INTEREST CHARGED", "LATE FEE", "PAST DUE FEE", "OVERDRAFT ITEM FEE",
  ]),
  ...seed(30, "pass_through", ["BANCOLOMBIA", "ZELLE TO MARINO HERNAN", "ZELLE TO LEYTON YOLANDA"]),
  ...seed(40, "debt", ["HAPPENBANK", "LENDINGCLUB", "SETOYOTA", "DEPT EDUCATION", "NELNET"]),
  ...seed(50, "not_spending", [
    "CREDIT CRD EPAY", "CREDIT CRD DES:EPAY", "CITI CARD ONLINE", "DISCOVER CAP ONE",
    "CAPITAL ONE DES:MOBILE PMT", "BANK OF AMERICA CREDIT CARD BILL PAYMENT", "PAYMENT THANK YOU",
    "PAYROLL", "TRUIST PAY", "ZELLE PAYMENT TO YENNY", "ZELLE TO ZEVALLOS FERNANDO",
    "ZELLE FROM FERNANDO ZEVALLOS", "ZELLE PAYMENT FROM YENNY", "FIDELITY",
    "OVERDRAFT PROTECTION", "WELLS FARGO REWARDS",
  ]),
  ...seed(100, "housing", [
    "BILT PAYMENT", "ZELLE TO RENATO", "FPL DIRECT", "USAA INSURANCE", "LEMONADE",
    "ATT MONTHKY BILL", "ATT MONTHLY BILL",
  ]),
  ...seed(100, "kids", ["BRGHTWHL", "ROOTS MONTESSORI", "CORDBLOOD", "DOULA", "IBCLC"]),
  ...seed(100, "bankforge", [
    "SUPABASE", "FLY.IO", "FIRECRAWL", "DATAFORSEO", "OPENAI", "ANTHROPIC", "SCRAPEGRAPHAI",
    "GITHUB", "INNGEST", "GODADDY", "OBSIDIAN", "VERCEL", "LINKEDIN",
  ]),
  ...seed(100, "groceries", ["PUBLIX", "WHOLEFDS", "COSTCO WHSE", "TRADER JOE", "ALDI"]),
  ...seed(100, "transport", ["COSTCO GAS", "CHEVRON", "SHELL", "EXXON", "CAR WASH", "PARKING", "SUNPASS"]),
  ...seed(100, "dining", ["CHIPOTLE", "STARBUCKS", "SHAKE SHACK", "TST*", "SQ *", "BURGER KING"]),
  ...seed(100, "subscriptions", ["HULU", "NETFLIX", "SPOTIFY", "ROCKET MONEY", "APPLE.COM/BILL"]),
];

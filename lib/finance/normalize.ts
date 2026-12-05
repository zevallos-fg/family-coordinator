/**
 * Money and sign normalization. Pure; no I/O.
 *
 * Our convention everywhere (docs/finance/CONTRACT.md): integer cents,
 * positive = money out of the household, negative = money in.
 */

export type AccountType = "depository" | "credit";

/**
 * Parse a decimal money string into integer cents without going through a
 * float. Accepts "1234.5", "-86.46", "+3", "$4,665.89", "(12.00)" (accounting
 * negative), and "4,665.89" with thousands separators. More than two decimals
 * round half away from zero on the third digit.
 *
 * Returns null for an empty or unparseable string, so a bad cell is reported
 * by the caller instead of becoming $0.00.
 */
export function parseCents(input: string | null | undefined): number | null {
  if (input == null) return null;
  let s = String(input).trim();
  if (!s) return null;

  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  const m = /^([+-])?\s*\$?\s*([0-9][0-9,]*|)(?:\.([0-9]+))?$/.exec(s);
  if (!m) return null;
  const [, sign, intRaw, fracRaw = ""] = m;
  if (!intRaw && !fracRaw) return null;
  // Thousands separators must be in groups of three, or "1,2" would read as 12.
  if (intRaw.includes(",") && !/^[0-9]{1,3}(,[0-9]{3})*$/.test(intRaw)) return null;
  if (sign === "-") negative = !negative;

  const whole = intRaw.replace(/,/g, "") || "0";
  const frac2 = (fracRaw + "00").slice(0, 2);
  const roundUp = fracRaw.length > 2 && fracRaw.charCodeAt(2) >= 53; // '5'

  const cents = BigInt(whole) * BigInt(100) + BigInt(frac2) + (roundUp ? BigInt(1) : BigInt(0));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const n = Number(cents);
  return negative && n !== 0 ? -n : n;
}

/** Teller transaction, as documented at https://teller.io/docs/api/account/transactions/ */
export interface TellerTransaction {
  id: string;
  account_id: string;
  /** "The signed amount of the transaction as a string." */
  amount: string;
  /** ISO 8601 date */
  date: string;
  /** Unprocessed description as it appears on the bank statement. */
  description: string;
  details?: {
    processing_status?: "pending" | "complete";
    category?: string | null;
    counterparty?: { name?: string | null; type?: string | null } | null;
  } | null;
  /** "posted" | "pending" */
  status: string;
  running_balance?: string | null;
  type?: string;
  links?: { self?: string; account?: string };
}

export interface TellerBalance {
  account_id: string;
  /** https://teller.io/docs/api/account/balances/ — strings, either may be null, at least one present. */
  ledger: string | null;
  available: string | null;
}

export interface NormalizedTxn {
  provider_txn_id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  provider_category: string | null;
  status: "posted" | "pending";
}

/**
 * Teller amount -> our sign.
 *
 * Teller's reference only says the amount is "signed"
 * (https://teller.io/docs/api/account/transactions/) and does not state the
 * direction per account type. The convention used here is the one a production
 * Teller integration documents in code (midday-ai/midday,
 * packages/banking/src/providers/teller/transform.ts): on depository accounts a
 * negative amount is money leaving the account; on credit accounts a positive
 * amount is a charge (money out) and a negative one is a payment or refund.
 * So: depository flips, credit keeps. Confirm against sandbox data before
 * trusting a month-end number.
 */
export function tellerAmountToCents(amount: string, accountType: AccountType): number {
  const cents = parseCents(amount);
  if (cents === null) throw new Error("Teller transaction amount is not a number");
  const ours = accountType === "depository" ? -cents : cents;
  return ours === 0 ? 0 : ours; // no -0
}

export function normalizeTellerTransaction(
  txn: TellerTransaction,
  accountType: AccountType
): NormalizedTxn {
  if (!/^\d{4}-\d{2}-\d{2}/.test(txn.date ?? "")) {
    throw new Error("Teller transaction date is not ISO 8601");
  }
  const counterparty = txn.details?.counterparty?.name?.trim() || null;
  return {
    provider_txn_id: txn.id,
    posted_on: txn.date.slice(0, 10),
    amount_cents: tellerAmountToCents(txn.amount, accountType),
    description: (txn.description ?? "").trim() || counterparty || "(no description)",
    counterparty,
    provider_category: txn.details?.category ?? null,
    status: txn.status === "pending" ? "pending" : "posted",
  };
}

/**
 * Teller balance -> fin_accounts.balance_cents.
 *
 * Ledger first ("the total amount of funds in the account"), available as the
 * fallback. Depository balances are stored as cash held (positive). Credit
 * balances are stored as amount owed (positive), which is how Teller returns
 * card debt in practice per the integration cited above; Teller's own page does
 * not say. A negative credit balance (an overpaid card) is kept as negative.
 */
export function tellerBalanceToCents(balance: TellerBalance): number | null {
  return parseCents(balance.ledger) ?? parseCents(balance.available);
}

/** Today's date in the household's time zone, YYYY-MM-DD. */
export function localDate(now: Date = new Date(), timeZone = "America/New_York"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a), both YYYY-MM-DD. */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
  );
}

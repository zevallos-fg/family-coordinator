/**
 * CSV import parsers: Rocket Money exports and Bank of America checking
 * statements. Pure apart from hashing; the route does the writes.
 *
 * Output rows are already in our sign (positive = money out) and carry a
 * deterministic provider_txn_id, so re-importing an overlapping file inserts
 * nothing new: the upsert on (account_id, provider_txn_id) skips them.
 */

import { createHash } from "node:crypto";
import type { AccountType } from "./normalize";
import { parseCents } from "./normalize";

export type ImportSource = "rocket_money" | "bofa_statement";

/** RFC 4180-style CSV: quoted fields, "" escapes, commas and newlines inside quotes, CRLF or LF, BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;

  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      quoted = true;
      i++;
    } else if (c === ",") {
      row.push(field);
      field = "";
      i++;
    } else if (c === "\r" || c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += c === "\r" && src[i + 1] === "\n" ? 2 : 1;
    } else {
      field += c;
      i++;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export const ROCKET_MONEY_HEADER = [
  "Date", "Original Date", "Account Type", "Account Name", "Account Number",
  "Institution Name", "Name", "Custom Name", "Amount", "Description", "Category",
  "Note", "Ignored From", "Tax Deductible", "Transaction Tags",
] as const;

export const BOFA_HEADER = ["Date", "Description", "Amount", "Running Bal."] as const;

export interface ImportAccount {
  institution: string;
  name: string;
  type: AccountType;
  last_four: string | null;
  /** fin_accounts.provider_account_id for an import account. */
  provider_account_id: string;
}

export interface ImportRow {
  account: ImportAccount;
  provider_txn_id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  provider_category: string | null;
  /** Rocket Money's Category, for the group fallback. Null for bank statements. */
  rocket_money_category: string | null;
  line: number;
}

export interface ParseResult {
  source: ImportSource;
  rows: ImportRow[];
  /** Rocket Money rows with Ignored From set. */
  ignored: number;
  /** Rows that could not be read, by 1-based line number. */
  invalid: { line: number; reason: string }[];
}

export class ImportFormatError extends Error {}

const norm = (s: string) => s.trim().toLowerCase();

function headerMatches(cells: string[], expected: readonly string[]): boolean {
  return expected.every((h, i) => norm(cells[i] ?? "") === norm(h));
}

/** Which parser a file needs, from its content. */
export function detectSource(rows: string[][]): ImportSource | null {
  if (rows[0] && headerMatches(rows[0], ROCKET_MONEY_HEADER)) return "rocket_money";
  if (findBofaHeader(rows) >= 0) return "bofa_statement";
  return null;
}

/** YYYY-MM-DD or M/D/YYYY (also M/D/YY) -> YYYY-MM-DD, else null. */
export function parseDate(s: string): string | null {
  const t = s.trim();
  let y: number, m: number, d: number;
  let iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) {
    [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else {
    iso = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
    if (!iso) return null;
    [m, d, y] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    if (y < 100) y += 2000;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

export function importAccount(
  institution: string,
  name: string,
  type: AccountType,
  lastFour: string | null
): ImportAccount {
  const inst = institution.trim() || "Unknown institution";
  const nm = name.trim() || "Imported account";
  return {
    institution: inst,
    name: nm,
    type,
    last_four: lastFour,
    provider_account_id: `import:${inst}:${nm}`,
  };
}

/**
 * Dedupe identity, per the contract: (account, posted_on, amount_cents,
 * description). Used to count occurrences within one file.
 */
export function dedupeKey(
  providerAccountId: string,
  postedOn: string,
  amountCents: number,
  description: string
): string {
  return [providerAccountId, postedOn, String(amountCents), description.trim()].join("|");
}

/**
 * Synthetic provider_txn_id for imported (and manually entered) rows:
 *   'import:' + sha256_hex(posted_on + '|' + amount_cents + '|' + trim(description))
 * The unique key (account_id, provider_txn_id) then dedupes, so the account is
 * not part of the hash. The 2nd, 3rd... identical row in one file appends
 * '#2', '#3' to the hashed text, so two identical coffees on one day stay two
 * rows while a re-import of the same file still inserts nothing. In SQL:
 *   'import:' || encode(extensions.digest(posted_on::text || '|' || amount_cents || '|' || trim(description), 'sha256'), 'hex')
 */
export function syntheticTxnId(
  postedOn: string,
  amountCents: number,
  description: string,
  occurrence = 1
): string {
  const base = `${postedOn}|${amountCents}|${description.trim()}`;
  const input = occurrence > 1 ? `${base}#${occurrence}` : base;
  return `import:${createHash("sha256").update(input, "utf8").digest("hex")}`;
}

function assignIds(rows: Omit<ImportRow, "provider_txn_id">[]): ImportRow[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const key = dedupeKey(r.account.provider_account_id, r.posted_on, r.amount_cents, r.description);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...r, provider_txn_id: syntheticTxnId(r.posted_on, r.amount_cents, r.description, n) };
  });
}

function lastFour(s: string): string | null {
  const digits = s.replace(/\D/g, "");
  return digits ? digits.slice(-4) : null;
}

/**
 * Rocket Money export. Amount is already positive = money out. Rows with
 * Ignored From set are skipped (Rocket Money's own "not spending" flag).
 * Description (the bank's text) is preferred over Name for rule matching.
 */
export function parseRocketMoney(text: string): ParseResult {
  const rows = parseCsv(text);
  if (!rows[0] || !headerMatches(rows[0], ROCKET_MONEY_HEADER)) {
    throw new ImportFormatError("This is not a Rocket Money export: the header row does not match.");
  }
  const col = Object.fromEntries(ROCKET_MONEY_HEADER.map((h, i) => [h, i])) as Record<
    (typeof ROCKET_MONEY_HEADER)[number],
    number
  >;
  const out: Omit<ImportRow, "provider_txn_id">[] = [];
  const invalid: ParseResult["invalid"] = [];
  let ignored = 0;

  rows.slice(1).forEach((cells, idx) => {
    const line = idx + 2;
    if (cells.every((c) => c.trim() === "")) return;
    const get = (h: (typeof ROCKET_MONEY_HEADER)[number]) => (cells[col[h]] ?? "").trim();

    if (get("Ignored From")) {
      ignored++;
      return;
    }
    const posted = parseDate(get("Date"));
    if (!posted) return void invalid.push({ line, reason: "unreadable date" });
    const amount = parseCents(get("Amount"));
    if (amount === null) return void invalid.push({ line, reason: "unreadable amount" });

    const description = get("Description") || get("Name");
    if (!description) return void invalid.push({ line, reason: "no description" });
    const type: AccountType = /credit/i.test(get("Account Type")) ? "credit" : "depository";

    out.push({
      account: importAccount(get("Institution Name"), get("Account Name"), type, lastFour(get("Account Number"))),
      posted_on: posted,
      amount_cents: amount,
      description,
      counterparty: get("Custom Name") || get("Name") || null,
      provider_category: get("Category") || null,
      rocket_money_category: get("Category") || null,
      line,
    });
  });

  return { source: "rocket_money", rows: assignIds(out), ignored, invalid };
}

function findBofaHeader(rows: string[][]): number {
  return rows.findIndex((r, i) => i < 30 && headerMatches(r, BOFA_HEADER));
}

/**
 * Bank of America checking statement CSV: a summary block, a blank line, then
 * `Date,Description,Amount,Running Bal.` (line 8 in BofA's export; found by
 * content, not position). Amount negative = money out, so the sign flips. The
 * "Beginning balance" row has no amount and is skipped.
 */
export function parseBofaStatement(
  text: string,
  account: { name: string; institution?: string; last_four?: string | null }
): ParseResult {
  const rows = parseCsv(text);
  const h = findBofaHeader(rows);
  if (h < 0) {
    throw new ImportFormatError(
      "This is not a Bank of America statement: no Date,Description,Amount,Running Bal. header."
    );
  }
  const acct = importAccount(account.institution ?? "Bank of America", account.name, "depository", account.last_four ?? null);
  const out: Omit<ImportRow, "provider_txn_id">[] = [];
  const invalid: ParseResult["invalid"] = [];

  rows.slice(h + 1).forEach((cells, idx) => {
    const line = h + idx + 2;
    if (cells.every((c) => c.trim() === "")) return;
    const [dateCell = "", descCell = "", amountCell = ""] = cells;
    const description = descCell.trim();
    if (!amountCell.trim() && /^beginning balance/i.test(description)) return;

    const posted = parseDate(dateCell);
    if (!posted) return void invalid.push({ line, reason: "unreadable date" });
    const amount = parseCents(amountCell);
    if (amount === null) return void invalid.push({ line, reason: "unreadable amount" });
    if (!description) return void invalid.push({ line, reason: "no description" });

    out.push({
      account: acct,
      posted_on: posted,
      amount_cents: amount === 0 ? 0 : -amount,
      description,
      counterparty: null,
      provider_category: null,
      rocket_money_category: null,
      line,
    });
  });

  return { source: "bofa_statement", rows: assignIds(out), ignored: 0, invalid };
}

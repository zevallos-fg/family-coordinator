import "server-only";

import { localDate, type AccountType, type NormalizedTxn } from "./normalize";

/**
 * SimpleFIN Bridge client. Read-only by protocol: the only calls are the
 * one-time claim (POST to the URL inside the setup token) and GET /accounts.
 * Spec: https://www.simplefin.org/protocol.html
 * Developer guide: https://beta-bridge.simplefin.org/info/developers
 *
 * The access URL carries the credential (https://user:pass@host/simplefin).
 * It is never logged, echoed or returned: it goes from claim straight into
 * Vault, and comes back out only inside syncEnrollment.
 */

/** Only SimpleFIN's own hosts may be claimed or fetched. Stops a pasted token from aiming the server elsewhere. */
const ALLOWED_HOST = /(^|\.)simplefin\.org$/i;
const TIMEOUT_MS = 30_000;
/**
 * How far back each sync asks the bridge for. The bridge now warns past 45 days
 * ("exceeds recommended range of 45 days ... may be capped"), and older history
 * is already stored (CSV imports, earlier syncs), so 45 keeps the warning off.
 * A bank linked later gets its last 45 days; older months come from a CSV import.
 */
export const MAX_WINDOW_DAYS = 45;

export class SimpleFinError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** True when the bridge refused the credential: only a new setup token fixes it. */
    readonly disconnected = false
  ) {
    super(message);
    this.name = "SimpleFinError";
  }
}

const URL_CRED_PATTERN = /https?:\/\/[^\s/@]+:[^\s/@]+@/gi;
const BASIC_PATTERN = /Basic\s+[A-Za-z0-9+/=]{8,}/gi;

/**
 * Text that is safe to log, store or show: known secrets, credentials in URLs
 * and Basic headers are redacted, control characters stripped, length capped.
 */
export function sanitize(text: unknown, secrets: readonly (string | null | undefined)[] = []): string {
  let s = typeof text === "string" ? text : text instanceof Error ? text.message : String(text ?? "");
  for (const secret of secrets) {
    if (secret && secret.length >= 4) s = s.split(secret).join("[redacted]");
  }
  s = s.replace(URL_CRED_PATTERN, "https://[redacted]@").replace(BASIC_PATTERN, "Basic [redacted]");
  s = s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return s.length > 300 ? `${s.slice(0, 297)}...` : s;
}

function allowedUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !ALLOWED_HOST.test(u.hostname)) return null;
  return u;
}

/** The claim URL inside a setup token, or null if the token isn't one. */
export function claimUrlFromSetupToken(setupToken: string): URL | null {
  const compact = setupToken.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/=_-]{16,2048}$/.test(compact)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(compact, "base64").toString("utf8");
  } catch {
    return null;
  }
  const u = allowedUrl(decoded);
  return u && !u.username && !u.password ? u : null;
}

/** Validates an access URL: https, a SimpleFIN host, and credentials present. */
export function parseAccessUrl(accessUrl: string): { base: string; authorization: string } | null {
  const u = allowedUrl(accessUrl);
  if (!u || !u.username || !u.password) return null;
  const user = decodeURIComponent(u.username);
  const pass = decodeURIComponent(u.password);
  u.username = "";
  u.password = "";
  const base = u.toString().replace(/\/+$/, "");
  return { base, authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}` };
}

async function timedFetch(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, redirect: "error", cache: "no-store" });
  } catch (e) {
    throw new SimpleFinError(`Could not reach SimpleFIN: ${sanitize(e)}`, 0);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exchange a setup token for the access URL. A setup token works once:
 * after this call, only the returned access URL works.
 */
export async function claimSetupToken(setupToken: string): Promise<string> {
  const claim = claimUrlFromSetupToken(setupToken);
  if (!claim) throw new SimpleFinError("That isn't a SimpleFIN setup token.", 400);
  const res = await timedFetch(claim.toString(), { method: "POST", headers: { "Content-Length": "0" } });
  const body = (await res.text()).trim();
  if (res.status === 403) {
    throw new SimpleFinError("SimpleFIN refused that token. It may already have been used; create a new one.", 403);
  }
  if (!res.ok) throw new SimpleFinError(`SimpleFIN returned ${res.status} for the claim.`, res.status);
  if (!parseAccessUrl(body)) throw new SimpleFinError("SimpleFIN's answer wasn't an access URL.", 502, false);
  return body;
}

export interface SfTransaction {
  id: string;
  posted: number;
  amount: string;
  description: string;
  payee?: string | null;
  memo?: string | null;
  transacted_at?: number | null;
  pending?: boolean;
}

export interface SfAccount {
  id: string;
  name: string;
  currency: string;
  balance: string;
  "available-balance"?: string;
  "balance-date": number;
  org?: { name?: string; domain?: string } | null;
  transactions?: SfTransaction[];
}

export interface SfAccountSet {
  accounts: SfAccount[];
  /** Messages the bridge says to show the user (e.g. a bank needing re-auth). */
  messages: string[];
}

/** GET /accounts with transactions from `startDate` (YYYY-MM-DD) on, pending included. */
export async function fetchAccounts(accessUrl: string, startDate: string): Promise<SfAccountSet> {
  const parsed = parseAccessUrl(accessUrl);
  if (!parsed) throw new SimpleFinError("The stored SimpleFIN access URL is not valid. Connect again.", 400, true);
  const start = Math.floor(Date.parse(`${startDate}T00:00:00Z`) / 1000);
  const url = `${parsed.base}/accounts?start-date=${start}&pending=1`;
  const res = await timedFetch(url, { method: "GET", headers: { Authorization: parsed.authorization, Accept: "application/json" } });
  if (res.status === 401 || res.status === 403) {
    throw new SimpleFinError("SimpleFIN refused the stored access. Create a new setup token and connect again.", res.status, true);
  }
  if (res.status === 402) throw new SimpleFinError("SimpleFIN says the subscription needs payment.", 402);
  if (!res.ok) throw new SimpleFinError(`SimpleFIN returned ${res.status}.`, res.status);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new SimpleFinError("SimpleFIN's answer wasn't JSON.", 502);
  }
  const obj = (json ?? {}) as { accounts?: unknown; errors?: unknown; errlist?: unknown };
  const accounts = Array.isArray(obj.accounts) ? (obj.accounts as SfAccount[]) : [];
  // The guide names the error list both "errors" and "errlist"; read either.
  const rawMessages = [obj.errors, obj.errlist].flatMap((e) => (Array.isArray(e) ? e : []));
  const messages = rawMessages
    .map((m) => (typeof m === "string" ? m : typeof m === "object" && m && "msg" in m ? String((m as { msg: unknown }).msg) : ""))
    .map((m) => sanitize(m, [accessUrl]))
    .filter(Boolean);
  return { accounts, messages };
}

/** "-12.34" -> -1234. Exact: decimal text, no floating point. */
export function decimalToCents(amount: string): number | null {
  const m = /^\s*(-)?(\d+)(?:\.(\d{1,}))?\s*$/.exec(amount ?? "");
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(2, "0");
  const cents = Number(m[2]) * 100 + Number(frac.slice(0, 2)) + (frac.length > 2 && Number(frac[2]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(cents)) return null;
  return m[1] && cents !== 0 ? -cents : cents;
}

const CARD_NAME = /\b(card|credit|visa|mastercard|master card|amex|american express|discover|platinum|signature|rewards|venture|freedom|sapphire|double cash|simplicity)\b/i;

/**
 * SimpleFIN has no account type. A card-like name, or a negative balance on
 * an account whose name doesn't say checking/savings, means credit.
 */
export function inferAccountType(account: Pick<SfAccount, "name" | "balance">): AccountType {
  if (/\b(checking|savings|banking|money market)\b/i.test(account.name)) return "depository";
  if (CARD_NAME.test(account.name)) return "credit";
  const cents = decimalToCents(account.balance);
  return cents !== null && cents < 0 ? "credit" : "depository";
}

/**
 * Balance in our convention: depository = cash held, credit = amount owed
 * (positive). SimpleFIN reports a card's owed balance as negative.
 */
export function balanceToCents(account: Pick<SfAccount, "balance">, type: AccountType): number | null {
  const cents = decimalToCents(account.balance);
  if (cents === null) return null;
  return type === "credit" ? -cents : cents;
}

/**
 * One SimpleFIN transaction -> our row. The spec: "Positive numbers indicate
 * money being deposited into the account"; we store money out as positive,
 * so the sign flips on every account type.
 */
export function normalizeSimpleFinTransaction(t: SfTransaction): NormalizedTxn {
  if (!t || typeof t.id !== "string" || !t.id) throw new Error("transaction without id");
  const cents = decimalToCents(t.amount);
  if (cents === null) throw new Error("unreadable amount");
  const when = t.posted && t.posted > 0 ? t.posted : t.transacted_at ?? 0;
  if (!when) throw new Error("transaction without a date");
  const description = (t.description ?? "").trim() || (t.payee ?? "").trim() || "(no description)";
  const payee = (t.payee ?? "").trim();
  return {
    provider_txn_id: t.id,
    posted_on: localDate(new Date(when * 1000)),
    amount_cents: cents === 0 ? 0 : -cents,
    description,
    counterparty: payee && payee !== description ? payee : null,
    provider_category: null,
    status: t.pending || !t.posted ? "pending" : "posted",
  };
}

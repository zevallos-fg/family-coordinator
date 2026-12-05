import "server-only";
import { isAllowedTellerPath } from "./teller-scope";

import { Agent, request as httpsRequest } from "node:https";
import { withRetry } from "@/lib/with-retry";
import type { TellerBalance, TellerTransaction } from "./normalize";

/**
 * Teller client. Read-only: accounts, balances, transactions. Nothing in this
 * file may call payments, identity or account verification.
 *
 * Docs this depends on:
 * - Base URL https://api.teller.io/ ...................... https://teller.io/docs/api/
 * - Access token as HTTP Basic username, empty password .. https://teller.io/docs/api/authentication/
 * - mTLS required in development and production, not in
 *   sandbox ("If used, client certificates are validated
 *   in the sandbox environment") ........................ https://teller.io/docs/api/authentication/
 * - Error object { error: { code, message } }; 400 =
 *   missing certificate, 403 = invalid/revoked token,
 *   404 enrollment.disconnected.*, 410 account closed,
 *   429 rate limited, 502 institution unavailable ........ https://teller.io/docs/api/errors/
 *
 * The token is never logged, never put in an Error message, and never returned.
 * Every message that leaves this file goes through sanitize().
 */

export const TELLER_BASE_URL = "https://api.teller.io";

export type TellerEnv = "sandbox" | "development" | "production";

export interface TellerConfig {
  env: TellerEnv;
  agent: Agent;
}

export type TellerConfigResult =
  | { ok: true; config: TellerConfig }
  | { ok: false; reason: string };

let cachedAgent: { key: string; agent: Agent } | null = null;

/**
 * Server-side Teller configuration from the environment. A missing or partial
 * configuration is an answer ("Teller not configured: …"), never a throw.
 */
export function tellerConfig(env: NodeJS.ProcessEnv = process.env): TellerConfigResult {
  const name = env.TELLER_ENV?.trim();
  if (!name) return { ok: false, reason: "Teller not configured: TELLER_ENV is not set." };
  if (name !== "sandbox" && name !== "development" && name !== "production") {
    return { ok: false, reason: "Teller not configured: TELLER_ENV must be sandbox, development or production." };
  }

  if (name === "sandbox") {
    const key = "sandbox";
    if (cachedAgent?.key !== key) cachedAgent = { key, agent: new Agent({ keepAlive: true }) };
    return { ok: true, config: { env: name, agent: cachedAgent.agent } };
  }

  const certB64 = env.TELLER_CERT_B64?.trim();
  const keyB64 = env.TELLER_KEY_B64?.trim();
  if (!certB64 || !keyB64) {
    return {
      ok: false,
      reason: `Teller not configured: ${name} needs the client certificate (TELLER_CERT_B64 and TELLER_KEY_B64).`,
    };
  }
  const cert = Buffer.from(certB64, "base64").toString("utf8");
  const key = Buffer.from(keyB64, "base64").toString("utf8");
  if (!cert.includes("-----BEGIN") || !key.includes("-----BEGIN")) {
    return { ok: false, reason: "Teller not configured: the client certificate is not base64-encoded PEM." };
  }
  const cacheKey = `${name}:${certB64.length}:${certB64.slice(-16)}`;
  if (cachedAgent?.key !== cacheKey) {
    cachedAgent = { key: cacheKey, agent: new Agent({ cert, key, keepAlive: true }) };
  }
  return { ok: true, config: { env: name, agent: cachedAgent.agent } };
}

export class TellerError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Teller's error.code, e.g. "enrollment.disconnected.user_action.mfa_required". */
    readonly code: string
  ) {
    super(message);
    this.name = "TellerError";
  }

  /** The enrollment needs the user to reconnect through Teller Connect. */
  get disconnected(): boolean {
    return this.code.startsWith("enrollment.disconnected") || this.status === 403;
  }

  get retryable(): boolean {
    return this.status === 429 || this.status === 502 || this.status === 503 || this.status === 504 || this.status === 0;
  }
}

const TOKEN_PATTERN = /\b(?:test_)?token_[A-Za-z0-9_-]+/g;
const BASIC_PATTERN = /Basic\s+[A-Za-z0-9+/=]{8,}/gi;

/**
 * Make any text safe for a log line, an error column or a response body: strip
 * the given secrets, anything shaped like a Teller token or a Basic header,
 * control characters, and cap the length.
 */
export function sanitize(text: unknown, secrets: readonly (string | null | undefined)[] = []): string {
  let s = typeof text === "string" ? text : text instanceof Error ? text.message : String(text ?? "");
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      s = s.split(secret).join("[redacted]");
      const basic = Buffer.from(`${secret}:`).toString("base64");
      s = s.split(basic).join("[redacted]");
    }
  }
  s = s.replace(TOKEN_PATTERN, "[redacted]").replace(BASIC_PATTERN, "Basic [redacted]");
  s = s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return s.length > 300 ? `${s.slice(0, 297)}...` : s;
}

export interface TellerAccount {
  id: string;
  enrollment_id: string;
  institution: { id: string; name: string };
  last_four: string | null;
  links: { self?: string; details?: string; balances?: string; transactions?: string };
  name: string;
  type: "depository" | "credit";
  subtype: string | null;
  currency: string;
  status: "open" | "closed";
}

const TIMEOUT_MS = 30_000;

function getJson<T>(config: TellerConfig, token: string, path: string): Promise<T> {
  const url = new URL(path, TELLER_BASE_URL);
  if (url.origin !== TELLER_BASE_URL) throw new TellerError("Refusing a non-Teller URL", 0, "client.bad_url");
  // Read-only by construction: anything outside accounts, transactions and
  // balances (payments, identity, verify) is refused before a request is made.
  if (!isAllowedTellerPath(url.pathname)) {
    throw new TellerError("Refusing a Teller endpoint outside the read-only scope", 0, "client.out_of_scope");
  }

  return new Promise<T>((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: "GET",
        agent: config.agent,
        headers: {
          Accept: "application/json",
          // https://teller.io/docs/api/authentication/ — token as username, empty password.
          Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}`,
        },
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          const body = Buffer.concat(chunks).toString("utf8");
          let parsed: unknown = null;
          try {
            parsed = body ? JSON.parse(body) : null;
          } catch {
            parsed = null;
          }
          if (status >= 200 && status < 300) {
            if (parsed === null && body) {
              reject(new TellerError("Teller returned a response that is not JSON", status, "client.bad_json"));
            } else {
              resolve(parsed as T);
            }
            return;
          }
          const err = (parsed as { error?: { code?: unknown; message?: unknown } } | null)?.error;
          const code = typeof err?.code === "string" ? sanitize(err.code, [token]).slice(0, 120) : `http_${status}`;
          const msg = typeof err?.message === "string" ? sanitize(err.message, [token]) : "";
          reject(new TellerError(`Teller ${status} ${code}${msg ? `: ${msg}` : ""}`, status, code));
        });
        res.on("error", (e) => reject(new TellerError(`Teller response failed: ${sanitize(e, [token])}`, 0, "client.network")));
      }
    );
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", (e) => reject(new TellerError(`Teller request failed: ${sanitize(e, [token])}`, 0, "client.network")));
    req.end();
  });
}

function call<T>(config: TellerConfig, token: string, path: string): Promise<T> {
  // Docs: on 429, "back off and retry after an appropriate delay" (https://teller.io/docs/api/).
  return withRetry(() => getJson<T>(config, token, path), {
    maxAttempts: 3,
    initialDelayMs: 1000,
    retryOn: (e) => e instanceof TellerError && e.retryable,
  });
}

/** GET /accounts — https://teller.io/docs/api/accounts/ */
export function listAccounts(config: TellerConfig, token: string): Promise<TellerAccount[]> {
  return call<TellerAccount[]>(config, token, "/accounts");
}

/** GET /accounts/:id/balances — https://teller.io/docs/api/account/balances/ */
export function getBalances(config: TellerConfig, token: string, accountId: string): Promise<TellerBalance> {
  return call<TellerBalance>(config, token, `/accounts/${encodeURIComponent(accountId)}/balances`);
}

const PAGE_SIZE = 250;
const MAX_PAGES = 40;

/**
 * GET /accounts/:id/transactions — https://teller.io/docs/api/account/transactions/
 *
 * start_date/end_date are inclusive. With `count`, older pages are fetched with
 * `from_id` ("returns transactions older than the one with this ID") until a
 * short page comes back. Without a start date this returns full history.
 */
export async function listTransactions(
  config: TellerConfig,
  token: string,
  accountId: string,
  opts: { startDate?: string; endDate?: string } = {}
): Promise<TellerTransaction[]> {
  const all: TellerTransaction[] = [];
  const seen = new Set<string>();
  let fromId: string | undefined;

  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ count: String(PAGE_SIZE) });
    if (opts.startDate) q.set("start_date", opts.startDate);
    if (opts.endDate) q.set("end_date", opts.endDate);
    if (fromId) q.set("from_id", fromId);
    const batch = await call<TellerTransaction[]>(
      config,
      token,
      `/accounts/${encodeURIComponent(accountId)}/transactions?${q.toString()}`
    );
    if (!Array.isArray(batch)) throw new TellerError("Teller returned a non-list for transactions", 200, "client.bad_shape");

    let fresh = 0;
    for (const t of batch) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        all.push(t);
        fresh++;
      }
    }
    if (batch.length < PAGE_SIZE || fresh === 0) return all;
    fromId = batch[batch.length - 1].id;
  }
  return all;
}

/**
 * Read-only scope for Teller, in one place, enforced in code and checked in CI.
 *
 * Teller's docs do not say that the products chosen in Teller Connect limit what
 * an access token can do (https://teller.io/docs/guides/connect), so read-only is
 * enforced on our side twice: Connect asks only for these products, and the
 * server client refuses any path outside the allowlist below. Payments, identity
 * and verify are never requested and never called.
 *
 * This file has no Node imports so the browser component can use it too.
 */
export const READ_ONLY_PRODUCTS = ["transactions", "balance"] as const;

// GET /accounts, /accounts/{id}, /accounts/{id}/transactions, /accounts/{id}/balances.
const ALLOWED_PATH = /^\/accounts(?:\/[A-Za-z0-9_-]+(?:\/(?:transactions|balances))?)?\/?$/;

export function isAllowedTellerPath(pathname: string): boolean {
  return ALLOWED_PATH.test(pathname);
}

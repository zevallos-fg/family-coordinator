/**
 * Monthly checks: pension pass-through matching and account staleness.
 * Pure; mirrors v_fin_pass_through_unmatched and v_fin_account_coverage.
 */

import { addDays, daysBetween, localDate } from "./normalize";

export const PASS_THROUGH_WINDOW_DAYS = 5;
export const STALE_AFTER_DAYS = 10;

export interface CheckTxn {
  id: string;
  posted_on: string; // YYYY-MM-DD
  amount_cents: number; // positive = out, negative = in
  description: string;
  group_key: string | null;
}

export interface UnmatchedPassThrough {
  txn_id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  direction: "inbound" | "outbound";
}

/** An incoming international wire on the pension account. */
export function isInboundPensionWire(t: CheckTxn): boolean {
  return t.amount_cents < 0 && /bancolombia/i.test(t.description);
}

/** An outgoing transfer the household has classed as pass-through. */
export function isOutboundPassThrough(t: CheckTxn): boolean {
  return t.amount_cents > 0 && t.group_key === "pass_through";
}

/**
 * Match each inbound BANCOLOMBIA wire to an outbound pass-through transfer of
 * the same absolute amount, posted on the wire's day or up to 5 days after.
 *
 * Matching is one-to-one: each outbound can clear only one wire, earliest
 * wire first, earliest eligible outbound first. Two equal wires and one
 * transfer leave one wire flagged. (An EXISTS-based view would clear both;
 * see the Track B report.)
 *
 * Returns the unmatched items from both sides, oldest first.
 */
export function matchPassThrough(txns: readonly CheckTxn[]): UnmatchedPassThrough[] {
  const byDate = (a: CheckTxn, b: CheckTxn) =>
    a.posted_on < b.posted_on ? -1 : a.posted_on > b.posted_on ? 1 : a.id < b.id ? -1 : 1;
  const inbound = txns.filter(isInboundPensionWire).sort(byDate);
  const outbound = txns.filter(isOutboundPassThrough).sort(byDate);
  const used = new Set<string>();
  const unmatched: UnmatchedPassThrough[] = [];

  for (const wire of inbound) {
    const amount = Math.abs(wire.amount_cents);
    const last = addDays(wire.posted_on, PASS_THROUGH_WINDOW_DAYS);
    const match = outbound.find(
      (o) =>
        !used.has(o.id) &&
        Math.abs(o.amount_cents) === amount &&
        o.posted_on >= wire.posted_on &&
        o.posted_on <= last
    );
    if (match) used.add(match.id);
    else unmatched.push(toUnmatched(wire, "inbound"));
  }
  for (const o of outbound) {
    if (!used.has(o.id)) unmatched.push(toUnmatched(o, "outbound"));
  }
  return unmatched.sort((a, b) => (a.posted_on < b.posted_on ? -1 : a.posted_on > b.posted_on ? 1 : 0));
}

function toUnmatched(t: CheckTxn, direction: "inbound" | "outbound"): UnmatchedPassThrough {
  return {
    txn_id: t.id,
    posted_on: t.posted_on,
    amount_cents: t.amount_cents,
    description: t.description,
    direction,
  };
}

export interface CoverageInput {
  status: string; // fin_accounts.status
  last_txn_on: string | null; // YYYY-MM-DD
  last_synced_at: string | null; // ISO timestamp
}

/**
 * Stale = open account whose newest evidence of life (last transaction or last
 * successful sync, whichever is later) is more than 10 days before today.
 *
 * An open account with neither is stale, matching the view's
 * coalesce(greatest(...), '-infinity') < today - 10.
 */
export function isStale(a: CoverageInput, today: string, timeZone = "America/New_York"): boolean {
  if (a.status !== "open") return false;
  // The view converts last_synced_at to the family's local date; so does this.
  const synced = a.last_synced_at ? localDate(new Date(a.last_synced_at), timeZone) : null;
  const latest = [a.last_txn_on, synced].filter((d): d is string => !!d).sort().pop();
  if (!latest) return true;
  return daysBetween(latest, today) > STALE_AFTER_DAYS;
}

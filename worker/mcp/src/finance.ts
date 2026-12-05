// Money and matching for the finance tools. Pure, so it is unit-tested without
// a database (src/finance.test.ts).
//
// Money is integer cents everywhere in the schema (docs/finance/CONTRACT.md).
// Nothing here goes through a float multiply: "19.99" * 100 is 1998.9999999999998
// in IEEE-754, and a balance one cent off is a wrong row in a table the family
// reads to decide whether debt is falling. Dollars are parsed as decimal text and
// assembled with BigInt.

export class MoneyError extends Error {}

const DECIMAL = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Dollars as the model or the user gave them ("1,234.56", "$80", 19.99) to
 * integer cents. More than two decimal places is refused, not rounded: the
 * caller said something more precise than a cent and should be asked what.
 */
export function dollarsToCents(value: unknown, field: string): number {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new MoneyError(`${field} must be a finite number of dollars`);
    // Number#toString is the shortest round-trip form, so 19.99 prints "19.99",
    // not its binary expansion. Exponent forms are refused below.
    text = String(value);
  } else if (typeof value === "string") {
    text = value.trim().replace(/^\$/, "").replace(/,/g, "");
  } else {
    throw new MoneyError(`${field} must be a number of dollars, e.g. 1234.56`);
  }
  if (text.startsWith("-")) throw new MoneyError(`${field} cannot be negative (got "${String(value)}")`);
  const m = DECIMAL.exec(text);
  if (!m) {
    throw new MoneyError(
      `${field} must be dollars with at most two decimal places, e.g. 1234.56 (got "${String(value)}")`
    );
  }
  const cents = BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new MoneyError(`${field} is too large`);
  return Number(cents);
}

/** An APR in percent ("24.99", 24.99) to basis points (2499), same exactness rule. */
export function aprPercentToBps(value: unknown): number {
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new MoneyError("apr_percent must be a finite number");
    text = String(value);
  } else if (typeof value === "string") {
    text = value.trim().replace(/%$/, "").trim();
  } else {
    throw new MoneyError("apr_percent must be a number, e.g. 24.99 for 24.99%");
  }
  const m = DECIMAL.exec(text);
  if (!m) {
    throw new MoneyError(`apr_percent must be a percentage with at most two decimals, e.g. 24.99 (got "${String(value)}")`);
  }
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  if (bps > 10_000) throw new MoneyError(`apr_percent must be between 0 and 100 (got "${String(value)}")`);
  return bps;
}

/**
 * Integer cents from the database to "$1,234.56". bigint columns arrive from
 * PostgREST as JSON numbers, or as strings if the column was cast; both are
 * accepted, a fractional value is not (it would mean the view is not returning
 * cents). null stays null so "no value" is never shown as "$0.00".
 */
export function formatCents(value: unknown, opts: { signed?: boolean } = {}): string | null {
  if (value === null || value === undefined) return null;
  let cents: bigint;
  if (typeof value === "bigint") cents = value;
  else if (typeof value === "number" && Number.isInteger(value)) cents = BigInt(value);
  else if (typeof value === "string" && /^-?\d+$/.test(value.trim())) cents = BigInt(value.trim());
  else throw new MoneyError(`expected integer cents from the database, got ${JSON.stringify(value)}`);

  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const dollars = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = (abs % 100n).toString().padStart(2, "0");
  const sign = negative ? "-" : opts.signed && abs > 0n ? "+" : "";
  return `${sign}$${dollars}.${rest}`;
}

/** basis points to "24.99%"; null stays null ("unknown"). */
export function formatBps(bps: unknown): string | null {
  if (bps === null || bps === undefined) return null;
  const n = Number(bps);
  if (!Number.isInteger(n)) return null;
  return `${Math.trunc(n / 100)}.${String(Math.abs(n % 100)).padStart(2, "0")}%`;
}

/** A calendar date, YYYY-MM-DD, that actually exists (no 2026-02-30). */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Which of the family's debts a spoken name points at.
 *
 * A case-insensitive exact name wins outright ("cap one-venture" is
 * "Cap One-Venture"). Otherwise every word of the query has to appear in the
 * name ("venture" finds "Cap One-Venture"). The caller writes only when exactly
 * one debt comes back; zero or several change nothing.
 */
export function matchDebts<T extends { name: string }>(query: string, debts: T[]): T[] {
  const q = normalizeName(query);
  if (!q) return [];
  const exact = debts.filter((d) => normalizeName(d.name) === q);
  if (exact.length > 0) return exact;
  const words = q.split(" ");
  return debts.filter((d) => {
    const name = ` ${normalizeName(d.name)} `;
    return words.every((w) => name.includes(` ${w}`));
  });
}

import { addDays } from "./normalize";
import { merchantName, TRANSFER_GROUP_KEYS } from "./ui";

/**
 * Recurring charges and paychecks, found in the family's own history: the same
 * merchant at about the same amount on a steady rhythm. Nothing is typed in;
 * a bill that stops recurring drops off on its own.
 */

export type HistoryRow = {
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  group_key: string | null;
};

export type Cadence = "weekly" | "biweekly" | "monthly";

export type RecurringItem = {
  name: string;
  kind: "bill" | "income";
  /** Typical amount, positive, in cents. */
  amount_cents: number;
  cadence: Cadence;
  last_on: string;
  next_on: string;
  count: number;
  group_key: string | null;
};

const PERIOD: Record<Cadence, { days: number; slack: number }> = {
  weekly: { days: 7, slack: 2 },
  biweekly: { days: 14, slack: 3 },
  monthly: { days: 30, slack: 6 },
};

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** Same day of month, one month on (the 31st becomes the month's last day). */
function nextMonthSameDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

function advance(iso: string, cadence: Cadence): string {
  return cadence === "monthly" ? nextMonthSameDay(iso) : addDays(iso, PERIOD[cadence].days);
}

function cadenceOf(intervals: number[]): Cadence | null {
  const m = median(intervals);
  for (const c of ["weekly", "biweekly", "monthly"] as Cadence[]) {
    const { days, slack } = PERIOD[c];
    if (Math.abs(m - days) <= slack) {
      // Most gaps have to agree; one skipped or doubled month is fine.
      const steady = intervals.filter((i) => Math.abs(i - days) <= slack).length;
      if (steady >= Math.max(2, Math.ceil(intervals.length * 0.6))) return c;
    }
  }
  return null;
}

/** Split one merchant's rows into amount bands (two Toyota loans stay apart). */
function amountBands(rows: HistoryRow[]): HistoryRow[][] {
  const bands: HistoryRow[][] = [];
  for (const r of [...rows].sort((a, b) => Math.abs(a.amount_cents) - Math.abs(b.amount_cents))) {
    const amt = Math.abs(r.amount_cents);
    const band = bands.find((b) => {
      const ref = median(b.map((x) => Math.abs(x.amount_cents)));
      return Math.abs(amt - ref) <= Math.max(500, ref * 0.2);
    });
    if (band) band.push(r);
    else bands.push([r]);
  }
  return bands;
}

export function detectRecurring(rows: HistoryRow[], today: string): RecurringItem[] {
  const skip = new Set<string>(TRANSFER_GROUP_KEYS);
  const byMerchant = new Map<string, HistoryRow[]>();
  for (const r of rows) {
    const income = r.amount_cents < 0 && r.group_key === "income";
    if (!income && (r.amount_cents <= 0 || (r.group_key && skip.has(r.group_key)))) continue;
    const key = `${income ? "in" : "out"}|${merchantName(r.description, r.counterparty).toLowerCase()}`;
    (byMerchant.get(key) ?? byMerchant.set(key, []).get(key)!).push(r);
  }

  const out: RecurringItem[] = [];
  for (const [key, merchantRows] of byMerchant) {
    for (const band of amountBands(merchantRows)) {
      // One charge per day counts once (a split authorization is not a rhythm).
      const days = [...new Set(band.map((r) => r.posted_on))].sort();
      if (days.length < 3) continue;
      const intervals = days.slice(1).map((d, i) => dayDiff(days[i], d));
      const cadence = cadenceOf(intervals);
      if (!cadence) continue;
      const last = days[days.length - 1];
      let next = advance(last, cadence);
      // A bill that missed its date by more than a period has stopped.
      if (dayDiff(next, today) > PERIOD[cadence].days) continue;
      while (next < today) next = advance(next, cadence);
      const recent = [...band].sort((a, b) => b.posted_on.localeCompare(a.posted_on)).slice(0, 3);
      const latest = recent[0];
      out.push({
        name: merchantName(latest.description, latest.counterparty),
        kind: key.startsWith("in|") ? "income" : "bill",
        amount_cents: median(recent.map((r) => Math.abs(r.amount_cents))),
        cadence,
        last_on: last,
        next_on: next,
        count: days.length,
        group_key: latest.group_key,
      });
    }
  }
  return out.sort((a, b) => a.next_on.localeCompare(b.next_on) || b.amount_cents - a.amount_cents);
}

/**
 * What checking can spend before the next paycheck: today's checking balance
 * less the recurring bills due before payday. null when either is unknown.
 */
export function safeToSpend(checkingCents: number | null, items: RecurringItem[], today: string) {
  const payday = items.find((i) => i.kind === "income" && i.next_on >= today) ?? null;
  if (checkingCents === null || !payday) return { payday, safeCents: null as number | null, billsCents: 0 };
  const billsCents = items
    .filter((i) => i.kind === "bill" && i.next_on >= today && i.next_on < payday.next_on)
    .reduce((s, i) => s + i.amount_cents, 0);
  return { payday, safeCents: checkingCents - billsCents, billsCents };
}

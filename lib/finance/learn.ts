import { merchantName } from "./ui";

/**
 * Categories learned from the family's own history: a merchant that history
 * (Rocket Money's categories, or a person's choice) files the same way most of
 * the time gets that category when it shows up ungrouped from the bank feed.
 * Display names are the key, so "WHOLEFDS SSC #10" and Rocket Money's "Whole
 * Foods" agree.
 */
export type KnownRow = { description: string; counterparty: string | null; group_key: string };
export type OpenRow = { id: string; description: string; counterparty: string | null };

const MIN_ROWS = 2;
const MIN_SHARE = 0.7;

export function learnCategories(known: KnownRow[], open: OpenRow[]): Array<{ id: string; group_key: string }> {
  const counts = new Map<string, Map<string, number>>();
  for (const k of known) {
    const m = merchantName(k.description, k.counterparty).toLowerCase();
    const c = counts.get(m) ?? counts.set(m, new Map()).get(m)!;
    c.set(k.group_key, (c.get(k.group_key) ?? 0) + 1);
  }
  const best = new Map<string, string>();
  for (const [m, c] of counts) {
    const total = [...c.values()].reduce((a, b) => a + b, 0);
    const [key, n] = [...c.entries()].sort((a, b) => b[1] - a[1])[0];
    if (total >= MIN_ROWS && n / total >= MIN_SHARE) best.set(m, key);
  }
  const out: Array<{ id: string; group_key: string }> = [];
  for (const o of open) {
    const key = best.get(merchantName(o.description, o.counterparty).toLowerCase());
    if (key) out.push({ id: o.id, group_key: key });
  }
  return out;
}

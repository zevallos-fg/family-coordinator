import { formatCents } from "@/lib/finance/ui";
import { Card } from "./parts";
import type { DebtRow, LastSnapshot } from "./types";
import { MerchantAvatar } from "./icons";

/** Credit-bureau bands for card usage. */
const BANDS = [
  { max: 9, label: "Excellent", color: "#16a34a" },
  { max: 29, label: "Good", color: "#86efac" },
  { max: 49, label: "Fair", color: "#facc15" },
  { max: Infinity, label: "Needs work", color: "#ea580c" },
];
const band = (pct: number) => BANDS.find((b) => pct <= b.max)!;

type CardLine = { id: string; name: string; owner: string; balance: number; limit: number; pct: number };

function Meter({ pct }: { pct: number }) {
  // Band widths follow the score ranges: 0-9, 10-29, 30-49, 50-100.
  const widths = [10, 20, 20, 50];
  return (
    <div className="relative mt-2">
      <div className="flex h-2.5 overflow-hidden rounded-full">
        {BANDS.map((b, i) => (
          <span key={b.label} style={{ width: `${widths[i]}%`, background: b.color }} />
        ))}
      </div>
      <span
        className="absolute -top-1.5 h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-stone-800"
        style={{ left: `calc(${Math.min(pct, 100)}% - 6px)` }}
        aria-hidden
      />
    </div>
  );
}

/**
 * Credit card usage the way the bureaus score it: balance over limit, for the
 * household and for each person's own report. A card on both reports (joint or
 * authorized user) counts once in the household and on both people's lines.
 * Each card's own usage is listed worst first; over the limit is called out,
 * since over-limit fees and score damage start there.
 */
export function CardUtilization({ debts, lastSnapshots }: { debts: DebtRow[]; lastSnapshots: Record<string, LastSnapshot> }) {
  const cards: CardLine[] = debts
    .filter((d) => d.kind === "credit_card" && (d.credit_limit_cents ?? 0) > 0 && lastSnapshots[d.id])
    .map((d) => {
      const balance = Math.max(0, lastSnapshots[d.id].balance_cents);
      const limit = d.credit_limit_cents ?? 0;
      return { id: d.id, name: d.name, owner: d.owner_label, balance, limit, pct: Math.round((balance / limit) * 100) };
    });
  if (cards.length === 0) return null;

  const sum = (xs: CardLine[]) => {
    const balance = xs.reduce((s, c) => s + c.balance, 0);
    const limit = xs.reduce((s, c) => s + c.limit, 0);
    return { balance, limit, pct: limit ? Math.round((balance / limit) * 100) : 0 };
  };
  const household = sum(cards);
  const people = ["Fernando", "Yenny"]
    .map((p) => ({ name: p, ...sum(cards.filter((c) => c.owner.split(/\s*&\s*/).includes(p))) }))
    .filter((p) => p.limit > 0);
  const owing = cards.filter((c) => c.balance > 0).sort((a, b) => b.pct - a.pct);
  const clear = cards.filter((c) => c.balance === 0);
  const over = owing.filter((c) => c.pct > 100);
  const hb = band(household.pct);

  return (
    <Card className="p-4">
      <div data-testid="card-utilization">
        <h2 className="text-sm font-medium text-stone-800">Credit card usage</h2>
        <p className="mt-2 text-3xl font-semibold tabular-nums text-stone-800">{household.pct}%</p>
        <p className="text-xs text-stone-500">
          {formatCents(household.balance, { whole: true })} of {formatCents(household.limit, { whole: true })} limit ·{" "}
          <span style={{ color: hb.color }}>{hb.label}</span>
        </p>
        <Meter pct={household.pct} />
        <p className="mt-1 text-[10px] text-stone-500">Excellent 0–9% · Good 10–29% · Fair 30–49% · Needs work 50%+</p>

        <div className="mt-3 grid grid-cols-2 gap-2">
          {people.map((p) => (
            <div key={p.name} className="rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-stone-100">
              <p className="text-[11px] text-stone-500">{p.name}&apos;s report</p>
              <p className="text-lg font-semibold tabular-nums" style={{ color: band(p.pct).color }}>
                {p.pct}%
              </p>
              <p className="text-[11px] tabular-nums text-stone-500">
                {formatCents(p.balance, { whole: true })} / {formatCents(p.limit, { whole: true })}
              </p>
            </div>
          ))}
        </div>

        {over.length > 0 && (
          <p className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">
            Over the limit: {over.map((c) => `${c.name.replace(/\s*\(.*\)/, "")} ${c.pct}%`).join(", ")}. Pay these under the limit first to stop over-limit fees.
          </p>
        )}

        <ul className="mt-3 divide-y divide-stone-100">
          {owing.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-2">
              <MerchantAvatar name={c.name} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-stone-800">{c.name}</span>
                <span className="block text-[11px] text-stone-500">
                  {c.owner} · {formatCents(c.balance, { whole: true })} of {formatCents(c.limit, { whole: true })}
                </span>
              </span>
              <span className="shrink-0 text-sm font-medium tabular-nums" style={{ color: c.pct > 100 ? "#ef4444" : band(c.pct).color }}>
                {c.pct}%
              </span>
            </li>
          ))}
        </ul>
        {clear.length > 0 && (
          <p className="mt-1 text-[11px] text-stone-500">
            {clear.length} card{clear.length === 1 ? "" : "s"} at $0 · {formatCents(sum(clear).limit, { whole: true })} of limit unused
          </p>
        )}
      </div>
    </Card>
  );
}

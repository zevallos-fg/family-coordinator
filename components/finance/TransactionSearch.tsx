"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setTransactionsGroup } from "@/app/(app)/finance/actions";
import { dayLabel, formatCents, merchantName } from "@/lib/finance/ui";
import { Card, FALLING_TEXT } from "./parts";
import { MerchantAvatar } from "./icons";

export type SearchTxn = {
  id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  status: string;
  group_key: string | null;
};

/**
 * Search results with a checkbox per row. With rows picked, a bar offers
 * "Move to…" a category, or Ignore (files them under Ignored, which keeps
 * them out of the budget and cash flow). Totals of the results show at the top.
 */
export function TransactionSearch({
  txns,
  capped,
  groups,
  today,
}: {
  txns: SearchTxn[];
  capped: boolean;
  groups: Array<{ key: string; label: string }>;
  today: string;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("");
  const [pending, startTransition] = useTransition();
  const label = new Map(groups.map((g) => [g.key, g.label]));
  const total = txns.reduce((s, t) => s + t.amount_cents, 0);

  function toggle(id: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function file(groupKey: string) {
    const ids = [...picked];
    startTransition(async () => {
      const res = await setTransactionsGroup(ids, groupKey);
      if (!res.ok) {
        toast.error(res.error.userMessage);
        router.refresh();
        return;
      }
      toast.success(`${res.data.updated} moved to ${label.get(groupKey) ?? groupKey}`);
      setPicked(new Set());
      setTarget("");
      router.refresh();
    });
  }

  if (txns.length === 0) return <p className="text-sm text-stone-500">Nothing matches.</p>;

  return (
    <>
      <div className="flex items-center justify-between px-1 text-xs text-stone-500">
        <span>
          {txns.length}
          {capped ? "+" : ""} result{txns.length === 1 ? "" : "s"}
        </span>
        <span className="tabular-nums">
          Net {total < 0 ? "+" : ""}
          {formatCents(Math.abs(total))} {total < 0 ? "in" : "out"}
        </span>
      </div>

      {picked.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl bg-white p-2 ring-1 ring-amber-600/40" data-testid="bulk-bar">
          <span className="px-1 text-xs text-stone-800">{picked.size} picked</span>
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-stone-50 px-2 py-1.5 text-xs text-stone-800"
            aria-label="Move to category"
          >
            <option value="">Move to…</option>
            {groups
              .filter((g) => g.key !== "ignored")
              .map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
          </select>
          <button
            type="button"
            disabled={!target || pending}
            onClick={() => file(target)}
            className="rounded-full bg-amber-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            Move
          </button>
          {label.has("ignored") && (
            <button
              type="button"
              disabled={pending}
              onClick={() => file("ignored")}
              className="rounded-full px-3 py-1.5 text-xs text-stone-600 ring-1 ring-stone-200 disabled:opacity-50"
            >
              Ignore
            </button>
          )}
          <button type="button" onClick={() => setPicked(new Set())} className="px-1 text-xs text-stone-500">
            Clear
          </button>
        </div>
      )}

      <Card className="px-3">
        <ul className="divide-y divide-stone-100" data-testid="search-results">
          {txns.map((t) => {
            const credit = t.amount_cents < 0;
            return (
              <li key={t.id}>
                <label className="flex items-center gap-3 py-2.5">
                  <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} className="h-4 w-4 accent-amber-700" />
                  <MerchantAvatar name={merchantName(t.description, t.counterparty)} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-stone-800">{merchantName(t.description, t.counterparty)}</span>
                    <span className="block truncate text-[11px] text-stone-500">
                      {[dayLabel(t.posted_on, today), t.status === "pending" && "Pending", t.group_key ? label.get(t.group_key) ?? t.group_key : "Needs a category"]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className={`shrink-0 text-sm tabular-nums ${credit ? FALLING_TEXT : "text-stone-800"}`}>
                    {credit ? "+" : ""}
                    {formatCents(Math.abs(t.amount_cents))}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}

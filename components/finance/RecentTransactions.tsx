"use client";

import { useState } from "react";
import { dayLabel, formatCents, merchantName } from "@/lib/finance/ui";
import { Card, FALLING_TEXT } from "./parts";

export type RecentTxn = {
  id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  status: string;
  account_id: string;
  group_label: string | null;
};

const PAGE = 6;

/**
 * Recent transactions, newest first, with a chip per account. Each row is the
 * merchant as people say it, the day ("Yesterday · Pending"), its category, and
 * the amount; refunds and deposits show green with a plus.
 */
export function RecentTransactions({
  txns,
  accounts,
  today,
}: {
  txns: RecentTxn[];
  accounts: Array<{ id: string; label: string }>;
  today: string;
}) {
  const [account, setAccount] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const withTxns = accounts.filter((a) => txns.some((t) => t.account_id === a.id));
  const rows = account ? txns.filter((t) => t.account_id === account) : txns;
  const visible = rows.slice(0, shown);

  const chip = (active: boolean) =>
    `shrink-0 rounded-full px-3 py-1 text-xs ${active ? "bg-amber-700 text-white" : "bg-stone-100 text-stone-600 active:bg-stone-200"}`;

  return (
    <Card className="p-4">
      <h2 className="text-sm font-medium text-stone-800">Recent transactions</h2>
      {withTxns.length > 1 && (
        <div className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1" data-testid="recent-chips">
          <button type="button" className={chip(account === null)} onClick={() => { setAccount(null); setShown(PAGE); }}>
            All
          </button>
          {withTxns.map((a) => (
            <button key={a.id} type="button" className={chip(account === a.id)} onClick={() => { setAccount(a.id); setShown(PAGE); }}>
              {a.label}
            </button>
          ))}
        </div>
      )}
      {visible.length === 0 ? (
        <p className="mt-3 text-sm text-stone-500">No transactions yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-stone-100" data-testid="recent-list">
          {visible.map((t) => {
            const name = merchantName(t.description, t.counterparty);
            const credit = t.amount_cents < 0;
            return (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-sm font-medium text-stone-600" aria-hidden>
                  {name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-stone-800">{name}</span>
                  <span className="block truncate text-[11px] text-stone-500">
                    {[dayLabel(t.posted_on, today), t.status === "pending" && "Pending", t.group_label ?? "Needs a category"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className={`shrink-0 text-sm tabular-nums ${credit ? FALLING_TEXT : "text-stone-800"}`}>
                  {credit ? "+" : ""}
                  {formatCents(Math.abs(t.amount_cents))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > shown && (
        <button type="button" className="mt-1 text-xs text-stone-500 active:text-stone-700" onClick={() => setShown((n) => n + 20)}>
          +{rows.length - shown} more
        </button>
      )}
    </Card>
  );
}

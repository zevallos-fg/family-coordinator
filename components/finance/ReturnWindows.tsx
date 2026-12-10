"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setPurchaseStatus } from "@/app/(app)/finance/actions";
import { formatCents } from "@/lib/finance/ui";
import { Card, RISING_TEXT } from "./parts";
import { MerchantAvatar } from "./icons";

export type OpenPurchase = {
  id: string;
  merchant: string;
  item: string;
  amount_cents: number | null;
  return_by: string;
  return_by_estimated: boolean;
  status: "open" | "returning";
};

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Money that can still come back: items whose return window is open, soonest
 * first, with the total at stake. Each item is one tap to mark kept, sent back
 * or refunded, so the list only ever holds real decisions.
 */
export function ReturnWindows({ items, today }: { items: OpenPurchase[]; today: string }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const visible = items.filter((i) => !gone.has(i.id));
  const atStake = visible.filter((i) => i.status === "open").reduce((s, i) => s + (i.amount_cents ?? 0), 0);
  const soon = visible.filter((i) => i.status === "open" && dayDiff(today, i.return_by) <= 7);

  function mark(id: string, status: "returning" | "refunded" | "kept", label: string) {
    setGone((g) => new Set(g).add(id));
    startTransition(async () => {
      const r = await setPurchaseStatus(id, status);
      if (!r.ok) {
        setGone((g) => {
          const n = new Set(g);
          n.delete(id);
          return n;
        });
        toast.error(r.error.userMessage);
        return;
      }
      toast.success(label);
      router.refresh();
    });
  }

  if (visible.length === 0) {
    return (
      <Card className="p-4">
        <h2 className="text-sm font-medium text-stone-800">Return windows</h2>
        <p className="mt-2 text-sm text-stone-500">No open return windows. They appear here once order emails are read into the app.</p>
      </Card>
    );
  }

  return (
    <Card className="p-4">
      <div data-testid="return-windows">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium text-stone-800">Return windows</h2>
          <span className="text-xs tabular-nums text-stone-500">{formatCents(atStake, { whole: true })} could come back</span>
        </div>
        {soon.length > 0 && (
          <p className={`mt-1 text-xs ${RISING_TEXT}`}>
            {soon.length} close{soon.length === 1 ? "s" : ""} within 7 days. Decide keep or return now.
          </p>
        )}
        <ul className="mt-2 divide-y divide-stone-100">
          {visible.map((i) => {
            const left = dayDiff(today, i.return_by);
            const urgent = left <= 7 && i.status === "open";
            return (
              <li key={i.id} className="py-2.5">
                <div className="flex items-center gap-3">
                  <MerchantAvatar name={i.merchant} size={28} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-stone-800">{i.item}</span>
                    <span className={`block text-[11px] ${urgent ? RISING_TEXT : "text-stone-500"}`}>
                      {i.status === "returning"
                        ? "Sent back, waiting for the refund"
                        : left === 0
                          ? "Last day to return"
                          : `${left} day${left === 1 ? "" : "s"} left`}
                      {` · by ${new Date(`${i.return_by}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`}
                      {i.return_by_estimated ? " (estimated)" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm tabular-nums text-stone-800">{i.amount_cents === null ? "" : formatCents(i.amount_cents)}</span>
                </div>
                <div className="mt-1.5 flex gap-2 pl-10">
                  {i.status === "open" ? (
                    <>
                      <button type="button" onClick={() => mark(i.id, "kept", `Keeping ${i.item}`)} className="rounded-full px-2.5 py-1 text-[11px] text-stone-600 ring-1 ring-stone-200 active:bg-stone-100">
                        Keep
                      </button>
                      <button type="button" onClick={() => mark(i.id, "returning", `${i.item}: marked as sent back`)} className="rounded-full bg-amber-700 px-2.5 py-1 text-[11px] text-white active:bg-amber-600">
                        Sent back
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => mark(i.id, "refunded", `${i.item}: refund received`)} className="rounded-full bg-amber-700 px-2.5 py-1 text-[11px] text-white active:bg-amber-600">
                      Refund received
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}

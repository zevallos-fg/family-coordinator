"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { UNDO_DURATION_MS } from "@/lib/undo";
import { setTransactionGroup } from "@/app/(app)/finance/actions";
import { formatCents, shortDate } from "@/lib/finance/ui";
import { Badge, Card, Empty, LoadError, Section, inputClass } from "./parts";
import type { GroupOption, ReviewTxn } from "./types";

type Props = {
  txns: ReviewTxn[];
  total: number | null;
  groups: GroupOption[];
  error: string | null;
};

/**
 * Needs review: transactions no rule could place. Picking a group files it
 * at once, with Undo, and the row leaves the list.
 */
export function NeedsReview({ txns, total, groups, error }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const visible = txns.filter((t) => !hidden.has(t.id));
  const remaining = total === null ? null : Math.max(0, total - hidden.size);
  const labelFor = new Map(groups.map((g) => [g.key, g.label]));

  function show(id: string) {
    setHidden((h) => {
      const n = new Set(h);
      n.delete(id);
      return n;
    });
  }

  async function file(txn: ReviewTxn, key: string) {
    setHidden((h) => new Set(h).add(txn.id));
    const result = await setTransactionGroup(txn.id, key);
    if (!result.ok) {
      show(txn.id);
      toast.error(result.error.userMessage);
      return;
    }
    startTransition(() => router.refresh());
    toast.success(`Filed under ${labelFor.get(key) ?? key}`, {
      duration: UNDO_DURATION_MS,
      action: {
        label: "Undo",
        onClick: async () => {
          show(txn.id);
          const back = await setTransactionGroup(txn.id, null);
          if (!back.ok) {
            setHidden((h) => new Set(h).add(txn.id));
            toast.error(`Couldn't undo that. ${back.error.userMessage}`);
            return;
          }
          startTransition(() => router.refresh());
        },
      },
    });
  }

  if (!error && visible.length === 0 && (remaining ?? 0) === 0) return null;

  return (
    <Section
      title="Needs review"
      testId="finance-review"
      aside={remaining !== null && remaining > 0 ? <span className="text-[11px] text-stone-500">{remaining} to sort</span> : undefined}
    >
      {error && <LoadError>{error}</LoadError>}
      {!error && (
        <Card>
          {visible.length === 0 ? (
            <Empty>Every transaction has a group. Nothing to sort.</Empty>
          ) : (
            <ul className="divide-y divide-stone-100">
              {visible.map((t) => (
                <li key={t.id} className="px-4 py-3" data-testid={`review-${t.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm text-stone-800">{t.counterparty || t.description}</p>
                      <p className="mt-0.5 text-[11px] text-stone-500">
                        {shortDate(t.posted_on)}
                        {t.account_label && ` · ${t.account_label}`}
                        {t.counterparty && t.counterparty !== t.description && ` · ${t.description}`}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm tabular-nums text-stone-800">
                        {t.amount_cents < 0 ? `+${formatCents(-t.amount_cents)}` : formatCents(t.amount_cents)}
                      </p>
                      {t.amount_cents < 0 && <p className="text-[10px] text-stone-500">money in</p>}
                      {t.status === "pending" && <Badge>Pending</Badge>}
                    </div>
                  </div>
                  <select
                    aria-label={`Group for ${t.description}`}
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) void file(t, e.target.value);
                    }}
                    className={`${inputClass} mt-2 py-1.5`}
                  >
                    <option value="" disabled>
                      Pick a group…
                    </option>
                    {groups.map((g) => (
                      <option key={g.key} value={g.key}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
          {remaining !== null && remaining > visible.length && visible.length > 0 && (
            <p className="border-t border-stone-100 px-4 py-2 text-[11px] text-stone-500">
              Showing the newest {visible.length} of {remaining}. Sorting these brings up the next ones.
            </p>
          )}
        </Card>
      )}
    </Section>
  );
}

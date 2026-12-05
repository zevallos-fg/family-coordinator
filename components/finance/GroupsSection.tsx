"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { UNDO_DURATION_MS } from "@/lib/undo";
import { setGroupLimit } from "@/app/(app)/finance/actions";
import { centsToInput, formatCents, limitStatus, monthLabel, splitGroups, type GroupLine } from "@/lib/finance/ui";
import { Card, Empty, LoadError, Section, inputClass, primaryButton, secondaryButton } from "./parts";

type Props = {
  lines: GroupLine[];
  error: string | null;
  month: string;
};

/**
 * This month by group: spent against each limit. Interest & fees and BankForge
 * sit on their own lines below the household total, never inside it.
 */
export function GroupsSection({ lines, error, month }: Props) {
  // Limits edited here show at once; the server copy catches up on refresh.
  const [overrides, setOverrides] = useState<Record<string, number | null>>({});
  const withOverrides = lines.map((l) => (l.key in overrides ? { ...l, limit_cents: overrides[l.key] } : l));
  const { household, separate, householdSpentCents, householdLimitCents } = splitGroups(withOverrides);

  function setLocal(key: string, cents: number | null) {
    setOverrides((o) => ({ ...o, [key]: cents }));
  }

  return (
    <Section title={`This month · ${monthLabel(month)}`} testId="finance-groups">
      {error && <LoadError>{error}</LoadError>}
      {!error && lines.length === 0 ? (
        <Card>
          <Empty>No budget groups are set up for this household yet, so there&apos;s nothing to total.</Empty>
        </Card>
      ) : (
        !error && (
          <>
            <Card>
              <div className="flex items-baseline justify-between gap-3 border-b border-stone-100 px-4 py-3">
                <span className="text-sm font-medium text-stone-800">Household spending</span>
                <span className="font-mono text-sm tabular-nums text-stone-800">
                  {formatCents(householdSpentCents)}
                  <span className="text-stone-500">
                    {householdLimitCents === null ? "" : ` of ${formatCents(householdLimitCents, { whole: true })}`}
                  </span>
                </span>
              </div>
              {householdSpentCents === 0 && household.every((l) => l.spent_cents === 0) && (
                <p className="border-b border-stone-100 px-4 py-2 text-xs text-stone-500">
                  No household spending recorded this month yet.
                </p>
              )}
              <ul className="divide-y divide-stone-100">
                {household.map((l) => (
                  <GroupRow key={l.key} line={l} onLocal={setLocal} />
                ))}
              </ul>
            </Card>

            {separate.length > 0 && (
              <Card>
                <p className="border-b border-stone-100 px-4 py-2 text-[11px] text-stone-500">Outside the household budget</p>
                <ul className="divide-y divide-stone-100">
                  {separate.map((l) => (
                    <GroupRow key={l.key} line={l} onLocal={setLocal} />
                  ))}
                </ul>
              </Card>
            )}
          </>
        )
      )}
    </Section>
  );
}

function GroupRow({ line, onLocal }: { line: GroupLine; onLocal: (key: string, cents: number | null) => void }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [value, setValue] = useState(centsToInput(line.limit_cents));
  const [error, setError] = useState<string | null>(null);

  const status = limitStatus(line.spent_cents, line.limit_cents);
  const pct = line.limit_cents && line.limit_cents > 0 ? Math.min(100, Math.max(0, (line.spent_cents / line.limit_cents) * 100)) : 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const previous = line.limit_cents;
    setSaving(true);
    setError(null);
    const result = await setGroupLimit(line.key, value.trim() === "" ? null : value);
    setSaving(false);
    if (!result.ok) {
      setError(result.error.userMessage);
      return;
    }
    onLocal(line.key, result.data.limitCents);
    setEditing(false);
    startTransition(() => router.refresh());
    toast.success(
      result.data.limitCents === null
        ? `${line.label}: limit cleared`
        : `${line.label}: limit ${formatCents(result.data.limitCents, { whole: true })} a month`,
      {
        duration: UNDO_DURATION_MS,
        action: {
          label: "Undo",
          onClick: async () => {
            onLocal(line.key, previous);
            setValue(centsToInput(previous));
            const back = await setGroupLimit(line.key, previous === null ? null : centsToInput(previous));
            if (!back.ok) {
              onLocal(line.key, result.data.limitCents);
              toast.error(`Couldn't undo that. ${back.error.userMessage}`);
              return;
            }
            startTransition(() => router.refresh());
          },
        },
      }
    );
  }

  return (
    <li className="px-4 py-2.5" data-testid={`group-${line.key}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm text-stone-700">{line.label}</span>
        <span className="shrink-0 font-mono text-sm tabular-nums text-stone-800">{formatCents(line.spent_cents)}</span>
      </div>
      {line.limit_cents !== null && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
          <div
            className={`h-full rounded-full ${status === "over" || status === "near" ? "bg-amber-600" : "bg-stone-400"}`}
            style={{ width: `${status === "over" ? 100 : pct}%` }}
          />
        </div>
      )}
      {editing ? (
        <form onSubmit={save} className="mt-2 space-y-1.5">
          <div className="flex items-center gap-2">
            <input
              autoFocus
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Monthly limit $, blank for none"
              aria-label={`Monthly limit for ${line.label}`}
              className={`${inputClass} py-1.5`}
            />
            <button type="submit" disabled={saving} className={primaryButton}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setError(null);
                setValue(centsToInput(line.limit_cents));
              }}
              className={secondaryButton}
            >
              Cancel
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-red-600">
              {error}
            </p>
          )}
        </form>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className="mt-1 text-left text-[11px] text-stone-500 underline-offset-4 active:underline">
          {status === "no_limit" && "No limit set · tap to set one"}
          {status === "under" && `${formatCents((line.limit_cents ?? 0) - line.spent_cents)} left of ${formatCents(line.limit_cents ?? 0, { whole: true })}`}
          {status === "near" && (
            <span className="text-amber-700">
              {formatCents((line.limit_cents ?? 0) - line.spent_cents)} left of {formatCents(line.limit_cents ?? 0, { whole: true })}
            </span>
          )}
          {status === "over" && (
            <span className="text-amber-700">
              Over by {formatCents(line.spent_cents - (line.limit_cents ?? 0))} (limit {formatCents(line.limit_cents ?? 0, { whole: true })})
            </span>
          )}
        </button>
      )}
    </li>
  );
}

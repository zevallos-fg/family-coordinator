"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { UNDO_DURATION_MS } from "@/lib/undo";
import { setGroupLimit } from "@/app/(app)/finance/actions";
import {
  centsToInput,
  merchantName,
  formatCents,
  limitStatus,
  monthLabel,
  shortDate,
  splitGroups,
  nestGroups,
  PARENT_ICON_KEY,
  type GroupLine,
} from "@/lib/finance/ui";
import { Card, Empty, FALLING_TEXT, LoadError, Section, inputClass, primaryButton, secondaryButton } from "./parts";
import { CategoryIcon } from "./icons";

export type GroupTxn = {
  id: string;
  posted_on: string;
  amount_cents: number;
  description: string;
  counterparty: string | null;
  group_key: string;
};

type Props = {
  lines: GroupLine[];
  error: string | null;
  month: string;
  /** YYYY-MM for the month links; null hides the link. */
  prevParam: string | null;
  nextParam: string | null;
  txnsByGroup: Record<string, GroupTxn[]>;
  txnError: string | null;
  /** The Spent / Budget / Left row; off when the page header already shows the same three numbers. */
  showSummary?: boolean;
  /** A picture shown above the rows (the spending ring) and the colour of each top-level row's slice. */
  chart?: React.ReactNode;
  colors?: Record<string, string>;
};

/**
 * The budget for one month: a three-number summary, then each group as a row
 * that opens to show the transactions behind its total. Interest & fees and
 * BankForge sit in their own card, never inside the household total.
 */
export function GroupsSection({ lines, error, month, prevParam, nextParam, txnsByGroup, txnError, showSummary = true, chart, colors = {} }: Props) {
  // Limits edited here show at once; the server copy catches up on refresh.
  const [overrides, setOverrides] = useState<Record<string, number | null>>({});
  const withOverrides = lines.map((l) => (l.key in overrides ? { ...l, limit_cents: overrides[l.key] } : l));
  const { household, separate, householdSpentCents, householdLimitCents } = splitGroups(withOverrides);

  function setLocal(key: string, cents: number | null) {
    setOverrides((o) => ({ ...o, [key]: cents }));
  }

  const nav = (
    <div className="flex items-center gap-1 text-xs text-stone-500">
      {prevParam ? (
        <Link href={`/finance?month=${prevParam}`} aria-label="Previous month" className="rounded-full px-2 py-1 active:bg-stone-100">
          ‹
        </Link>
      ) : (
        <span className="px-2 py-1 opacity-30">‹</span>
      )}
      <span className="font-medium text-stone-700">{monthLabel(month)}</span>
      {nextParam ? (
        <Link href={`/finance?month=${nextParam}`} aria-label="Next month" className="rounded-full px-2 py-1 active:bg-stone-100">
          ›
        </Link>
      ) : (
        <span className="px-2 py-1 opacity-30">›</span>
      )}
    </div>
  );

  return (
    <Section title="Budget" aside={nav} testId="finance-groups">
      {error && <LoadError>{error}</LoadError>}
      {txnError && <LoadError>{txnError}</LoadError>}
      {!error && lines.length === 0 ? (
        <Card>
          <Empty>No budget groups are set up for this household yet, so there&apos;s nothing to total.</Empty>
        </Card>
      ) : (
        !error && (
          <>
            {showSummary && <Summary spent={householdSpentCents} limit={householdLimitCents} />}

            <div className={chart ? "lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start lg:gap-4" : ""}>
            {chart && <Card className="mb-3 p-4 lg:sticky lg:top-4 lg:mb-0">{chart}</Card>}
            <Card>
              <ul className="divide-y divide-stone-100">
                {nestGroups(household).map((e) =>
                  e.kind === "line" ? (
                    <GroupRow key={e.line.key} line={e.line} txns={txnsByGroup[e.line.key] ?? []} onLocal={setLocal} dot={colors[e.line.key]} />
                  ) : (
                    <ParentRow
                      dot={colors[PARENT_ICON_KEY[e.label] ?? e.label]}
                      key={`parent-${e.label}`}
                      label={e.label}
                      spent={e.spent_cents}
                      limit={e.limit_cents}
                      count={e.children.reduce((n, c) => n + (txnsByGroup[c.key]?.length ?? 0), 0)}
                    >
                      {e.children.map((c) => (
                        <GroupRow key={c.key} line={c} txns={txnsByGroup[c.key] ?? []} onLocal={setLocal} />
                      ))}
                    </ParentRow>
                  )
                )}
              </ul>
            </Card>
            </div>

            {separate.length > 0 && (
              <Card>
                <p className="border-b border-stone-100 px-4 py-2 text-xs text-stone-500">Not counted in the budget above</p>
                <ul className="divide-y divide-stone-100">
                  {separate.map((l) => (
                    <GroupRow key={l.key} line={l} txns={txnsByGroup[l.key] ?? []} onLocal={setLocal} />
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

function Summary({ spent, limit }: { spent: number; limit: number | null }) {
  const left = limit === null ? null : limit - spent;
  const over = left !== null && left < 0;
  const pct = limit && limit > 0 ? Math.min(100, Math.max(0, (spent / limit) * 100)) : 0;
  return (
    <Card className="px-4 py-4">
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Spent" value={formatCents(spent, { whole: true })} />
        <Stat label="Budget" value={limit === null ? "—" : formatCents(limit, { whole: true })} />
        <Stat
          label={over ? "Over" : "Left"}
          value={left === null ? "—" : formatCents(Math.abs(left), { whole: true })}
          tone={over ? "text-amber-700" : undefined}
        />
      </div>
      {limit !== null && (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-stone-100" aria-hidden>
          <div className={`h-full rounded-full ${over || pct >= 90 ? "bg-amber-600" : "bg-stone-400"}`} style={{ width: `${over ? 100 : pct}%` }} />
        </div>
      )}
    </Card>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-stone-500">{label}</p>
      <p className={`mt-0.5 font-mono text-lg tabular-nums ${tone ?? "text-stone-800"}`}>{value}</p>
    </div>
  );
}

/** A parent line (Kids, Shopping): the sums, opening to its categories. */
function ParentRow({
  dot,
  label,
  spent,
  limit,
  count,
  children,
}: {
  dot?: string;
  label: string;
  spent: number;
  limit: number | null;
  count: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const status = limitStatus(spent, limit);
  const pct = limit && limit > 0 ? Math.min(100, Math.max(0, (spent / limit) * 100)) : 0;
  const warn = status === "over" || status === "near";
  const panelId = `parent-panel-${label.toLowerCase()}`;
  return (
    <li data-testid={`parent-${label.toLowerCase()}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full px-4 py-3 text-left active:bg-stone-50"
      >
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className={`text-xs text-stone-400 transition-transform ${open ? "rotate-90" : ""}`}>
              ›
            </span>
            {dot && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />}
            <CategoryIcon groupKey={PARENT_ICON_KEY[label] ?? null} size={28} />
            <span className="truncate text-[15px] font-semibold text-stone-800">{label}</span>
          </span>
          <span className="shrink-0 font-mono text-[15px] tabular-nums text-stone-800">
            {formatCents(spent, { whole: true })}
            {limit !== null && <span className="text-xs text-stone-500"> / {formatCents(limit, { whole: true })}</span>}
          </span>
        </div>
        {limit !== null && (
          <div className="ml-4 mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
            <div className={`h-full rounded-full ${warn ? "bg-amber-600" : "bg-stone-400"}`} style={{ width: `${status === "over" ? 100 : pct}%` }} />
          </div>
        )}
        <p className={`ml-4 mt-1 text-xs ${warn ? "text-amber-700" : "text-stone-500"}`}>
          {status === "no_limit" && "No limit set"}
          {(status === "under" || status === "near") && `${formatCents((limit ?? 0) - spent, { whole: true })} left`}
          {status === "over" && `Over by ${formatCents(spent - (limit ?? 0), { whole: true })}`}
          <span className="text-stone-400"> · {count === 1 ? "1 item" : `${count} items`}</span>
        </p>
      </button>
      {open && (
        <ul id={panelId} className="divide-y divide-stone-100 border-t border-stone-100 bg-stone-50/40 pl-4">
          {children}
        </ul>
      )}
    </li>
  );
}

function GroupRow({
  line,
  txns,
  onLocal,
  dot,
}: {
  dot?: string;
  line: GroupLine;
  txns: GroupTxn[];
  onLocal: (key: string, cents: number | null) => void;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [value, setValue] = useState(centsToInput(line.limit_cents));
  const [error, setError] = useState<string | null>(null);

  const status = limitStatus(line.spent_cents, line.limit_cents);
  const pct = line.limit_cents && line.limit_cents > 0 ? Math.min(100, Math.max(0, (line.spent_cents / line.limit_cents) * 100)) : 0;
  const warn = status === "over" || status === "near";
  const panelId = `group-panel-${line.key}`;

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
    <li data-testid={`group-${line.key}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full px-4 py-3 text-left active:bg-stone-50"
      >
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className={`text-xs text-stone-400 transition-transform ${open ? "rotate-90" : ""}`}>
              ›
            </span>
            {dot && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />}
            <CategoryIcon groupKey={line.key} size={28} />
            <span className="truncate text-[15px] font-medium text-stone-800">{line.label}</span>
          </span>
          <span className="shrink-0 font-mono text-[15px] tabular-nums text-stone-800">
            {formatCents(line.spent_cents, { whole: true })}
            {line.limit_cents !== null && (
              <span className="text-xs text-stone-500"> / {formatCents(line.limit_cents, { whole: true })}</span>
            )}
          </span>
        </div>
        {line.limit_cents !== null && (
          <div className="ml-4 mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
            <div className={`h-full rounded-full ${warn ? "bg-amber-600" : "bg-stone-400"}`} style={{ width: `${status === "over" ? 100 : pct}%` }} />
          </div>
        )}
        <p className={`ml-4 mt-1 text-xs ${warn ? "text-amber-700" : "text-stone-500"}`}>
          {status === "no_limit" && "No limit set"}
          {(status === "under" || status === "near") && `${formatCents((line.limit_cents ?? 0) - line.spent_cents, { whole: true })} left`}
          {status === "over" && `Over by ${formatCents(line.spent_cents - (line.limit_cents ?? 0), { whole: true })}`}
          <span className="text-stone-400"> · {txns.length === 1 ? "1 item" : `${txns.length} items`}</span>
        </p>
      </button>

      {open && (
        <div id={panelId} className="border-t border-stone-100 bg-stone-50/60 px-4 pb-3 pt-1">
          {txns.length === 0 ? (
            <p className="py-3 text-sm text-stone-500">Nothing in this group this month.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {txns.map((t) => (
                <li key={t.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="w-12 shrink-0 text-xs tabular-nums text-stone-500">{shortDate(t.posted_on)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-stone-700" title={t.description}>
                    {merchantName(t.description, t.counterparty)}
                  </span>
                  <span className={`shrink-0 font-mono text-sm tabular-nums ${t.amount_cents < 0 ? FALLING_TEXT : "text-stone-800"}`}>
                    {t.amount_cents < 0 ? `+${formatCents(-t.amount_cents)}` : formatCents(t.amount_cents)}
                  </span>
                </li>
              ))}
            </ul>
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
            <button type="button" onClick={() => setEditing(true)} className={`${secondaryButton} mt-2`}>
              {line.limit_cents === null ? "Set a monthly limit" : "Change limit"}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

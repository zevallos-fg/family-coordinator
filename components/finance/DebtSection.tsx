"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Sheet } from "@/components/ui/Sheet";
import { UNDO_DURATION_MS } from "@/lib/undo";
import { logDebtSnapshot, saveDebt, setDebtActive } from "@/app/(app)/finance/actions";
import {
  DEBT_KINDS,
  bpsToInput,
  centsToInput,
  debtChangeSentence,
  debtDirection,
  formatApr,
  formatCents,
  monthLabel,
  ordinal,
  shortDate,
} from "@/lib/finance/ui";
import {
  Badge,
  Card,
  Empty,
  FALLING_TEXT,
  FormError,
  LoadError,
  OwnerSelect,
  RISING_TEXT,
  Section,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
} from "./parts";
import { useActionSubmit } from "./useActionSubmit";
import type { AccountOption, DebtRow, DebtSummary, LastSnapshot, PayoffRow } from "./types";

type Props = {
  summary: DebtSummary | null;
  summaryError: string | null;
  payoff: PayoffRow[];
  payoffError: string | null;
  debts: DebtRow[];
  debtsError: string | null;
  lastSnapshots: Record<string, LastSnapshot>;
  accounts: AccountOption[];
  currentMonth: string;
  today: string;
};

type SheetState =
  | { kind: "add" }
  | { kind: "edit"; debt: DebtRow }
  | { kind: "log"; debt: DebtRow }
  | null;

/**
 * Debt — the top of the page, because getting out of debt is the goal.
 *
 * Total now, which way it moved since last month, what interest and late fees
 * cost this month, and the order to pay things off (highest APR first).
 */
export function DebtSection({
  summary,
  summaryError,
  payoff,
  payoffError,
  debts,
  debtsError,
  lastSnapshots,
  accounts,
  currentMonth,
  today,
}: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [sheet, setSheet] = useState<SheetState>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const visibleDebts = debts.filter((d) => !hidden.has(d.id));
  const debtById = new Map(visibleDebts.map((d) => [d.id, d]));

  // Payoff order from the view (debts with no balance yet are in it, with a
  // null balance). The view drops paid-off debts; they are listed after it so
  // a payoff is visible rather than a debt silently vanishing. Anything else the
  // view did not return goes at the end too, so nothing disappears.
  const ranked = payoff.filter((p) => p.debt_id && debtById.has(p.debt_id));
  const rankedIds = new Set(ranked.map((p) => p.debt_id));
  const unranked = visibleDebts.filter((d) => !rankedIds.has(d.id));
  const paidOff = unranked.filter((d) => (lastSnapshots[d.id]?.balance_cents ?? 1) <= 0);
  const notReturned = unranked.filter((d) => !paidOff.includes(d));
  const [showAll, setShowAll] = useState(false);
  const [showPaid, setShowPaid] = useState(false);
  const aprKnown = ranked.filter((p) => p.apr_bps !== null && p.apr_bps !== undefined).length;
  const orderNote =
    aprKnown === 0
      ? "No APRs saved yet, so this is smallest balance first. Save each card's APR to switch to highest rate first."
      : aprKnown < ranked.length
        ? "Highest APR first; debts without an APR come after, smallest balance first. Extra money goes to the top one."
        : "Highest APR first. Extra money goes to the top one.";
  const TOP = 3;

  const direction = debtDirection(summary?.change_cents, summary?.prev_total_balance_cents);
  const isCurrent = summary?.as_of_month?.slice(0, 7) === currentMonth.slice(0, 7);
  const lateFees = isCurrent ? (summary?.late_fee_cents ?? 0) : 0;

  async function remove(debt: DebtRow) {
    setSheet(null);
    setHidden((h) => new Set(h).add(debt.id));
    const result = await setDebtActive(debt.id, false);
    if (!result.ok) {
      setHidden((h) => {
        const n = new Set(h);
        n.delete(debt.id);
        return n;
      });
      toast.error(result.error.userMessage);
      return;
    }
    startTransition(() => router.refresh());
    toast.success(`${debt.name} removed`, {
      duration: UNDO_DURATION_MS,
      action: {
        label: "Undo",
        onClick: async () => {
          setHidden((h) => {
            const n = new Set(h);
            n.delete(debt.id);
            return n;
          });
          const back = await setDebtActive(debt.id, true);
          if (!back.ok) {
            setHidden((h) => new Set(h).add(debt.id));
            toast.error(`Couldn't undo that. ${back.error.userMessage}`);
            return;
          }
          startTransition(() => router.refresh());
        },
      },
    });
  }

  return (
    <Section
      title="Debt"
      testId="finance-debt"
      aside={
        <button type="button" className={secondaryButton} onClick={() => setSheet({ kind: "add" })}>
          Add a debt
        </button>
      }
    >
      {summaryError && <LoadError>{summaryError}</LoadError>}

      <Card className="px-4 py-4">
        {summary && summary.total_balance_cents !== null ? (
          <>
            <p className="text-[11px] text-stone-500">
              Total owed{summary.as_of_month ? `, ${monthLabel(summary.as_of_month)}` : ""}
              {!isCurrent && summary.as_of_month ? " (latest month on record)" : ""}
            </p>
            <p className="mt-0.5 font-mono text-3xl tabular-nums text-stone-800" data-testid="debt-total">
              {formatCents(summary.total_balance_cents)}
            </p>
            <p
              className={`mt-1 text-sm ${
                direction === "falling" ? FALLING_TEXT : direction === "rising" ? RISING_TEXT : "text-stone-500"
              }`}
              data-testid="debt-change"
              data-direction={direction}
            >
              {direction === "falling" ? "▼ " : direction === "rising" ? "▲ " : ""}
              {debtChangeSentence(direction, summary.change_cents)}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-stone-100 pt-3 text-xs">
              <div>
                <p className="text-stone-500">Interest this month</p>
                <p className="font-mono tabular-nums text-stone-800">
                  {isCurrent ? formatCents(summary.interest_cents ?? 0) : "None recorded yet"}
                </p>
              </div>
              <div>
                <p className="text-stone-500">Late fees this month</p>
                <p className={`font-mono tabular-nums ${lateFees > 0 ? RISING_TEXT : "text-stone-800"}`}>
                  {isCurrent ? formatCents(lateFees) : "None recorded yet"}
                  <span className="ml-1 font-sans text-[10px] text-stone-500">target $0</span>
                </p>
              </div>
            </div>
          </>
        ) : (
          !summaryError && (
            <p className="text-sm text-stone-500">
              {visibleDebts.length === 0
                ? "No debts yet. Add each card and loan, then log what you owe on it, and the total appears here."
                : "Log a balance for each debt below and the total appears here."}
            </p>
          )
        )}
      </Card>

      {payoffError && <LoadError>{payoffError}</LoadError>}
      {debtsError && <LoadError>{debtsError}</LoadError>}

      <Card>
        <p className="border-b border-stone-100 px-4 py-2 text-[11px] text-stone-500">
          Payoff order: {orderNote}
        </p>
        {ranked.length === 0 && notReturned.length === 0 ? (
          paidOff.length > 0 ? (
            <Empty>Every debt here is paid off.</Empty>
          ) : (
          <Empty>Nothing to pay off yet. Add a debt to start the list.</Empty>
          )
        ) : (
          <ol className="divide-y divide-stone-100">
            {(showAll ? ranked : ranked.slice(0, TOP)).map((p, i) => {
              const debt = debtById.get(p.debt_id as string)!;
              return (
                <DebtLine
                  key={debt.id}
                  position={i + 1}
                  debt={debt}
                  balanceCents={p.balance_cents}
                  last={lastSnapshots[debt.id]}
                  today={today}
                  onEdit={() => setSheet({ kind: "edit", debt })}
                  onLog={() => setSheet({ kind: "log", debt })}
                />
              );
            })}
            {(showAll ? notReturned : []).map((debt) => (
              <DebtLine
                key={debt.id}
                position={null}
                debt={debt}
                balanceCents={lastSnapshots[debt.id]?.balance_cents ?? null}
                last={lastSnapshots[debt.id]}
                today={today}
                onEdit={() => setSheet({ kind: "edit", debt })}
                onLog={() => setSheet({ kind: "log", debt })}
              />
            ))}
          </ol>
        )}
        {ranked.length + notReturned.length > TOP && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="w-full border-t border-stone-100 px-4 py-2 text-left text-xs text-stone-500"
            data-testid="debts-show-all"
          >
            {showAll ? "Show the top 3" : `Show all ${ranked.length + notReturned.length} debts`}
          </button>
        )}
        {paidOff.length > 0 && (
          <button
            type="button"
            onClick={() => setShowPaid((v) => !v)}
            className="w-full border-t border-stone-100 px-4 py-2 text-left text-xs text-stone-500"
          >
            {showPaid ? "Hide paid off" : `${paidOff.length} paid off`}
          </button>
        )}
        {paidOff.length > 0 && showPaid && (
          <ul className="divide-y divide-stone-100 border-t border-stone-100">
            {paidOff.map((debt) => (
              <li key={debt.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0 truncate text-sm text-stone-500">
                  {debt.name}{" "}
                  <span className={`text-[11px] ${FALLING_TEXT}`}>
                    paid off{lastSnapshots[debt.id] ? ` as of ${shortDate(lastSnapshots[debt.id].as_of)}` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => setSheet({ kind: "log", debt })} className={secondaryButton}>
                    Update
                  </button>
                  <button type="button" onClick={() => setSheet({ kind: "edit", debt })} className={secondaryButton}>
                    Edit
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Sheet
        open={sheet?.kind === "add" || sheet?.kind === "edit"}
        onClose={() => setSheet(null)}
        title={sheet?.kind === "edit" ? `Edit ${sheet.debt.name}` : "Add a debt"}
      >
        {(sheet?.kind === "add" || sheet?.kind === "edit") && (
          <DebtForm
            key={sheet.kind === "edit" ? sheet.debt.id : "new"}
            debt={sheet.kind === "edit" ? sheet.debt : null}
            accounts={accounts}
            onDone={(name) => {
              toast.success(sheet.kind === "edit" ? `${name} saved` : `${name} added. Log its balance next.`);
              setSheet(null);
            }}
            onRemove={sheet.kind === "edit" ? () => remove(sheet.debt) : undefined}
          />
        )}
      </Sheet>

      <Sheet
        open={sheet?.kind === "log"}
        onClose={() => setSheet(null)}
        title={sheet?.kind === "log" ? `Balance: ${sheet.debt.name}` : "Log a balance"}
      >
        {sheet?.kind === "log" && (
          <SnapshotForm
            key={sheet.debt.id}
            debt={sheet.debt}
            last={lastSnapshots[sheet.debt.id]}
            today={today}
            onDone={() => {
              toast.success(`Balance logged for ${sheet.debt.name}`);
              setSheet(null);
            }}
          />
        )}
      </Sheet>
    </Section>
  );
}

function DebtLine({
  position,
  debt,
  balanceCents,
  last,
  today,
  onEdit,
  onLog,
}: {
  position: number | null;
  debt: DebtRow;
  balanceCents: number | null;
  last: LastSnapshot | undefined;
  today: string;
  onEdit: () => void;
  onLog: () => void;
}) {
  const staleLog = !last || last.as_of.slice(0, 7) !== today.slice(0, 7);
  return (
    <li className="px-4 py-3" data-testid={`debt-${debt.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-stone-800">
            {position !== null && (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-50 text-[10px] text-amber-700 ring-1 ring-amber-200">
                {position}
              </span>
            )}
            <span className="truncate">{debt.name}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            {formatApr(debt.apr_bps)} · {debt.owner_label}
            {debt.min_payment_cents !== null && ` · min ${formatCents(debt.min_payment_cents)}`}
            {debt.due_day !== null && ` · due the ${ordinal(debt.due_day)}`}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            {last ? `Balance logged ${shortDate(last.as_of)}` : "No balance logged yet, so it isn't in the total"}
          </p>
        </div>
        <p className="shrink-0 font-mono text-sm tabular-nums text-stone-800">
          {balanceCents === null ? "—" : formatCents(balanceCents)}
        </p>
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onLog} className={staleLog ? primaryButton : secondaryButton}>
          {staleLog ? "Log this month's balance" : "Update balance"}
        </button>
        <button type="button" onClick={onEdit} className={secondaryButton}>
          Edit
        </button>
      </div>
    </li>
  );
}

function DebtForm({
  debt,
  accounts,
  onDone,
  onRemove,
}: {
  debt: DebtRow | null;
  accounts: AccountOption[];
  onDone: (name: string) => void;
  onRemove?: () => void;
}) {
  const [name, setName] = useState(debt?.name ?? "");
  const { onSubmit, pending, error } = useActionSubmit(saveDebt, () => onDone(name || "Debt"));
  const credit = accounts.filter((a) => a.type === "credit");

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <FormError message={error} />
      {debt && <input type="hidden" name="id" value={debt.id} />}
      <div>
        <label className={labelClass} htmlFor="debt-name">
          Name
        </label>
        <input
          id="debt-name"
          name="name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Cap One Venture, LendingClub"
          className={inputClass}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Kind</label>
          <select name="kind" defaultValue={debt?.kind ?? "credit_card"} className={inputClass}>
            {DEBT_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>Whose</label>
          <OwnerSelect defaultValue={debt?.owner_label} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>APR %</label>
          <input name="apr" inputMode="decimal" defaultValue={bpsToInput(debt?.apr_bps)} placeholder="24.99" className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Minimum payment $</label>
          <input
            name="min_payment"
            inputMode="decimal"
            defaultValue={centsToInput(debt?.min_payment_cents)}
            placeholder="35.00"
            className={inputClass}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Due day</label>
          <input
            name="due_day"
            type="number"
            min={1}
            max={31}
            defaultValue={debt?.due_day ?? ""}
            placeholder="15"
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Credit limit $</label>
          <input
            name="credit_limit"
            inputMode="decimal"
            defaultValue={centsToInput(debt?.credit_limit_cents)}
            placeholder="Cards only"
            className={inputClass}
          />
        </div>
      </div>
      {credit.length > 0 && (
        <div>
          <label className={labelClass}>Linked card account (balance syncs from the bank)</label>
          <select name="account_id" defaultValue={debt?.account_id ?? ""} className={inputClass}>
            <option value="">Not linked: log balances by hand</option>
            {credit.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="text-[11px] text-stone-500">Leave the APR blank if you don&apos;t know it; it goes to the end of the payoff order.</p>
      <div className="flex items-center justify-between gap-3 pt-1">
        {onRemove ? (
          <button type="button" onClick={onRemove} className="text-xs text-red-600">
            Remove (paid off or closed)
          </button>
        ) : (
          <span />
        )}
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Saving…" : debt ? "Save" : "Add debt"}
        </button>
      </div>
    </form>
  );
}

function SnapshotForm({
  debt,
  last,
  today,
  onDone,
}: {
  debt: DebtRow;
  last: LastSnapshot | undefined;
  today: string;
  onDone: () => void;
}) {
  const { onSubmit, pending, error } = useActionSubmit(logDebtSnapshot, onDone);
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <FormError message={error} />
      <input type="hidden" name="debt_id" value={debt.id} />
      <p className="text-xs text-stone-500">
        {last
          ? `Last logged: ${formatCents(last.balance_cents)} on ${shortDate(last.as_of)}.`
          : "No balance logged for this debt yet."}{" "}
        Use the balance on the statement or the app today.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Balance owed $</label>
          <input name="balance" inputMode="decimal" required placeholder="0.00" autoFocus className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>As of</label>
          <input name="as_of" type="date" defaultValue={today} max={today} className={inputClass} />
        </div>
      </div>
      {debt.account_id && (
        <p className="text-[11px] text-stone-500">
          <Badge tone="plan">Linked</Badge> Sync logs this card&apos;s balance too; a figure you enter here is kept alongside it.
        </p>
      )}
      <div className="flex justify-end">
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Saving…" : "Log balance"}
        </button>
      </div>
    </form>
  );
}

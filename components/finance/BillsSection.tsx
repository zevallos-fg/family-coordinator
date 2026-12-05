"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Sheet } from "@/components/ui/Sheet";
import { UNDO_DURATION_MS } from "@/lib/undo";
import { saveBill, setBillActive } from "@/app/(app)/finance/actions";
import { cashCoversBills, centsToInput, formatCents, ordinal, relativeDay, shortDate } from "@/lib/finance/ui";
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
import type { AccountOption, BillDueRow, BillRow, DebtRow } from "./types";

type Props = {
  due: BillDueRow[];
  dueError: string | null;
  bills: BillRow[];
  billsError: string | null;
  /** Open checking balances summed; null when no checking balance is known. */
  checkingCashCents: number | null;
  accounts: AccountOption[];
  debts: Pick<DebtRow, "id" | "name">[];
  today: string;
};

type SheetState = { kind: "add" } | { kind: "edit"; bill: BillRow } | null;

/**
 * Due soon: the next 14 days of bills, paid or not, and whether checking cash
 * covers the unpaid ones. This is the screen that catches a missed payment
 * before it becomes a late fee.
 */
export function BillsSection({ due, dueError, bills, billsError, checkingCashCents, accounts, debts, today }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [sheet, setSheet] = useState<SheetState>(null);
  const [showAll, setShowAll] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const visibleDue = due.filter((b) => !b.bill_id || !hidden.has(b.bill_id));
  const visibleBills = bills.filter((b) => !hidden.has(b.id));
  const coverage = cashCoversBills(checkingCashCents, visibleDue);
  const billById = new Map(visibleBills.map((b) => [b.id, b]));

  function unhide(id: string) {
    setHidden((h) => {
      const n = new Set(h);
      n.delete(id);
      return n;
    });
  }

  async function remove(bill: BillRow) {
    setSheet(null);
    setHidden((h) => new Set(h).add(bill.id));
    const result = await setBillActive(bill.id, false);
    if (!result.ok) {
      unhide(bill.id);
      toast.error(result.error.userMessage);
      return;
    }
    startTransition(() => router.refresh());
    toast.success(`${bill.name} removed`, {
      duration: UNDO_DURATION_MS,
      action: {
        label: "Undo",
        onClick: async () => {
          unhide(bill.id);
          const back = await setBillActive(bill.id, true);
          if (!back.ok) {
            setHidden((h) => new Set(h).add(bill.id));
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
      title="Due soon"
      testId="finance-bills"
      aside={
        <button type="button" className={secondaryButton} onClick={() => setSheet({ kind: "add" })}>
          Add a bill
        </button>
      }
    >
      {dueError && <LoadError>{dueError}</LoadError>}

      {!dueError && <CoverageLine coverage={coverage} />}

      <Card>
        {visibleDue.length === 0 ? (
          !dueError && (
            <Empty>
              {visibleBills.length === 0
                ? "No bills set up yet. Add rent, cards and loans with their due day, and the next 14 days show here."
                : "Nothing is due in the next 14 days."}
            </Empty>
          )
        ) : (
          <ul className="divide-y divide-stone-100">
            {visibleDue.map((b) => {
              const bill = b.bill_id ? billById.get(b.bill_id) : undefined;
              return (
                <li key={`${b.bill_id}-${b.due_on}`} className="flex items-center justify-between gap-3 px-4 py-3">
                  <button
                    type="button"
                    disabled={!bill}
                    onClick={() => bill && setSheet({ kind: "edit", bill })}
                    className="min-w-0 text-left"
                  >
                    <span className="flex flex-wrap items-center gap-1.5 text-sm text-stone-800">
                      <span className="truncate">{b.name}</span>
                      {b.autopay && <Badge tone="plan">Autopay</Badge>}
                      {b.paid === true && <Badge>Paid</Badge>}
                      {b.paid === false && <Badge tone="accent">Unpaid</Badge>}
                      {b.paid === null && <Badge>Can&apos;t tell if paid</Badge>}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-stone-500">
                      {b.due_on
                        ? `${b.due_on < today && b.paid !== true ? "Overdue: " : ""}${shortDate(b.due_on)}, ${relativeDay(today, b.due_on)}`
                        : "Due date unknown"}
                      {b.owner_label && ` · ${b.owner_label}`}
                      {b.paid === null && " · add how it shows on the statement so it can be marked paid"}
                    </span>
                  </button>
                  <span className={`shrink-0 font-mono text-sm tabular-nums ${b.paid === true ? "text-stone-500 line-through" : "text-stone-800"}`}>
                    {b.amount_cents === null ? "varies" : formatCents(b.amount_cents)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {billsError && <LoadError>{billsError}</LoadError>}

      {visibleBills.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowAll((v) => !v)} className="px-1 text-xs text-stone-500 underline underline-offset-4">
            {showAll ? "Hide all bills" : `All bills (${visibleBills.length})`}
          </button>
          {showAll && (
            <Card className="mt-2">
              <ul className="divide-y divide-stone-100">
                {visibleBills.map((bill) => (
                  <li key={bill.id}>
                    <button
                      type="button"
                      onClick={() => setSheet({ kind: "edit", bill })}
                      className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left active:bg-stone-100"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-stone-800">{bill.name}</span>
                        <span className="block text-[11px] text-stone-500">
                          Due the {ordinal(bill.due_day)} · {bill.owner_label}
                          {bill.autopay ? " · autopay" : ""}
                          {!bill.match_text && " · no match text, so it can't be marked paid"}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-sm tabular-nums text-stone-600">
                        {bill.amount_cents === null ? "varies" : formatCents(bill.amount_cents)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      <Sheet open={sheet !== null} onClose={() => setSheet(null)} title={sheet?.kind === "edit" ? `Edit ${sheet.bill.name}` : "Add a bill"}>
        {sheet && (
          <BillForm
            key={sheet.kind === "edit" ? sheet.bill.id : "new"}
            bill={sheet.kind === "edit" ? sheet.bill : null}
            accounts={accounts}
            debts={debts}
            onDone={(name) => {
              toast.success(sheet.kind === "edit" ? `${name} saved` : `${name} added`);
              setSheet(null);
            }}
            onRemove={sheet.kind === "edit" ? () => remove(sheet.bill) : undefined}
          />
        )}
      </Sheet>
    </Section>
  );
}

function CoverageLine({ coverage }: { coverage: ReturnType<typeof cashCoversBills> }) {
  const varying =
    coverage.varyingCount > 0
      ? ` ${coverage.varyingCount} bill${coverage.varyingCount === 1 ? " has" : "s have"} no fixed amount and ${coverage.varyingCount === 1 ? "isn't" : "aren't"} counted.`
      : "";

  const unknownPaid =
    coverage.status !== "nothing_unpaid" && coverage.unknownPaidCount > 0
      ? ` ${coverage.unknownPaidCount} bill${coverage.unknownPaidCount === 1 ? "" : "s"} that can't be checked ${coverage.unknownPaidCount === 1 ? "is" : "are"} counted as unpaid.`
      : "";
  let text: string;
  let tone: string;
  switch (coverage.status) {
    case "nothing_unpaid":
      return null;
    case "unknown_cash":
      text = `${formatCents(coverage.unpaidCents)} unpaid. No checking balance yet, so there's no way to tell if it's covered. Connect or sync the checking account.${unknownPaid}${varying}`;
      tone = "text-stone-600";
      break;
    case "covered":
      text = `Checking (${formatCents(coverage.cashCents)}) covers the ${formatCents(coverage.unpaidCents)} still unpaid, with ${formatCents(coverage.leftoverCents)} left.${unknownPaid}${varying}`;
      tone = FALLING_TEXT;
      break;
    case "short":
      text = `Checking (${formatCents(coverage.cashCents)}) is ${formatCents(coverage.shortByCents)} short of the ${formatCents(coverage.unpaidCents)} still unpaid. Move money in before the due dates.${unknownPaid}${varying}`;
      tone = RISING_TEXT;
      break;
  }
  return (
    <p className={`px-1 text-xs ${tone}`} data-testid="bills-coverage" data-status={coverage.status}>
      {text}
    </p>
  );
}

function BillForm({
  bill,
  accounts,
  debts,
  onDone,
  onRemove,
}: {
  bill: BillRow | null;
  accounts: AccountOption[];
  debts: Pick<DebtRow, "id" | "name">[];
  onDone: (name: string) => void;
  onRemove?: () => void;
}) {
  const [name, setName] = useState(bill?.name ?? "");
  const { onSubmit, pending, error } = useActionSubmit(saveBill, () => onDone(name || "Bill"));
  const checking = accounts.filter((a) => a.type === "depository");

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <FormError message={error} />
      {bill && <input type="hidden" name="id" value={bill.id} />}
      <div>
        <label className={labelClass} htmlFor="bill-name">
          Name
        </label>
        <input
          id="bill-name"
          name="name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Rent, FPL, Citi card"
          className={inputClass}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Amount $</label>
          <input name="amount" inputMode="decimal" defaultValue={centsToInput(bill?.amount_cents)} placeholder="Blank if it varies" className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Due day</label>
          <input name="due_day" type="number" min={1} max={31} required defaultValue={bill?.due_day ?? ""} placeholder="1" className={inputClass} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>Whose</label>
          <OwnerSelect defaultValue={bill?.owner_label} />
        </div>
        <label className="flex items-end gap-2 pb-2 text-sm text-stone-700">
          <input type="checkbox" name="autopay" defaultChecked={bill?.autopay ?? false} className="h-4 w-4 accent-amber-600" />
          Autopay
        </label>
      </div>
      <div>
        <label className={labelClass}>How the payment shows on the statement</label>
        <input name="match_text" defaultValue={bill?.match_text ?? ""} placeholder="e.g. FPL DIRECT" className={inputClass} />
        <p className="mt-1 text-[11px] text-stone-500">Part of the transaction description. It&apos;s how the bill gets marked paid.</p>
      </div>
      {checking.length > 0 && (
        <div>
          <label className={labelClass}>Paid from</label>
          <select name="pay_from_account_id" defaultValue={bill?.pay_from_account_id ?? ""} className={inputClass}>
            <option value="">Not set</option>
            {checking.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {debts.length > 0 && (
        <div>
          <label className={labelClass}>Pays down a debt</label>
          <select name="debt_id" defaultValue={bill?.debt_id ?? ""} className={inputClass}>
            <option value="">No</option>
            {debts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 pt-1">
        {onRemove ? (
          <button type="button" onClick={onRemove} className="text-xs text-red-600">
            Remove this bill
          </button>
        ) : (
          <span />
        )}
        <button type="submit" disabled={pending} className={primaryButton}>
          {pending ? "Saving…" : bill ? "Save" : "Add bill"}
        </button>
      </div>
    </form>
  );
}

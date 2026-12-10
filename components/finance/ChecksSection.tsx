import { formatCents, shortDate } from "@/lib/finance/ui";
import { Card, LoadError, Section } from "./parts";
import type { AccountView } from "./types";
import type { FinViewRow } from "@/lib/supabase/database.types";

type Props = {
  unmatched: FinViewRow<"v_fin_pass_through_unmatched">[];
  unmatchedError: string | null;
  stale: AccountView[];
  coverageError: string | null;
  /** False when there are no accounts at all: "no stale accounts" would then mean nothing. */
  hasAccounts: boolean;
};

/**
 * The monthly checks: pension wires that came in without a matching transfer
 * out (or the reverse), and accounts that have gone quiet. A dead feed that
 * nobody notices is the failure these exist to catch, so a clean result is
 * stated, not left blank.
 */
export function ChecksSection({ unmatched, unmatchedError, stale, coverageError, hasAccounts }: Props) {
  return (
    <Section title="Checks" testId="finance-checks">
      <Card>
        <div className="border-b border-stone-100 px-4 py-3">
          <p className="text-sm font-medium text-stone-800">Pension pass-through</p>
          {unmatchedError ? (
            <div className="mt-2">
              <LoadError>{unmatchedError}</LoadError>
            </div>
          ) : unmatched.length === 0 ? (
            <p className="mt-0.5 text-xs text-stone-500">
              Every Bancolombia wire has a matching transfer out within 5 days, and every transfer out has its wire.
            </p>
          ) : (
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-amber-700">
                {unmatched.length} unmatched since {unmatched.map((u) => u.posted_on ?? "").filter(Boolean).sort()[0] ? shortDate(unmatched.map((u) => u.posted_on ?? "").filter(Boolean).sort()[0]) : "earlier"}
                {" · "}newest {unmatched.map((u) => u.posted_on ?? "").filter(Boolean).sort().slice(-1)[0] ? shortDate(unmatched.map((u) => u.posted_on ?? "").filter(Boolean).sort().slice(-1)[0]) : "unknown"}
              </summary>
            <ul className="mt-2 space-y-2">
              {unmatched.map((u) => {
                const inbound = u.direction === "inbound";
                return (
                  <li key={u.txn_id ?? `${u.posted_on}-${u.amount_cents}`} className="rounded-lg bg-amber-50 px-3 py-2 ring-1 ring-amber-200">
                    <p className="text-xs text-amber-900">
                      {inbound
                        ? `${formatCents(Math.abs(u.amount_cents ?? 0))} wire in on ${u.posted_on ? shortDate(u.posted_on) : "an unknown date"} has no matching transfer out within 5 days.`
                        : `${formatCents(Math.abs(u.amount_cents ?? 0))} transfer out on ${u.posted_on ? shortDate(u.posted_on) : "an unknown date"} has no matching wire in during the 5 days before.`}
                    </p>
                    {u.description && <p className="mt-0.5 break-words text-[11px] text-stone-500">{u.description}</p>}
                  </li>
                );
              })}
            </ul>
            </details>
          )}
        </div>

        <div className="px-4 py-3">
          <p className="text-sm font-medium text-stone-800">Account feeds</p>
          {coverageError ? (
            <div className="mt-2">
              <LoadError>{coverageError}</LoadError>
            </div>
          ) : !hasAccounts ? (
            <p className="mt-0.5 text-xs text-stone-500">No accounts connected yet, so there are no feeds to check.</p>
          ) : stale.length === 0 ? (
            <p className="mt-0.5 text-xs text-stone-500">Every account has synced or had a transaction in the last 10 days.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {stale.map((a) => (
                <li key={a.id} className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-red-200">
                  {a.institution_name ? `${a.institution_name} ` : ""}
                  {a.name}
                  {a.last_four ? ` ••${a.last_four}` : ""} ({a.owner_label}): nothing new in over 10 days.{" "}
                  {a.last_txn_on ? `Last transaction ${shortDate(a.last_txn_on)}.` : "No transactions yet."}{" "}
                  {a.imported ? "Import a fresh statement." : "Try Sync now; if it stays quiet, reconnect it."}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </Section>
  );
}

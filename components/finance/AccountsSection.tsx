"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatCents, readRouteError, syncedAgo } from "@/lib/finance/ui";
import { Badge, Card, Empty, FormError, LoadError, Section, secondaryButton } from "./parts";
import { SimpleFinConnect } from "./SimpleFinConnect";
import type { AccountView, EnrollmentView } from "./types";

type Props = {
  accounts: AccountView[];
  accountsError: string | null;
  enrollments: EnrollmentView[];
  enrollmentsError: string | null;
  /** ISO timestamp of the render, so "synced 3 hours ago" is stable through hydration. */
  nowIso: string;
};

/**
 * Accounts: who owns each one, where it is, when it last synced, and a red
 * flag when it has gone quiet. Connect and Sync live here.
 */
export function AccountsSection({ accounts, accountsError, enrollments, enrollmentsError, nowIso }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [showImported, setShowImported] = useState(false);
  const imported = accounts.filter((a) => a.imported);
  const shown = showImported ? accounts : accounts.filter((a) => !a.imported);
  const now = new Date(nowIso);
  const failing = enrollments.filter((e) => e.status !== "active" || e.last_error);
  const connected = enrollments.length > 0;

  async function syncNow() {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch("/api/finance/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setSyncError(readRouteError(body, res.status, "Sync failed."));
        return;
      }
      toast.success("Sync finished");
      startTransition(() => router.refresh());
    } catch {
      setSyncError("Couldn't reach the server to sync. Check the connection and try again.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Section
      title="Accounts"
      testId="finance-accounts"
      aside={
        connected ? (
          <button type="button" onClick={syncNow} disabled={syncing} className={secondaryButton} data-testid="finance-sync">
            {syncing ? "Syncing…" : "Sync now"}
          </button>
        ) : undefined
      }
    >
      <FormError message={syncError} />
      {accountsError && <LoadError>{accountsError}</LoadError>}
      {enrollmentsError && <LoadError>{enrollmentsError}</LoadError>}

      {failing.map((e) => (
        <p key={e.id} role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-red-200">
          {e.institution_name ?? "The bank feed"}{" "}
          {e.status === "disconnected" ? "is disconnected; reconnect it with a new setup token." : e.status === "active" ? "says" : "didn't sync"}
          {e.last_error ? `: ${e.last_error}` : "."}
        </p>
      ))}

      {!accountsError && (
        <Card>
          {accounts.length === 0 ? (
            <Empty>No accounts yet. Connect a bank below, or import a statement further down.</Empty>
          ) : (
            <ul className="divide-y divide-stone-100">
              {shown.map((a) => (
                <li key={a.id} className="px-4 py-3" data-testid={`account-${a.id}`} data-stale={a.is_stale ? "true" : "false"}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm text-stone-800">
                        <span className="truncate">{a.name}</span>
                        {a.last_four && <span className="font-mono text-xs text-stone-500">••{a.last_four}</span>}
                        {a.is_stale && <Badge tone="alert">No data in 10+ days</Badge>}
                        {a.imported && <Badge>Imported</Badge>}
                      </p>
                      <p className="mt-0.5 text-[11px] text-stone-500">
                        {a.institution_name ?? "Unknown institution"} · {a.owner_label} ·{" "}
                        {a.imported ? "from CSV imports" : `synced ${syncedAgo(a.last_synced_at, now)}`}
                      </p>
                    </div>
                    {a.balance_cents !== null && (
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-sm tabular-nums text-stone-800">{formatCents(a.balance_cents)}</p>
                        <p className="text-[10px] text-stone-500">{a.type === "credit" ? "owed" : "balance"}</p>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {imported.length > 0 && imported.length < accounts.length && (
            <button
              type="button"
              onClick={() => setShowImported((v) => !v)}
              className="w-full border-t border-stone-100 px-4 py-2 text-left text-xs text-stone-500"
            >
              {showImported ? "Hide CSV history accounts" : `${imported.length} CSV history accounts (older months from statements)`}
            </button>
          )}
        </Card>
      )}

      <SimpleFinConnect connected={connected} />
    </Section>
  );
}

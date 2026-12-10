"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { readRouteError } from "@/lib/finance/ui";
import { Card, FormError, inputClass, primaryButton, secondaryButton } from "./parts";

/**
 * Connect (or reconnect) the family's SimpleFIN Bridge with a one-time setup
 * token. The token lives only in this textarea until it goes into the POST
 * body; it is never put in state beyond the field, logged, or shown back.
 */
export function SimpleFinConnect({ connected }: { connected: boolean }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(!connected);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const field = form.elements.namedItem("setupToken") as HTMLTextAreaElement | null;
    const setupToken = field?.value.trim() ?? "";
    if (!setupToken) {
      setError("Paste the setup token from SimpleFIN first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setupToken }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (field) field.value = "";
      if (!res.ok) {
        setError(readRouteError(body, res.status, "Couldn't connect."));
        return;
      }
      const b = (body ?? {}) as { warning?: string; accounts?: number; transactions?: number; messages?: string[] };
      if (b.warning) toast.warning(b.warning);
      else toast.success(`Connected: ${b.accounts ?? 0} accounts, ${b.transactions ?? 0} transactions`);
      for (const m of b.messages ?? []) toast.message(m);
      setOpen(false);
      startTransition(() => router.refresh());
    } catch {
      setError("Couldn't reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={secondaryButton} data-testid="simplefin-reconnect">
        {connected ? "Reconnect bank feed" : "Connect bank feed"}
      </button>
    );
  }

  return (
    <Card className="px-4 py-3">
      <form onSubmit={submit} className="space-y-2" data-testid="simplefin-connect">
        <p className="text-sm font-medium text-stone-800">{connected ? "Reconnect bank feed" : "Connect bank feed"}</p>
        <p className="text-xs text-stone-500">
          In SimpleFIN Bridge, create a setup token for this app and paste it here. It works once; the app swaps it for
          read-only access and keeps that locked in the database vault.
        </p>
        <textarea
          name="setupToken"
          rows={3}
          autoComplete="off"
          spellCheck={false}
          aria-label="SimpleFIN setup token"
          placeholder="Setup token"
          className={`${inputClass} font-mono text-xs`}
        />
        <FormError message={error} />
        <div className="flex gap-2">
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? "Connecting…" : "Connect"}
          </button>
          {connected && (
            <button type="button" onClick={() => setOpen(false)} className={secondaryButton}>
              Cancel
            </button>
          )}
        </div>
      </form>
    </Card>
  );
}

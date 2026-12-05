"use client";

import { READ_ONLY_PRODUCTS } from "@/lib/finance/teller-scope";
import { useRef, useState, useTransition } from "react";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { OWNER_LABELS, readRouteError, type OwnerLabel } from "@/lib/finance/ui";
import { FormError, primaryButton, secondaryButton } from "./parts";

/**
 * Teller Connect, loaded from Teller's CDN (https://teller.io/docs/guides/connect).
 *
 * Products are read-only: transactions and balance. Never verify, identity or
 * payments (contract hard rule).
 *
 * The access token passes through this component exactly once, straight into
 * the POST body for /api/finance/enroll. It is never stored in state, logged,
 * or shown, and an error message never includes it.
 */

const TELLER_CDN = "https://cdn.teller.io/connect/connect.js";

type TellerEnrollment = {
  accessToken: string;
  user?: { id: string };
  enrollment: { id: string; institution: { name: string } };
  signatures?: string[];
};

type TellerConnectInstance = { open: () => void; destroy?: () => void };

type TellerConnectGlobal = {
  setup: (options: {
    applicationId: string;
    environment?: string;
    products: string[];
    selectAccount?: "disabled" | "single" | "multiple";
    onInit?: () => void;
    onSuccess: (enrollment: TellerEnrollment) => void;
    onExit?: () => void;
    onFailure?: (failure: { type?: string; code?: string; message?: string }) => void;
  }) => TellerConnectInstance;
};

declare global {
  interface Window {
    TellerConnect?: TellerConnectGlobal;
  }
}

type Step = "idle" | "choose" | "open" | "saving";

export function TellerConnectButton({ appId, environment }: { appId: string; environment: string }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [step, setStep] = useState<Step>("idle");
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instance = useRef<TellerConnectInstance | null>(null);

  async function enroll(result: TellerEnrollment, ownerLabel: OwnerLabel) {
    setStep("saving");
    setError(null);
    const institution = result.enrollment?.institution?.name ?? "the bank";
    try {
      const res = await fetch("/api/finance/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: result.accessToken,
          enrollment: { id: result.enrollment.id, institution: { name: result.enrollment.institution.name } },
          ownerLabel,
        }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setError(readRouteError(body, res.status, `${institution} was connected at Teller, but saving it here failed.`));
        setStep("idle");
        return;
      }
      toast.success(`${institution} connected for ${ownerLabel}. Pulling transactions now.`);
      setStep("idle");
      startTransition(() => router.refresh());
    } catch {
      setError(`Couldn't reach the server to save ${institution}. Check the connection and connect again.`);
      setStep("idle");
    }
  }

  function openFor(ownerLabel: OwnerLabel) {
    setError(null);
    const tc = window.TellerConnect;
    if (!tc) {
      setError(
        loadFailed
          ? "Couldn't load Teller Connect from cdn.teller.io. Check the connection, or a content blocker, and reload."
          : "Teller Connect is still loading. Try again in a moment."
      );
      setStep("idle");
      return;
    }
    instance.current?.destroy?.();
    instance.current = tc.setup({
      applicationId: appId,
      environment,
      products: [...READ_ONLY_PRODUCTS],
      selectAccount: "disabled",
      onSuccess: (result) => void enroll(result, ownerLabel),
      onExit: () => setStep((s) => (s === "open" ? "idle" : s)),
      onFailure: (f) => {
        setError(`Teller Connect reported a problem${f.message ? `: ${f.message}` : "."}`);
        setStep("idle");
      },
    });
    setStep("open");
    instance.current.open();
  }

  return (
    <div className="space-y-2">
      <Script
        src={TELLER_CDN}
        strategy="afterInteractive"
        onReady={() => setReady(true)}
        onError={() => setLoadFailed(true)}
      />
      {step === "choose" ? (
        <div className="rounded-xl bg-stone-100 px-3 py-3">
          <p className="text-sm text-stone-800">Whose accounts are these?</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {OWNER_LABELS.map((o) => (
              <button key={o} type="button" onClick={() => openFor(o)} className={primaryButton} data-testid={`teller-owner-${o}`}>
                {o}
              </button>
            ))}
            <button type="button" onClick={() => setStep("idle")} className={secondaryButton}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setStep("choose")}
          disabled={step === "saving" || step === "open"}
          className={primaryButton}
          data-testid="teller-connect"
        >
          {step === "saving" ? "Saving the connection…" : step === "open" ? "Connecting…" : "Connect an account"}
        </button>
      )}
      {!ready && loadFailed && (
        <p className="text-[11px] text-red-600">Teller Connect didn&apos;t load from cdn.teller.io, so connecting won&apos;t work until it does.</p>
      )}
      <FormError message={error} />
    </div>
  );
}

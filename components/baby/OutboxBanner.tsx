"use client";

import { useEffect, useSyncExternalStore } from "react";
import { CloudOff } from "lucide-react";
import { toast } from "sonner";
import { flush, pendingCount, startOutbox, subscribeOutbox } from "@/lib/baby/outbox";

/**
 * "2 saves waiting for signal": shown while baby logs made without signal are
 * still on the phone. Also starts the outbox on every app open, which is what
 * puts waiting saves back on screen and sends them when the signal returns.
 */
export function OutboxBanner() {
  const count = useSyncExternalStore(subscribeOutbox, pendingCount, () => 0);

  useEffect(() => {
    startOutbox();
    const onRefused = (e: Event) => toast.error((e as CustomEvent<{ message: string }>).detail.message);
    window.addEventListener("baby-outbox-refused", onRefused);
    return () => window.removeEventListener("baby-outbox-refused", onRefused);
  }, []);

  if (!count) return null;
  return (
    <button
      type="button"
      onClick={() => void flush()}
      className="mb-3 flex w-full items-center gap-2 rounded-xl border border-amber-600/40 bg-amber-600/10 px-3 py-2 text-left text-xs text-amber-700"
      data-testid="outbox-banner"
    >
      <CloudOff className="h-4 w-4 shrink-0" aria-hidden />
      <span>
        {count === 1 ? "1 save is" : `${count} saves are`} waiting for signal. They&apos;re on this phone and send by themselves; tap to try now.
      </span>
    </button>
  );
}

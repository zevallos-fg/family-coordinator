"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/skill-action-result";

/**
 * Submit a form to a server action that answers with an ActionResult.
 *
 * The failure stays on screen inside the form, in the action's own words, and
 * the sheet stays open with what was typed; only a success closes it. The page
 * is refreshed after a success so totals that depend on the write (debt total,
 * payoff order, coverage) are recomputed by the views.
 */
export function useActionSubmit<T>(
  action: (formData: FormData) => Promise<ActionResult<T>>,
  onSuccess: (data: T) => void
) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const formData = new FormData(e.currentTarget);
    try {
      const result = await action(formData);
      if (!result.ok) {
        setError(result.error.userMessage);
        return;
      }
      onSuccess(result.data);
      startTransition(() => router.refresh());
    } catch {
      setError("Couldn't reach the server, so nothing was saved. Check the connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return { onSubmit, pending, error, setError };
}

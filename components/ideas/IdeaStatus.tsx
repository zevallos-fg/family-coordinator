"use client";

import { useState, useTransition } from "react";
import { setIdeaStatus } from "@/app/(app)/ideas/actions";

const NEXT: Record<string, Array<{ to: string; label: string }>> = {
  saved: [
    { to: "done", label: "Did it" },
    { to: "dropped", label: "Drop" },
  ],
  planned: [{ to: "done", label: "Did it" }],
  done: [{ to: "saved", label: "Undo" }],
  dropped: [{ to: "saved", label: "Restore" }],
};

export function IdeaStatus({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex shrink-0 items-center gap-1">
      {status === "planned" && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] text-sky-600">Planned</span>}
      {(NEXT[status] ?? []).map((n) => (
        <button
          key={n.to}
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await setIdeaStatus(id, n.to);
              setError(r.ok ? null : r.error);
            })
          }
          className="rounded-full border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 disabled:opacity-50"
        >
          {n.label}
        </button>
      ))}
      {error && <span className="text-[11px] text-rose-700">{error}</span>}
    </span>
  );
}

"use client";

import { useState, useTransition } from "react";
import { Mail } from "lucide-react";
import { approveEmail, discardEmail } from "@/app/(app)/emails/actions";

export type EmailDraft = {
  id: string;
  to_addresses: string[];
  cc_addresses: string[];
  subject: string;
  body: string;
  why: string | null;
  send_from: string;
  status: string;
  updated_at: string;
  approved_at: string | null;
  approver: { full_name: string | null } | null;
};

/**
 * Emails Claude drafted. Nothing is sent until a person reads it here and
 * confirms twice: Approve, then "Yes, send". The database records who
 * approved and when (approved_by_user_id, approved_at), and the card shows it.
 * Approved ones go out on Claude's next run and are listed until then, with a
 * way to stop them.
 */
export function EmailApprovals({ drafts, timeZone }: { drafts: EmailDraft[]; timeZone: string }) {
  if (!drafts.length) return null;
  const waiting = drafts.filter((d) => d.status === "draft").length;
  return (
    <section className="space-y-2 rounded-2xl border border-amber-600/50 bg-white p-3" data-testid="email-approvals">
      <span className="flex items-center gap-1.5 font-medium text-amber-600">
        <Mail className="h-4 w-4" aria-hidden /> {waiting ? `Waiting for your OK (${waiting})` : "Approved, sending soon"}
      </span>
      {drafts.map((d) => (
        <Draft key={d.id} d={d} timeZone={timeZone} />
      ))}
    </section>
  );
}

function Draft({ d, timeZone }: { d: EmailDraft; timeZone: string }) {
  const [confirming, setConfirming] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const from = d.send_from === "yenny" ? "Yenny's Gmail" : "Fernando's Gmail";
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : (r.error ?? "That didn't go through."));
      if (r.ok) setConfirming(false);
    });

  return (
    <div className="space-y-1.5 border-t border-stone-200 pt-2 text-xs" data-testid="email-draft">
      {d.why && <p className="text-stone-500">{d.why}</p>}
      <p className="text-stone-800">
        <span className="text-stone-500">To</span> {d.to_addresses.join(", ")}
        {d.cc_addresses.length > 0 && <span className="text-stone-500"> · cc {d.cc_addresses.join(", ")}</span>}
      </p>
      <p className="font-medium text-stone-800">{d.subject}</p>
      <button type="button" onClick={() => setOpen(!open)} className="block w-full text-left">
        <p className={`whitespace-pre-line text-stone-700 ${open ? "" : "line-clamp-3"}`}>{d.body}</p>
        {!open && <span className="text-sky-600">Read it all</span>}
      </button>

      {d.status === "approved" ? (
        <p className="flex items-center justify-between text-stone-500">
          <span data-testid="email-approved-at">
            Approved{d.approver?.full_name ? ` by ${d.approver.full_name.split(" ")[0]}` : ""}
            {d.approved_at ? ` ${approvedWhen(d.approved_at, timeZone)}` : ""}; goes out from {from} on Claude&apos;s next run.
          </span>
          <button type="button" disabled={pending} onClick={() => run(() => discardEmail(d.id))} className="text-rose-700">
            Stop it
          </button>
        </p>
      ) : confirming ? (
        <div className="space-y-1.5 rounded-lg bg-amber-50 p-2">
          <p className="text-stone-800">
            Send this to {d.to_addresses.join(", ")} from {from}?
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => approveEmail(d.id, d.updated_at))}
              className="flex-1 rounded-lg bg-amber-600 py-2 text-white disabled:opacity-50"
              data-testid="email-confirm"
            >
              Yes, send
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="px-3 text-stone-600">
              Not yet
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => (open ? setConfirming(true) : setOpen(true))}
            className="flex-1 rounded-lg border border-amber-600 py-2 text-amber-700"
            data-testid="email-approve"
          >
            {open ? "Approve" : "Read, then approve"}
          </button>
          <button type="button" disabled={pending} onClick={() => run(() => discardEmail(d.id))} className="px-3 text-stone-600">
            Discard
          </button>
        </div>
      )}
      {error && <p className="text-rose-700">{error}</p>}
    </div>
  );
}

/** "today at 5:02 PM" or "Dec 7 at 9:15 AM", in the family's time zone. */
function approvedWhen(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
  if (day(at) === day(new Date())) return `today at ${time}`;
  return `${new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(at)} at ${time}`;
}

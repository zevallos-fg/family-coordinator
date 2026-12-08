"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, X } from "lucide-react";

/**
 * One card, once per device: what changed in the app, and the single thing a
 * person outside the calendar-sync account has to do (share their Google
 * Calendar with it). Dismissed for good on this phone; nothing to set up.
 */
const KEY = "whats-new-2026-12-08";

export function WhatsNew({ shareWith }: { shareWith: string | null }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // Read after mount so the server render and the first client render match.
    let seen = true;
    try {
      seen = window.localStorage.getItem(KEY) === "1";
    } catch {
      seen = false;
    }
    const id = setTimeout(() => setOpen(!seen), 0);
    return () => clearTimeout(id);
  }, []);
  if (!open) return null;
  const close = () => {
    try {
      window.localStorage.setItem(KEY, "1");
    } catch {
      /* private mode: it just shows again next time */
    }
    setOpen(false);
  };

  return (
    <section className="relative rounded-2xl border border-violet-600/40 bg-white p-3" data-testid="whats-new">
      <button type="button" onClick={close} aria-label="Dismiss" className="absolute right-2 top-2 p-1 text-stone-500">
        <X className="h-4 w-4" />
      </button>
      <span className="mb-1.5 flex items-center gap-1.5 font-medium text-violet-600">
        <Sparkles className="h-4 w-4" aria-hidden /> New in the app
      </span>
      <ul className="space-y-1 text-xs text-stone-800">
        <li>
          <Link href="/baby" className="underline decoration-stone-300">Sleep</Link>: &quot;What we&apos;re trying&quot; with notes, and how they were put down.
        </li>
        <li>
          <Link href="/calendar" className="underline decoration-stone-300">Family calendar</Link>: kids&apos; events next to our calendars and work time.
        </li>
        <li>
          Paste a reel, link or question into <Link href="/capture" className="underline decoration-stone-300">Capture</Link>; Claude saves it and the answer shows there.
        </li>
        <li>
          <Link href="/ideas" className="underline decoration-stone-300">Ideas</Link>: trips, activities and things to try, from what we share.
        </li>
      </ul>
      {shareWith && (
        <p className="mt-2 border-t border-stone-200 pt-2 text-xs text-stone-800">
          To see your Google Calendar here: in{" "}
          <a href="https://calendar.google.com/calendar/r/settings" target="_blank" rel="noreferrer" className="text-sky-600">
            Google Calendar settings
          </a>
          , open your calendar → Share with specific people → add <span className="font-medium">{shareWith}</span> → &quot;See all event details&quot;.
        </p>
      )}
      <button type="button" onClick={close} className="mt-2 text-xs font-medium text-violet-600">
        Got it
      </button>
    </section>
  );
}

"use client";

import { useEffect, useState } from "react";

/** The build this copy of the app came from, fixed when it was built (next.config.ts). */
const BUILT = process.env.NEXT_PUBLIC_BUILD_SHA ?? "dev";
const EVERY_MS = 10 * 60_000;

async function serverBuild(): Promise<string | null> {
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { build?: string };
    return body.build ?? null;
  } catch {
    return null; // offline: keep using this copy
  }
}

/**
 * A phone app left open in the background never reloads by itself, so it can
 * run an old version for days after a release. This checks the server's build
 * when the app comes back to the screen and every 10 minutes while it's open.
 * Coming back to the screen with a newer build waiting: reload straight away,
 * before anything is tapped. Already on screen: offer a one-tap update instead
 * of reloading under someone's thumb.
 */
export function UpdateChecker() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (BUILT === "dev") return;
    let busy = false;
    const check = async (onReturn: boolean) => {
      if (busy) return;
      busy = true;
      const build = await serverBuild();
      busy = false;
      if (!build || build === "dev" || build === BUILT) return;
      if (onReturn) window.location.reload();
      else setStale(true);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void check(true);
    };
    void check(true);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void check(false);
    }, EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);

  if (!stale) return null;
  return (
    <button
      type="button"
      onClick={() => window.location.reload()}
      data-testid="update-available"
      className="fixed inset-x-4 bottom-24 z-50 mx-auto max-w-sm rounded-full bg-amber-700 px-4 py-2.5 text-sm font-medium text-white shadow-lg sm:bottom-6"
    >
      A newer version of the app is ready · Tap to update
    </button>
  );
}

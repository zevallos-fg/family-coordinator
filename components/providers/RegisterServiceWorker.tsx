"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js on every visit. It used to be registered only when
 * someone turned on notifications, so the offline copy of the app (see the
 * comments in sw.js) never existed on most phones.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    // updateViaCache "none": always check the server for a new sw.js, so a fix
    // to the worker reaches phones on their next visit.
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {
      // No worker means no offline copy; the app itself works the same online.
    });
  }, []);
  return null;
}

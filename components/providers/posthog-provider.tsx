"use client";

import { useEffect } from "react";
import { loadPostHog } from "@/lib/posthog-lazy";

/** Starts analytics once the page has nothing better to do. */
export function PostHogProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const start = () => void loadPostHog();
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(start, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(start, 2000);
    return () => clearTimeout(id);
  }, []);

  return <>{children}</>;
}

"use client";

import type { PostHog } from "posthog-js";

/**
 * PostHog is ~180 KB of script (it carries session recording). It used to be
 * in every page's first download; now it loads after the page is idle, and
 * events captured before then wait for it.
 */
const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
let ready: Promise<PostHog | null> | null = null;

export function loadPostHog(): Promise<PostHog | null> {
  if (ready) return ready;
  // No key, no init: CI and local runs must not write into real analytics.
  if (typeof window === "undefined" || !KEY) return (ready = Promise.resolve(null));
  ready = import("posthog-js").then(({ default: posthog }) => {
    posthog.init(KEY, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      capture_pageview: "history_change",
      person_profiles: "identified_only",
    });
    return posthog;
  });
  return ready;
}

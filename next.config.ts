import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // The build a copy of the app came from, so an open phone app can notice a
  // newer release and reload (components/providers/UpdateChecker.tsx).
  env: { NEXT_PUBLIC_BUILD_SHA: process.env.VERCEL_GIT_COMMIT_SHA ?? "dev" },
  experimental: {
    // Photos are shrunk on the phone to ~1.5 MB (lib/image/shrink.ts); this is
    // the backstop. Vercel itself refuses request bodies over 4.5 MB.
    serverActions: { bodySizeLimit: "4mb" },
    // Screens opened in the last 30 s reopen from memory instead of asking the
    // server again (Next 15+ defaults this to 0). Saves still refresh what they
    // change: a Server Action's revalidatePath and router.refresh() clear it.
    staleTimes: { dynamic: 30 },
  },
  async headers() {
    // The service worker must never be served from a cache, or a fix to it
    // would take days to reach phones.
    return [{ source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] }];
  },
};

export default withSentryConfig(nextConfig, {
  org: "zevallos-fg",
  project: "family-coordinator",
  silent: !process.env.CI,
  widenClientFileUpload: true,
  disableLogger: true,
  automaticVercelMonitors: true,
});
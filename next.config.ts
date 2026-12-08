import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  experimental: {
    // Photos are shrunk on the phone to ~1.5 MB (lib/image/shrink.ts); this is
    // the backstop. Vercel itself refuses request bodies over 4.5 MB.
    serverActions: { bodySizeLimit: "4mb" },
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
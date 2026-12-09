import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    // Stable identity across manifest edits. Without it, Chrome can treat a
    // changed start_url as a different app and mint a second WebAPK.
    id: "/?source=pwa",
    name: "Family Coordinator",
    short_name: "Family",
    description: "What needs attention, and what you'd otherwise forget.",
    start_url: "/home",
    scope: "/",
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    orientation: "portrait",
    background_color: "#141b2d",
    theme_color: "#141b2d",
    icons: [
      // "any" keeps its own rounded tile — this is what iOS and desktop use.
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // "maskable" must be full-bleed: Android applies its own adaptive mask, so a
      // rounded source leaves transparent notches at the corners of the launcher icon.
      { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Android: "Share → Family" from Instagram, Chrome, etc. lands in the notes
    // inbox (app/share/route.ts). iOS doesn't support share targets for web apps.
    share_target: {
      action: "/share",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
    // Android surfaces these on long-press of the launcher icon. iOS ignores them.
    shortcuts: [
      {
        name: "Capture something",
        short_name: "Capture",
        url: "/capture",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Shopping list",
        short_name: "To buy",
        url: "/grocery",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
      // The baby lane is routes rather than a sheet, which is what makes these
      // possible: a long-press lands directly on the timer, mid-feed, without
      // passing through /now and a tap to open an overlay.
      {
        name: "Log a feed",
        short_name: "Feed",
        url: "/baby/feed",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
      {
        name: "Log a diaper",
        short_name: "Diaper",
        url: "/baby/diaper",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
    ],
  };
}

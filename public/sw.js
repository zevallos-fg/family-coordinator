// Family Co AI service worker: phone notifications, and opening fast on a weak
// or missing signal.
//
// What it caches, and why each is safe:
// - /_next/static/*: the app's code. Every file name carries a content hash,
//   so a cached copy can never be the wrong version of itself. Cache first.
// - Pages (navigations), network first: the live page always wins when the
//   network answers within a few seconds. Only when it doesn't (no signal, or
//   a signal so weak it stalls) is the last copy of that page shown, and for
//   the baby screens that copy is only a shell: their data comes from the
//   phone's own copy of the baby log (lib/baby/laneStore.ts), which re-reads
//   the database as soon as it can. A stale page is never served over a
//   working network.
// - Nothing else: no API calls, no Supabase, no Server Actions, no RSC fetches.
//
// Signing out (or landing on /login for any reason) empties the page cache, so
// a signed-out phone keeps no copy of family pages.

// v3 (2026-12-10): drops page copies from before Home's Money card linked to
// Money; a slow Home load had been falling back to that older copy.
// v4 (2026-12-10): drops page copies from before Money became six pages.
const VERSION = "v4";
const STATIC_CACHE = `static-${VERSION}`;
const PAGE_CACHE = `pages-${VERSION}`;
const PAGE_TIMEOUT_MS = 3500;
// The screens worth keeping for a no-signal open. Other pages still work online
// exactly as before; they just aren't kept.
const KEEP_PAGES = [/^\/home$/, /^\/baby(\/.*)?$/, /^\/calendar$/, /^\/capture$/, /^\/now$/];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n !== STATIC_CACHE && n !== PAGE_CACHE).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  )
);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(req));
    return;
  }

  // Full page loads only. Client-side navigations fetch RSC payloads whose shape
  // depends on the router's state, so those are never cached.
  if (req.mode === "navigate") {
    if (url.pathname === "/login" || url.pathname.startsWith("/api/auth")) {
      event.waitUntil(caches.delete(PAGE_CACHE));
      return;
    }
    if (KEEP_PAGES.some((re) => re.test(url.pathname))) {
      event.respondWith(networkFirst(req, event));
    }
  }
});

async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req, event) {
  const cache = await caches.open(PAGE_CACHE);
  // Kept by path: /baby and /baby?x=1 are the same screen.
  const key = new URL(req.url).pathname;
  const network = fetch(req).then(async (res) => {
    // Only a real page for a signed-in person is kept; a redirect to /login is not.
    const landed = new URL(res.url || req.url);
    if (res.ok && !res.redirected && landed.pathname !== "/login") {
      await cache.put(key, res.clone());
    } else if (landed.pathname === "/login") {
      await caches.delete(PAGE_CACHE);
    }
    return res;
  });
  event.waitUntil(network.catch(() => undefined));

  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), PAGE_TIMEOUT_MS));
  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
  } catch {
    // No network at all: fall through to the kept copy.
  }
  const kept = await cache.match(key);
  if (kept) return kept;
  // Nothing kept for this page: keep waiting on the network, or say so plainly.
  try {
    return await network;
  } catch {
    return new Response(
      "<!doctype html><meta name=viewport content='width=device-width'><body style='font-family:system-ui;background:#141b2d;color:#e7e5e4;padding:24px'>" +
        "<h1 style='font-size:18px'>No signal</h1><p>This screen hasn't been opened on this phone yet, so there's no copy to show. Baby screens you've opened before work without signal.</p>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Family", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Family";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-maskable-192.png",
      tag: data.tag || undefined,
      data: { url: data.url || "/now" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/now";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

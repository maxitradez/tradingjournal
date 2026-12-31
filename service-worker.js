const CACHE_NAME = "pipbook-shell-v13";
const APP_SHELL = [
  "/",
  "/index.html",
  "/privacy.html",
  "/terms.html",
  "/delete-account.html",
  "/manifest.webmanifest",
  "/pwa-icon-192.png",
  "/pwa-icon-512.png",
  "/pwa-icon-512-maskable.png",
  "/style.css",
  "/premium.css",
  "/phone.css",
  "/mobile-refresh.css",
  "/design-system.css",
  "/identity-refresh.css",
  "/homepage-professional.css",
  "/redesign.css",
  "/feedback.css",
  "/announcements.css",
  "/app-redesign.css",
  "/dashboard-v2.css",
  "/layout-reference.css",
  "/dashboard-reference.css",
  "/ship-polish.css",
  "/institutional-dashboard.css",
  "/pro.css",
  "/billing.css",
  "/premium-theme.css",
  "/supabase-config.js",
  "/supabase-adapter.js",
  "/app.js",
  "/profile.js",
  "/feedback.js",
  "/announcements.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("pipbook-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/", copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/");
          return cached || new Response(
            "<!doctype html><title>PIPBOOK offline</title><meta name='viewport' content='width=device-width,initial-scale=1'><main style='font:16px system-ui;padding:2rem;background:#0e1116;color:#fff;min-height:100vh'><h1>PIPBOOK</h1><p>You are offline. Reconnect to access your journal and sync your records.</p></main>",
            { headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        })
    );
    return;
  }

  if (APP_SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const fresh = fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
        // Prefer network for JS so boot fixes deploy quickly
        if (url.pathname.endsWith('.js')) return fresh.catch(() => cached);
        return cached || fresh;
      })
    );
  }
});

"use strict";
const SHELL_CACHE = "noor-shell-v10";
const DATA_CACHE = "noor-data-v1";
const SHELL_FILES = ["/", "/app.js?v=37", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith("noor-") && ![SHELL_CACHE, DATA_CACHE].includes(key))
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isResearchData =
    url.pathname.startsWith("/api/quran/") ||
    url.pathname.startsWith("/api/tafsir/") ||
    url.pathname.startsWith("/api/research/") ||
    url.pathname === "/api/banks/asbab";
  if (isResearchData) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) {
          await cache.put(request, response.clone());
          return response;
        }
        const saved = await cache.match(request);
        return saved || response;
      } catch (_) {
        const saved = await cache.match(request);
        if (saved) return saved;
        return new Response(JSON.stringify({
          error: "این داده هنوز در دستگاه ذخیره نشده است و اتصال اینترنت در دسترس نیست."
        }), { status: 503, headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/")));
  }
});

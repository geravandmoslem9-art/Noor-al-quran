"use strict";
const SHELL_CACHE = "noor-shell-v92";
const DATA_CACHE = "noor-data-v8";
const SHELL_FILES = ["/", "/app.js?v=79", "/manifest.webmanifest", "/icon.svg", "/encyclopedia.html", "/hadith-library.html", "/hadith-library.js", "/heritage-library.html", "/knowledge-hub.html", "/beliefs-qa.html", "/research-library.html", "/alphabetical-index.html", "/islamic-calendar.html", "/prayer-times.html", "/messenger.html", "/account.html", "/knowledge-graph.html", "/islamic-encyclopedia.html", "/historical-routes.html", "/dua-ziyarat.html", "/dua-ziyarat.js?v=8", "/translation-widget.js", "/hadith-record.html", "/hadith-record.js"];


const OFFLINE_ASSETS = [
  { url: "/api/quran/full?edition=quran-uthmani", label: "متن کامل عربی قرآن" },
  { url: "/api/quran/full?edition=fa.fooladvand", label: "ترجمه فارسی فولادوند" },
  { url: "/api/quran/full?edition=fa.makarem", label: "ترجمه فارسی مکارم شیرازی" },
  { url: "/api/quran/full?edition=quran-simple", label: "متن ساده قرآن برای جست‌وجو" },
  { url: "/api/research/coverage", label: "دفتر پوشش پژوهش" },
  { url: "/api/banks/asbab", label: "بانک شأن نزول" },
  { url: "/api/duas/catalog?limit=1500", label: "فهرست کامل مفاتیح‌الجنان" },
  { url: "/data/asbab.json", label: "نسخه محلی شأن نزول" },
  { url: "/data/hadith.json", label: "بانک روایات" },
  { url: "/data/hadith-sources.json", label: "فهرست منابع روایی" },
  { url: "/data/rijal-sources.json", label: "کتابخانه منابع رجال" },
  { url: "/data/islamic-calendar.json", label: "تقویم اسلامی و مناسبت‌ها" },
  { url: "/data/iran-official-calendar.json", label: "تعطیلات و مناسبت‌های رسمی ایران" },
  { url: "/data/iran-cities.json", label: "فهرست آفلاین ۱۴۸۱ شهر ایران" },
  { url: "/data/knowledge-graph.json", label: "شبکه دانش نورالقرآن" },
  { url: "/data/encyclopedia-atlas.json", label: "اطلس دانشنامه جامع اسلامی" },
  { url: "/data/historical-routes.json", label: "نقشه مسیر رویدادهای تاریخی" },
  { url: "/data/comparative-bibliography.json", label: "کتاب‌شناسی مستقل منابع اهل‌سنت" },
  { url: "/data/islamic-knowledge.json", label: "دانشنامه معارف اسلامی" },
  { url: "/data/islamic-knowledge.json", label: "دانشنامه معارف اسلامی" },
  { url: "/api/hadith-library/book/al-kafi", label: "کتاب الکافی" },
  { url: "/api/hadith-library/book/man-la-yahduruhu-al-faqih", label: "من لا یحضره الفقیه" },
  { url: "/api/hadith-library/book/tahdhib-al-ahkam", label: "تهذیب الأحکام" },
  { url: "/api/hadith-library/book/al-istibsar", label: "الاستبصار" },
  { url: "/data/verse-research-index.json", label: "نمایه پژوهش آیه‌به‌آیه" }
];
for (let surah = 1; surah <= 114; surah++) {
  OFFLINE_ASSETS.push({ url: "/api/research/surah?number=" + surah + "&kind=hadith", label: "روایات سوره " + surah });
  OFFLINE_ASSETS.push({ url: "/api/research/surah?number=" + surah + "&kind=overview", label: "پرونده پژوهشی سوره " + surah });
}


self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let payload = {};
    try { payload = event.data ? event.data.json() : {}; } catch (_) {}
    const title = String(payload.title || "نورالقرآن").slice(0, 80);
    const body = String(payload.body || "اعلان جدیدی دارید.").slice(0, 160);
    const tag = String(payload.tag || "noor-notification").slice(0, 120);
    const target = typeof payload.url === "string" && payload.url.startsWith("/") && !payload.url.startsWith("//")
      ? payload.url : "/messenger.html";
    await self.registration.showNotification(title, {
      body, tag, renotify: false, icon: "/icon.svg", badge: "/icon.svg",
      data: { url: target }, timestamp: Date.now()
    });
  })());
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const raw = event.notification.data?.url;
    const target = typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//")
      ? new URL(raw, self.location.origin).href : new URL("/messenger.html", self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        if ("navigate" in client) await client.navigate(target);
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});

self.addEventListener("message", event => {
  const message = event.data || {};
  if (message.type === "CHECK_OFFLINE") {
    event.waitUntil((async () => {
      const cache = await caches.open(DATA_CACHE);
      let saved = 0;
      for (const item of OFFLINE_ASSETS) if (await cache.match(item.url)) saved++;
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      clients.forEach(client => client.postMessage({
        type: "OFFLINE_STATUS", saved, total: OFFLINE_ASSETS.length
      }));
    })());
  }
  if (message.type === "PREPARE_OFFLINE") {
    event.waitUntil((async () => {
      const cache = await caches.open(DATA_CACHE);
      const failed = [];
      let completed = 0;
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const report = payload => clients.forEach(client => client.postMessage(payload));
      for (const item of OFFLINE_ASSETS) {
        try {
          const response = await fetch(item.url, { cache: "no-store" });
          if (!response.ok) throw new Error("HTTP " + response.status);
          await cache.put(item.url, response.clone());
        } catch (error) {
          failed.push(item.label + " (" + error.message + ")");
        }
        completed++;
        report({
          type: "OFFLINE_PROGRESS",
          completed,
          total: OFFLINE_ASSETS.length,
          label: item.label
        });
      }
      report({ type: "OFFLINE_DONE", completed: completed - failed.length, total: OFFLINE_ASSETS.length, failed });
    })());
  }
});

self.addEventListener("install", event => {
  event.waitUntil(
    Promise.all([
      caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL_FILES)),
      caches.open(DATA_CACHE).then(cache => cache.addAll(["/data/islamic-calendar.json", "/data/iran-cities.json", "/data/iran-official-calendar.json"]))
    ])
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
    url.pathname.startsWith("/api/duas/") ||
    url.pathname.startsWith("/data/") ||
    url.pathname === "/api/banks/asbab" ||
    url.pathname.startsWith("/api/hadith-library/");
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
        if (url.pathname === "/api/duas/article" || url.pathname === "/api/duas/catalog") {
          const corpusRequest = new Request(new URL("/api/duas/offline-corpus", self.location.origin).toString());
          const corpusResponse = await cache.match(corpusRequest);
          if (corpusResponse) {
            try {
              const corpus = await corpusResponse.json();
              const normalize = value => String(value || "").normalize("NFC").toLocaleLowerCase("fa")
                .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
                .replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g, "")
                .replace(/[ۀة]/g, "ه").replace(/[\u200c\u200f\u200e]/g, " ")
                .replace(/\s+/g, " ").trim();
              let payload;
              if (url.pathname === "/api/duas/article") {
                const href = url.searchParams.get("href") || "";
                const article = (corpus.articles || []).find(item => item.href === href);
                if (article) payload = {
                  ...article, source: corpus.source, translator: corpus.translator,
                  notice: "این متن از نسخه آفلاین ذخیره‌شده مفاتیح‌الجنان نمایش داده می‌شود."
                };
              } else {
                const query = normalize(url.searchParams.get("q") || "");
                let articles = corpus.articles || [];
                if (query) articles = articles.filter(item => {
                  const heading = normalize([item.title, item.section, item.chapter].join(" "));
                  return heading.includes(query) || (item.items || []).some(part => normalize(part.content).includes(query));
                });
                const limit = Math.max(1, Math.min(1500, Number.parseInt(url.searchParams.get("limit"), 10) || 100));
                payload = {
                  source: corpus.source, translator: corpus.translator,
                  total: articles.length,
                  articles: articles.slice(0, limit).map(item => ({
                    chapter: item.chapter, section: item.section, href: item.href,
                    title: item.title,
                    searchSnippet: query ? ((item.items || []).find(part => normalize(part.content).includes(query)) || {}).content || "" : ""
                  }))
                };
              }
              if (payload) return new Response(JSON.stringify(payload), {
                status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "X-Noor-Offline": "1" }
              });
            } catch (offlineError) { /* fall through to the normal offline error */ }
          }
        }
        return new Response(JSON.stringify({
          error: "این داده هنوز در دستگاه ذخیره نشده است و اتصال اینترنت در دسترس نیست."
        }), { status: 503, headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      const savedPage = await caches.match(request, { ignoreSearch: true });
      return savedPage || caches.match("/");
    }));
  }
});

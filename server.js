
const express = require("express");
const path = require("path");
const fs = require("fs/promises");
const fsSync = require("fs");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const tar = require("tar");
const crypto = require("crypto");
const { BOOKS, runPrimaryHadithImport, getPrimaryHadithStatus, getPrimaryHadithForVerse } = require("./lib/primary-hadith-importer");
const DATA_ROOT = process.env.DATA_DIR || "/data";
const QURAN_CACHE_ROOT = path.join(DATA_ROOT, "cache", "quran");
const quranResponseCache = new Map();
const QURAN_API_BASE = "https://api.alquran.cloud/v1";
const QURAN_CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
const QURAN_EDITIONS = new Set(["quran-simple", "quran-uthmani", "fa.makarem", "fa.fooladvand", "fa.ghomshei"]);
const BANK_ROOT = path.join(DATA_ROOT, "banks");
const USER_ROOT = path.join(DATA_ROOT, "users");
const STORAGE_BUCKETS = new Set(["history", "answers", "bookmarks", "notes"]);
const writeQueues = new Map();

const TAFSIR_SOURCES = {
  mizan: {
    title: "تفسیر المیزان",
    author: "علامه سید محمدحسین طباطبایی؛ ترجمه فارسی سید محمدباقر موسوی همدانی",
    archive: "tafsir_almizan_fa.db.tar.xz",
    url: "https://raw.githubusercontent.com/app-furqan/quran-app-data/main/data/tafsir_almizan_fa.db.tar.xz"
  },
  nemuneh: {
    title: "تفسیر نمونه",
    author: "آیت‌الله ناصر مکارم شیرازی و همکاران",
    archive: "tafsir_nemouneh_fa_en_ur.tar.xz",
    url: "https://raw.githubusercontent.com/app-furqan/quran-app-data/main/data/tafsir_nemouneh_fa_en_ur.tar.xz"
  },
  noor: {
    title: "تفسیر نور",
    author: "حجت‌الاسلام محسن قرائتی",
    archive: "tafsir-noor.tar.xz",
    url: "https://raw.githubusercontent.com/app-furqan/quran-app-data/main/data/tafsir-noor.tar.xz"
  }
};
const tafsirBankState = {};
function findDatabaseFiles(root) {
  const found = [];
  for (const entry of require("fs").readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...findDatabaseFiles(full));
    else if (/\.(db|sqlite|sqlite3)$/i.test(entry.name)) found.push(full);
  }
  return found;
}
function inspectSqlite(file) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    return tables.map(row => ({
      name: row.name,
      columns: db.prepare("PRAGMA table_info(" + JSON.stringify(row.name) + ")").all().map(col => col.name)
    }));
  } finally { db.close(); }
}
async function extractTarXz(archivePath, folder) {
  // Pure JavaScript/WebAssembly XZ decoder: does not require the system xz binary.
  const xzModule = await import("xz-decompress");
  // Handle both native ESM named exports and CommonJS/UMD default interop.
  const XzReadableStream =
    xzModule.XzReadableStream ||
    xzModule.default?.XzReadableStream ||
    xzModule.default;
  if (typeof XzReadableStream !== "function") {
    throw new Error(
      "کتابخانه xz-decompress بارگذاری شد اما سازنده XzReadableStream پیدا نشد؛ خروجی ماژول: " +
      Object.keys(xzModule).join(", ")
    );
  }
  const input = Readable.toWeb(fsSync.createReadStream(archivePath));
  const decodedStream = new XzReadableStream(input);
  const decoded = Readable.fromWeb(decodedStream);
  const tarPath = archivePath.replace(/\.xz$/i, ".tar");
  try {
    await pipeline(decoded, fsSync.createWriteStream(tarPath));
    await tar.x({ file: tarPath, cwd: folder, strict: true });
  } finally {
    await fs.unlink(tarPath).catch(() => {});
  }
}
async function initializeTafsirBanks() {
  const root = path.join(BANK_ROOT, "tafsir");
  await fs.mkdir(root, { recursive: true });
  for (const [key, source] of Object.entries(TAFSIR_SOURCES)) {
    try {
      const folder = path.join(root, key);
      await fs.mkdir(folder, { recursive: true });
      let files = findDatabaseFiles(folder);
      if (!files.length) {
        const archivePath = path.join(folder, source.archive);
        const response = await fetch(source.url, { signal: AbortSignal.timeout(90000) });
        if (!response.ok) throw new Error("دانلود منبع ناموفق بود؛ HTTP " + response.status);
        await fs.writeFile(archivePath, Buffer.from(await response.arrayBuffer()));
        await extractTarXz(archivePath, folder);
        files = findDatabaseFiles(folder);
      }
      if (!files.length) throw new Error("فایل پایگاه داده پس از استخراج پیدا نشد.");
      const schemas = files.map(file => ({ file: path.basename(file), tables: inspectSqlite(file) }));
      tafsirBankState[key] = { status: "ready", files: files.map(file => path.relative(folder, file)), schemas };
      console.log("Tafsir bank ready: " + key + " " + JSON.stringify(schemas));
    } catch (error) {
      tafsirBankState[key] = { status: "unavailable", error: error.message };
      console.error("Tafsir bank initialization failed: " + key + " " + error.message);
    }
  }
}

async function initializePersistentStorage() {
  await fs.mkdir(BANK_ROOT, { recursive: true });
  await fs.mkdir(USER_ROOT, { recursive: true });
  const source = path.join(__dirname, "public", "data", "asbab.json");
  const target = path.join(BANK_ROOT, "asbab.json");
  try {
    const sourceBank = JSON.parse(await fs.readFile(source, "utf8"));
    let targetBank = null;
    try {
      targetBank = JSON.parse(await fs.readFile(target, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") {
        console.error("Persistent asbab bank is invalid; preserving a backup before repair:", error.message);
        const backup = target + ".invalid-" + Date.now();
        await fs.rename(target, backup).catch(() => {});
      }
    }

    const sourceVersion = Number(sourceBank.version) || 0;
    const targetVersion = Number(targetBank?.version) || 0;
    if (!targetBank || sourceVersion > targetVersion) {
      const temp = target + ".tmp";
      await fs.writeFile(temp, JSON.stringify(sourceBank, null, 2), "utf8");
      await fs.rename(temp, target);
      console.log("Asbab bank synchronized from app data: version " + sourceVersion +
        " (previous persistent version " + targetVersion + ")");
    } else {
      console.log("Persistent asbab bank retained: version " + targetVersion +
        " (app data version " + sourceVersion + ")");
    }
  } catch (error) {
    console.error("Could not initialize/synchronize asbab bank:", error.message);
  }
}
function validClientId(value) { return typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value); }
function storageFile(clientId, bucket) { return path.join(USER_ROOT, clientId + "-" + bucket + ".json"); }
async function readBucket(clientId, bucket) {
  try { const parsed = JSON.parse(await fs.readFile(storageFile(clientId, bucket), "utf8")); return Array.isArray(parsed) ? parsed : []; }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}
async function appendBucket(clientId, bucket, record) {
  const key = clientId + ":" + bucket;
  const previous = writeQueues.get(key) || Promise.resolve();
  const current = previous.then(async () => {
    const items = await readBucket(clientId, bucket);
    items.push({ ...record, savedAt: new Date().toISOString() });
    const file = storageFile(clientId, bucket);
    const temp = file + ".tmp";
    await fs.writeFile(temp, JSON.stringify(items.slice(-1000)), "utf8");
    await fs.rename(temp, file);
    return Math.min(items.length, 1000);
  });
  writeQueues.set(key, current.catch(() => {}));
  return current;
}

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "18mb" }));
app.use(express.static(path.join(__dirname, "public")));
 
// Kashoob madahi catalogue proxy: paginated reciters, tracks, search, playlists and track details.
const KASHOOB_API_BASE = "https://api.majidapi.ir/kashoob";
const kashoobCache = new Map();
const KASHOOB_ACTIONS = new Set(["home","newest","popular","videos","persons","person","search","playlists","playlist","details"]);
app.get("/api/madahan", async (req, res) => {
  const action = String(req.query.action || "home").trim();
  if (!KASHOOB_ACTIONS.has(action)) return res.status(400).json({ error: "درخواست آرشیو معتبر نیست." });
  const params = new URLSearchParams({ action });
  const page = Math.max(1, Math.min(500, Number.parseInt(req.query.page, 10) || 1));
  if (["newest","popular","videos","persons","search","playlists","playlist"].includes(action)) params.set("page", String(page));
  if (["person","playlist","details"].includes(action)) {
    const id = String(req.query.id || "").trim();
    if (!id || id.length > 100 || !/^[a-zA-Z0-9_-]+$/.test(id)) return res.status(400).json({ error: "شناسه مداح، فهرست یا اثر معتبر نیست." });
    params.set("id", id);
  }
  if (action === "search") {
    const query = String(req.query.s || "").trim();
    if (!query || query.length > 160) return res.status(400).json({ error: "عبارت جست‌وجو را وارد کنید." });
    params.set("s", query);
  }
  const key = params.toString();
  const cached = kashoobCache.get(key);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) {
    res.set("Cache-Control", "public, max-age=60");
    return res.json({ ...cached.data, _noorCache: "hit" });
  }
  try {
    const upstream = await fetch(KASHOOB_API_BASE + "?" + key, {
      headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0" },
      signal: AbortSignal.timeout(18000)
    });
    if (!upstream.ok) throw new Error("منبع آرشیو پاسخ HTTP " + upstream.status);
    const raw = await upstream.text();
    if (Buffer.byteLength(raw, "utf8") > 8 * 1024 * 1024) throw new Error("پاسخ آرشیو بیش از اندازه بزرگ است.");
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error("پاسخ منبع آرشیو JSON معتبر نیست."); }
    // Preserve array responses: spreading an array into an object loses the
    // list shape and makes the client render an empty catalogue.
    if (Array.isArray(data)) data = { items: data };
    if (!data || typeof data !== "object") throw new Error("ساختار پاسخ آرشیو معتبر نیست.");
    kashoobCache.set(key, { data, at: Date.now() });
    res.set("Cache-Control", "public, max-age=60");
    return res.json({ ...data, _noorCache: "fresh" });
  } catch (error) {
    console.error("Kashoob archive provider unavailable:", error.message);
    if (cached) return res.status(200).json({ ...cached.data, _noorCache: "stale", _noorWarning: "اتصال تازه برقرار نشد؛ آخرین پاسخ ذخیره‌شده نمایش داده می‌شود." });
    return res.status(502).json({ error: "در حال حاضر ارتباط با آرشیو مداحی برقرار نشد. کمی بعد دوباره تلاش کن.", detail: error.message });
  }
});

// Public Iranian market rates proxy: no visitor API key or third-party browser CORS.
const MARKET_RATES_URL = "https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/popular.json";
let marketRatesCache = null;
let marketRatesFetchedAt = 0;
let marketRatesInFlight = null;
app.get("/api/market-rates", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const now = Date.now();
  if (marketRatesCache && now - marketRatesFetchedAt < 2 * 60 * 1000) {
    return res.json({ ...marketRatesCache, cache: "fresh", fetchedAt: new Date(marketRatesFetchedAt).toISOString() });
  }
  try {
    if (!marketRatesInFlight) {
      marketRatesInFlight = (async () => {
        const upstream = await fetch(MARKET_RATES_URL, {
          headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0 market-rates" },
          signal: AbortSignal.timeout(10000)
        });
        if (!upstream.ok) throw new Error("منبع قیمت HTTP " + upstream.status);
        const payload = await upstream.json();
        const items = payload?.data;
        if (!Array.isArray(items) || !items.length) throw new Error("ساختار داده‌های قیمت معتبر نیست.");
        const normalized = items.filter(item =>
          item && typeof item.name_fa === "string" &&
          Number.isFinite(Number(item.price)) && Number(item.price) > 0 &&
          ["USD_IRR_FREE", "EUR_IRR_FREE", "GBP_IRR_FREE", "GOLD_18K_IRR", "COIN_EMAMI_IRR", "USDT_IRR"].includes(item.symbol)
        ).map(item => ({
          symbol: item.symbol,
          name: item.name_fa,
          category: item.category,
          price: Number(item.price),
          currency: item.currency || "IRT",
          unit: item.unit || "unit",
          change: Number.isFinite(Number(item.change)) ? Number(item.change) : null,
          changePct: Number.isFinite(Number(item.change_pct)) ? Number(item.change_pct) : null,
          updatedAt: item.timestamp_tehran || item.timestamp || null,
          source: item.source || "نامشخص",
          stale: item.stale === true
        }));
        if (!normalized.length) throw new Error("هیچ نماد معتبر قیمتی دریافت نشد.");
        return {
          items: normalized,
          updatedAt: payload.meta?.updated_at || payload.meta?.published_at || null,
          updateFrequencyMinutes: Number(payload.meta?.update_frequency_minutes) || 30,
          sources: Array.isArray(payload.meta?.sources) ? payload.meta.sources : [],
          unit: "تومان",
          sourceName: "داده عمومی بازار ایران (منابع اعلام‌شده: TGJU و Nobitex)",
          stale: payload.meta?.stale === true
        };
      })();
    }
    const data = await marketRatesInFlight;
    marketRatesCache = data;
    marketRatesFetchedAt = Date.now();
    return res.json({ ...data, cache: "fresh", fetchedAt: new Date(marketRatesFetchedAt).toISOString() });
  } catch (error) {
    console.error("Market rates provider unavailable:", error.message);
    if (marketRatesCache) {
      return res.status(200).json({
        ...marketRatesCache, cache: "stale-fallback", stale: true,
        warning: "اتصال به منبع تازه برقرار نشد؛ آخرین داده ذخیره‌شده نمایش داده می‌شود.",
        fetchedAt: new Date(marketRatesFetchedAt).toISOString()
      });
    }
    return res.status(503).json({
      error: "منبع قیمت در حال حاضر پاسخ‌گو نیست. کمی بعد دوباره تلاش کنید.",
      sourceName: "داده عمومی بازار ایران"
    });
  } finally {
    marketRatesInFlight = null;
  }
});


// Explicit page routes keep these newly added tools reachable on deployments
// where a stale/static-file layer has cached the previous public directory.
for (const page of ["television.html", "istikhara-aviny.html"]) {
  app.get("/" + page, (req, res, next) => {
    res.sendFile(path.join(__dirname, "public", page), (error) => {
      if (error) next(error);
    });
  });
}
// International phone-number OTP login for the Noor Al-Quran messenger.
const messengerAuth = require("./lib/messenger-auth").registerMessengerAuth(app, DATA_ROOT);
require("./lib/messenger-chat").registerMessengerChat(app, DATA_ROOT, messengerAuth);
require("./lib/financial-services").registerFinancialServiceRoutes(app, messengerAuth);
require("./lib/ragham-accounting").registerRaghamRoutes(app, messengerAuth);
require("./lib/navigation-reports").registerNavigationReportRoutes(app, messengerAuth);
require("./lib/community-services").registerCommunityRoutes(app, DATA_ROOT, messengerAuth);
require("./lib/marketplace").registerMarketplaceRoutes(app, DATA_ROOT, messengerAuth);

// Mafatih al-Janan corpus: Arabic text with the published Persian translation blocks.
// Source project is Apache-2.0 licensed; the upstream corpus credits Ustad Hossein Ansarian.
const MAFATIH_SOURCE_URL = "https://raw.githubusercontent.com/aminpaydar/Mafatih/master/mafatih-server/chapters.json";
const MAFATIH_CACHE_FILE = path.join(BANK_ROOT, "mafatih-chapters.json");
let mafatihCorpusCache = null;
let mafatihCorpusLoadPromise = null;
async function getMafatihCorpus() {
  if (mafatihCorpusCache) return mafatihCorpusCache;
  if (mafatihCorpusLoadPromise) return mafatihCorpusLoadPromise;
  mafatihCorpusLoadPromise = (async () => {
    const localFiles = [
      path.join(__dirname, "data", "mafatih", "chapter-1-duas.json"),
      path.join(__dirname, "data", "mafatih", "chapter-2-annual-acts.json"),
      path.join(__dirname, "data", "mafatih", "chapter-3-ziyarat.json")
    ];
    try {
      const localChapters = await Promise.all(localFiles.map(async file =>
        JSON.parse(await fs.readFile(file, "utf8"))
      ));
      const bundled = localChapters.flat();
      if (bundled.length === 3 && bundled.every(chapter => Array.isArray(chapter.sections))) {
        mafatihCorpusCache = bundled;
        try {
          await fs.mkdir(BANK_ROOT, { recursive: true });
          const temp = MAFATIH_CACHE_FILE + ".tmp";
          await fs.writeFile(temp, JSON.stringify(bundled), "utf8");
          await fs.rename(temp, MAFATIH_CACHE_FILE);
        } catch (cacheError) {
          console.warn("Bundled Mafatih corpus is cached in memory only:", cacheError.message);
        }
        return bundled;
      }
    } catch (localError) {
      console.warn("Bundled Mafatih files unavailable; trying cached/remote source:", localError.message);
    }
    try {
      const cached = JSON.parse(await fs.readFile(MAFATIH_CACHE_FILE, "utf8"));
      if (Array.isArray(cached) && cached.length) {
        mafatihCorpusCache = cached;
        return cached;
      }
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Mafatih cache could not be read:", error.message);
    }
    const response = await fetch(MAFATIH_SOURCE_URL, {
      headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0" },
      signal: AbortSignal.timeout(45000)
    });
    if (!response.ok) throw new Error("دریافت متن مفاتیح ناموفق بود؛ HTTP " + response.status);
    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > 10 * 1024 * 1024) throw new Error("حجم بانک مفاتیح از حد مجاز بیشتر است.");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("ساختار بانک مفاتیح معتبر نیست.");
    mafatihCorpusCache = parsed;
    try {
      await fs.mkdir(BANK_ROOT, { recursive: true });
      const temp = MAFATIH_CACHE_FILE + ".tmp";
      await fs.writeFile(temp, raw, "utf8");
      await fs.rename(temp, MAFATIH_CACHE_FILE);
    } catch (cacheError) {
      console.warn("Mafatih corpus is cached in memory only:", cacheError.message);
    }
    return parsed;
  })();
  try {
    return await mafatihCorpusLoadPromise;
  } finally {
    mafatihCorpusLoadPromise = null;
  }
}
function flattenMafatihArticles(chapters) {
  const result = [];
  for (const chapter of chapters || []) {
    for (const section of chapter.sections || []) {
      for (const article of section.articles || []) {
        result.push({
          chapter: String(chapter.title || "").trim(),
          section: String(section.title || "").trim(),
          href: String(article.href || ""),
          title: String(article.title || "").replace(/\s+/g, " ").trim(),
          items: Array.isArray(article.items) ? article.items : []
        });
      }
    }
  }
  return result;
}
app.get("/api/duas/catalog", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().toLocaleLowerCase("fa");
    if (q.length > 100) return res.status(400).json({ error: "عبارت جست‌وجو بیش از حد طولانی است." });
    const chapters = await getMafatihCorpus();
    let articles = flattenMafatihArticles(chapters);
    if (q) {
      const normalized = value => String(value || "").normalize("NFC").toLocaleLowerCase("fa")
        .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g, "")
        .replace(/[ۀة]/g, "ه").replace(/[\u200c\u200f\u200e]/g, " ")
        .replace(/\s+/g, " ").trim();
      const needle = normalized(q);
      articles = articles.map(item => {
        const headingText = [item.title, item.section, item.chapter].join(" ");
        if (normalized(headingText).includes(needle)) return { ...item, searchSnippet: "" };
        const match = item.items.find(part => normalized(part.content).includes(needle));
        return match ? { ...item, searchSnippet: String(match.content || "").replace(/\s+/g, " ").trim().slice(0, 220) } : null;
      }).filter(Boolean);
    }
    const limit = Math.max(1, Math.min(1500, Number.parseInt(req.query.limit, 10) || 100));
    res.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    return res.json({
      source: "aminpaydar/Mafatih — Apache-2.0",
      translator: "ترجمه فارسی مندرج در منبع: استاد حسین انصاریان",
      total: articles.length,
      articles: articles.slice(0, limit).map(({ items, ...item }) => item)
    });
  } catch (error) {
    console.error("Mafatih catalog failed:", error.message);
    return res.status(503).json({ error: "بانک متن مفاتیح فعلاً دریافت نشد. با اتصال دوباره تلاش کنید." });
  }
});
app.get("/api/duas/article", async (req, res) => {
  const href = String(req.query.href || "");
  if (!href.startsWith("/mafatih") || href.length > 500) {
    return res.status(400).json({ error: "شناسه متن مفاتیح معتبر نیست." });
  }
  try {
    const chapters = await getMafatihCorpus();
    const article = flattenMafatihArticles(chapters).find(item => item.href === href);
    if (!article) return res.status(404).json({ error: "متن کامل این مدخل در بانک پیدا نشد." });
    res.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    return res.json({
      ...article,
      source: "مفاتیح‌الجنان؛ نسخه دیجیتال پروژه aminpaydar/Mafatih (مجوز Apache-2.0)",
      translator: "ترجمه فارسی مندرج در منبع: استاد حسین انصاریان",
      notice: "متن عربی و ترجمه مطابق بلوک‌های منبع نمایش داده می‌شوند؛ برای بررسی نسخه چاپی و اختلاف نسخه‌ها به مأخذ مراجعه کنید."
    });
  } catch (error) {
    console.error("Mafatih article failed:", error.message);
    return res.status(503).json({ error: "دریافت متن کامل مفاتیح فعلاً ممکن نشد." });
  }
});


// One compact full-text bundle for offline reading of the complete Mafatih corpus.
app.get("/api/duas/offline-corpus", async (req, res) => {
  try {
    const chapters = await getMafatihCorpus();
    const articles = flattenMafatihArticles(chapters).map(({ items, ...meta }) => ({
      ...meta,
      items: (items || []).map(item => ({
        type: String(item.type || ""),
        content: String(item.content || "")
      }))
    }));
    res.set("Cache-Control", "public, max-age=604800, stale-while-revalidate=2592000");
    res.set("X-Content-Type-Options", "nosniff");
    return res.json({
      version: 1,
      source: "aminpaydar/Mafatih — Apache-2.0",
      translator: "ترجمه فارسی مندرج در منبع: استاد حسین انصاریان",
      total: articles.length,
      downloadedAt: new Date().toISOString(),
      articles
    });
  } catch (error) {
    console.error("Mafatih offline corpus failed:", error.message);
    return res.status(503).json({ error: "آماده‌سازی نسخه آفلاین مفاتیح فعلاً ممکن نشد." });
  }
});

app.get("/api/hadith-library/status", (req, res) => {
  res.set("Cache-Control", "no-store");
  const status = getPrimaryHadithStatus();
  const catalog = BOOKS.map(book => {
    const progress = status.books?.[book.id] || {};
    const records = Number(progress.records || 0);
    return {
      id: book.id,
      name: book.name,
      author: book.author,
      expectedRecords: book.expected,
      actualRecords: records,
      remainingRecords: Math.max(0, book.expected - records),
      progressPercent: Math.min(100, Math.round(records / book.expected * 1000) / 10),
      status: progress.status || "pending",
      error: progress.error || null
    };
  });
  res.json({
    ...status,
    catalog,
    completedBooksCount: catalog.filter(book => book.status === "ready").length,
    totalBooksCount: BOOKS.length,
    expectedTotalRecords: BOOKS.reduce((sum, book) => sum + book.expected, 0),
    checkedAt: new Date().toISOString()
  });
});


// Full-text search across the four imported primary hadith books.
// Records remain on persistent storage; only a lightweight in-memory cache is kept per book.
const primaryHadithSearchCache = new Map();
function flattenHadithSearchValue(value) {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(flattenHadithSearchValue).filter(Boolean).join(" ");
  if (typeof value === "object") return Object.values(value).map(flattenHadithSearchValue).filter(Boolean).join(" ");
  return String(value);
}
function normalizeHadithSearchText(value) {
  return flattenHadithSearchValue(value).normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[ةۀ]/g, "ه").replace(/[\u200c\u200f\u200e]/g, " ")
    .replace(/\s+/g, " ").trim().toLocaleLowerCase("fa");
}

const HADITH_TRANSLATIONS_FILE = path.join(BANK_ROOT, "hadith-translations.json");
const hadithTranslationRateLimits = new Map();
let hadithTranslationCache = null;
async function readHadithTranslationBank() {
  if (hadithTranslationCache) return hadithTranslationCache;
  try {
    const data = JSON.parse(await fs.readFile(HADITH_TRANSLATIONS_FILE, "utf8"));
    hadithTranslationCache = data && data.records && typeof data.records === "object"
      ? data : { version: 1, records: {} };
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Hadith translation bank read failed:", error.message);
    hadithTranslationCache = { version: 1, records: {} };
  }
  return hadithTranslationCache;
}
async function saveHadithMachineTranslation(bookId, recordId, entry) {
  const bank = await readHadithTranslationBank();
  bank.records[bookId + ":" + recordId] = entry;
  const temp = HADITH_TRANSLATIONS_FILE + ".tmp";
  await fs.mkdir(BANK_ROOT, { recursive: true });
  await fs.writeFile(temp, JSON.stringify(bank, null, 2), "utf8");
  await fs.rename(temp, HADITH_TRANSLATIONS_FILE);
  hadithTranslationCache = bank;
}

async function getPrimaryBookForSearch(book) {
  const file = path.join(DATA_ROOT, "banks", "hadith-primary", book.id + ".json");
  const stat = await fs.stat(file);
  const cached = primaryHadithSearchCache.get(book.id);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.records;
  const parsed = JSON.parse(await fs.readFile(file, "utf8"));
  const records = Array.isArray(parsed.records) ? parsed.records : [];
  primaryHadithSearchCache.set(book.id, { mtimeMs: stat.mtimeMs, records });
  return records;
}
function primaryHadithMatchesReference(record, reference) {
  const refs = [];
  for (const [relation, paths] of Object.entries(record.relations || {})) {
    for (const item of (Array.isArray(paths) ? paths : [])) {
      const match = String(item).match(/quran[:/](\d{1,3})[:/](\d{1,3})/);
      if (match && Number(match[1]) + ":" + Number(match[2]) === reference) refs.push(relation);
    }
  }
  for (const item of record.relatedQuran || []) {
    const match = String(item.ref || "").match(/(\d{1,3})[:/](\d{1,3})/);
    if (match && Number(match[1]) + ":" + Number(match[2]) === reference) refs.push(item.relationship || "related_quran");
  }
  return refs;
}
app.get("/api/hadith-library/search", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const q = normalizeHadithSearchText(req.query.q || "");
  const rawReference = String(req.query.reference || "").trim()
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const referenceMatch = rawReference.match(/^(\d{1,3})\s*[:：/]\s*(\d{1,3})$/);
  const reference = referenceMatch ? Number(referenceMatch[1]) + ":" + Number(referenceMatch[2]) : null;
  const bookId = String(req.query.book || "all");
  const categoryFilters = String(req.query.category || "").split("|").map(value => normalizeHadithSearchText(value)).filter(Boolean);
  const sourceFilters = String(req.query.source || "").split("|").map(value => String(value).trim()).filter(Boolean);
  const imamFilters = String(req.query.imam || "").split("|").map(value => normalizeHadithSearchText(value)).filter(Boolean);
  const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
  const limit = Math.max(1, Math.min(50, Number.parseInt(req.query.limit, 10) || 20));
  if (bookId !== "all" && !BOOKS.some(book => book.id === bookId)) {
    return res.status(400).json({ error: "شناسه کتاب معتبر نیست." });
  }
  if (!reference && q.length < 2) {
    return res.status(400).json({ error: "برای جست‌وجو حداقل دو نویسه وارد کنید یا نشانی آیه را به شکل 2:255 بنویسید." });
  }
  if (q.length > 100) return res.status(400).json({ error: "عبارت جست‌وجو بیش از حد طولانی است." });
  try {
    let selectedBooks = bookId === "all" ? BOOKS : BOOKS.filter(book => book.id === bookId);
    const knownSourceIds = sourceFilters.filter(id => BOOKS.some(book => book.id === id));
    if (knownSourceIds.length) {
      selectedBooks = selectedBooks.filter(book => knownSourceIds.includes(book.id));
    }
    const matches = [];
    const translationBank = await readHadithTranslationBank();
    for (const book of selectedBooks) {
      const records = await getPrimaryBookForSearch(book);
      for (const record of records) {
        const savedTranslation = translationBank.records[book.id + ":" + record.id];
        const mergedTranslations = {
          ...(record.translations && typeof record.translations === "object" ? record.translations : {}),
          ...(savedTranslation?.text ? { fa_ai: savedTranslation.text } : {})
        };
        const relationTypes = reference ? primaryHadithMatchesReference(record, reference) : [];
        if (reference && !relationTypes.length) continue;
        if (sourceFilters.length && !knownSourceIds.length) {
          const sourceText = normalizeHadithSearchText(record.sourceBook || book.name);
          if (!sourceFilters.some(value => sourceText.includes(normalizeHadithSearchText(value)))) continue;
        }
        if (categoryFilters.length) {
          const categoryText = normalizeHadithSearchText([
            record.category, record.categories, record.type, record.topics, record.tags
          ]);
          if (!categoryFilters.some(value => categoryText.includes(value))) continue;
        }
        if (imamFilters.length) {
          const imamText = normalizeHadithSearchText([record.imam, record.imams, record.attributedTo]);
          if (!imamFilters.some(value => imamText.includes(value))) continue;
        }
        if (q) {
          const haystack = normalizeHadithSearchText([
            record.arabicText, mergedTranslations, record.sourceBook, record.chapterTitle,
            record.chapterPath, record.path, record.localNumber, record.globalIndex,
            record.narratorChain, record.topics, record.tags
          ]);
          if (!haystack.includes(q)) continue;
        }
        const chain = record.narratorChain;
        const narratorChain = typeof chain === "string" ? chain :
          Array.isArray(chain?.parts) ? chain.parts.map(part => part.text || "").filter(Boolean).join("، ") :
          Array.isArray(chain) ? chain.map(part => typeof part === "string" ? part : part.text || "").filter(Boolean).join("، ") : "";
        matches.push({
          id: record.id, sourceId: book.id, sourceBook: record.sourceBook || book.name,
          author: record.author || book.author, volume: record.volume || null,
          chapterTitle: record.chapterTitle || null, chapterPath: record.chapterPath || null,
          localNumber: record.localNumber || null, globalIndex: record.globalIndex || null,
          path: record.path || null, arabicText: record.arabicText || "",
          translations: mergedTranslations, machineTranslation: savedTranslation ? { provider: savedTranslation.provider, model: savedTranslation.model, createdAt: savedTranslation.createdAt, status: savedTranslation.status, notice: savedTranslation.notice } : null, narratorChain: narratorChain || "",
          relatedQuran: record.relatedQuran || [], relationTypes,
          topics: record.topics || [], tags: record.tags || [],
          sourceUrl: record.sourceUrl || "", verificationStatus: "needs_verification",
          attribution: record.attribution || "متن دیجیتال؛ نیازمند مقابله و بررسی سند"
        });
      }
    }
    const total = matches.length;
    const start = (page - 1) * limit;
    return res.json({
      query: q, reference, book: bookId, page, limit, total,
      totalPages: Math.ceil(total / limit),
      records: matches.slice(start, start + limit),
      books: selectedBooks.map(book => ({ id: book.id, name: book.name })),
      note: "جست‌وجو در متن دیجیتال دریافت‌شده انجام می‌شود؛ نتایج، تصحیح سند یا مقابله با چاپ را اثبات نمی‌کنند."
    });
  } catch (error) {
    console.error("Primary hadith search failed:", error);
    return res.status(503).json({ error: "کتابخانه حدیثی هنوز روی دیسک پایدار قابل خواندن نیست؛ وضعیت دریافت کتاب‌ها را بررسی کنید." });
  }
});

app.get("/api/hadith-library/record", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const bookId = String(req.query.book || "");
  const recordId = String(req.query.id || "");
  const book = BOOKS.find(item => item.id === bookId);
  if (!book || !recordId || recordId.length > 180) {
    return res.status(400).json({ error: "شناسه کتاب یا روایت معتبر نیست." });
  }
  try {
    const records = await getPrimaryBookForSearch(book);
    const record = records.find(item => String(item.id) === recordId);
    if (!record) return res.status(404).json({ error: "این روایت در بانک فعلی پیدا نشد." });
    const translationBank = await readHadithTranslationBank();
    const savedTranslation = translationBank.records[bookId + ":" + recordId] || null;
    const translations = {
      ...(record.translations && typeof record.translations === "object" ? record.translations : {}),
      ...(savedTranslation?.text ? { fa_ai: savedTranslation.text } : {})
    };
    const chain = record.narratorChain;
    const narratorChain = typeof chain === "string" ? chain :
      Array.isArray(chain?.parts) ? chain.parts.map(part => part.text || "").filter(Boolean).join("، ") :
      Array.isArray(chain) ? chain.map(part => typeof part === "string" ? part : part.text || "").filter(Boolean).join("، ") : "";
    return res.json({
      record: {
        id: record.id, sourceId: book.id, sourceBook: record.sourceBook || book.name,
        author: record.author || book.author, volume: record.volume || null,
        chapterTitle: record.chapterTitle || null, chapterPath: record.chapterPath || null,
        localNumber: record.localNumber || null, globalIndex: record.globalIndex || null,
        path: record.path || null, arabicText: record.arabicText || "",
        translations, narratorChain,
        relatedQuran: record.relatedQuran || [], topics: record.topics || [],
        tags: record.tags || [], gradings: record.gradings || [],
        sourceUrl: record.sourceUrl || "", attribution: record.attribution ||
          "متن دیجیتال؛ نیازمند مقابله با چاپ و بررسی مستقل سند",
        machineTranslation: savedTranslation ? {
          provider: savedTranslation.provider, model: savedTranslation.model,
          createdAt: savedTranslation.createdAt, status: savedTranslation.status,
          notice: savedTranslation.notice
        } : null,
        verificationStatus: "needs_verification"
      },
      note: "این صفحه متن ثبت‌شده در منبع دیجیتال را نشان می‌دهد؛ نمایش روایت به‌تنهایی به معنی تصحیح سند یا اثبات انتساب نیست."
    });
  } catch (error) {
    console.error("Primary hadith record read failed:", error);
    return res.status(503).json({ error: "خواندن روایت از بانک پایدار فعلاً ممکن نشد." });
  }
});

app.get("/api/hadith-library/book/:bookId", async (req, res) => {
  const book = BOOKS.find(item => item.id === req.params.bookId);
  if (!book) return res.status(404).json({ error: "شناسه کتاب معتبر نیست." });
  const file = path.join(DATA_ROOT, "banks", "hadith-primary", book.id + ".json");
  try {
    await fs.access(file);
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.set("X-Noor-Hadith-Source", book.id);
    return res.sendFile(file);
  } catch (_) {
    return res.status(503).json({
      error: "متن کامل این کتاب هنوز روی سرور آماده نشده است.",
      status: getPrimaryHadithStatus()
    });
  }
});

async function getCachedQuranApiResponse(url) {
  const key = crypto.createHash("sha256").update(url).digest("hex");
  const now = Date.now();
  const memory = quranResponseCache.get(key);
  if (memory && memory.expiresAt > now) return { data: memory.data, cache: "memory" };

  const diskPath = path.join(QURAN_CACHE_ROOT, key + ".json");
  let staleDisk = null;
  try {
    const saved = JSON.parse(await fs.readFile(diskPath, "utf8"));
    if (saved.data && saved.data.code === 200) {
      if (saved.expiresAt > now) {
        quranResponseCache.set(key, saved);
        return { data: saved.data, cache: "disk" };
      }
      staleDisk = saved;
    }
  } catch (_) {}

  let upstream;
  let raw;
  try {
    upstream = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0" },
      signal: AbortSignal.timeout(15000)
    });
    raw = await upstream.text();
  } catch (error) {
    if (staleDisk) {
      quranResponseCache.set(key, staleDisk);
      return { data: staleDisk.data, cache: "stale-disk" };
    }
    throw error;
  }
  if (Buffer.byteLength(raw, "utf8") > 8 * 1024 * 1024) {
    throw new Error("حجم پاسخ قرآن بیش از حد مجاز است.");
  }
  let data;
  try { data = JSON.parse(raw); }
  catch (_) { throw new Error("پاسخ سرویس متن قرآن قابل خواندن نیست."); }
  if (!upstream.ok || data.code !== 200 || !data.data) {
    if (staleDisk) {
      quranResponseCache.set(key, staleDisk);
      return { data: staleDisk.data, cache: "stale-disk" };
    }
    throw new Error(data.status || "سرویس متن قرآن پاسخ معتبر نداد.");
  }

  const saved = { expiresAt: now + QURAN_CACHE_TTL, data };
  quranResponseCache.set(key, saved);
  if (quranResponseCache.size > 400) {
    const oldestKey = quranResponseCache.keys().next().value;
    if (oldestKey) quranResponseCache.delete(oldestKey);
  }
  try {
    await fs.mkdir(QURAN_CACHE_ROOT, { recursive: true });
    await fs.writeFile(diskPath, JSON.stringify(saved), "utf8");
  } catch (error) {
    console.warn("Quran disk cache unavailable; memory cache remains active:", error.message);
  }
  return { data, cache: "upstream" };
}

function validQuranEdition(value) {
  return QURAN_EDITIONS.has(String(value || ""));
}

async function serveQuranApiResponse(res, url) {
  try {
    const result = await getCachedQuranApiResponse(url);
    res.set("X-Noor-Cache", result.cache);
    res.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
    return res.json(result.data);
  } catch (error) {
    console.error("Quran data request failed:", error.message);
    return res.status(502).json({
      code: 502,
      status: "error",
      message: "دریافت متن قرآن از مخزن داده موقتاً ممکن نشد. اگر این آیه قبلاً دریافت شده باشد، نسخه ذخیره‌شده همچنان در دسترس است."
    });
  }
}

app.get("/api/quran/ayah", async (req, res) => {
  const reference = String(req.query.reference || "").trim();
  const edition = String(req.query.edition || "quran-uthmani");
  if (!validQuranEdition(edition)) return res.status(400).json({ error: "نسخه متن قرآن معتبر نیست." });
  const parsed = parseVerseReference(reference);
  const isGlobalNumber = /^\d{1,4}$/.test(reference) && Number(reference) >= 1 && Number(reference) <= 6236;
  if (!parsed && !isGlobalNumber) return res.status(400).json({ error: "نشانی آیه معتبر نیست؛ نمونه: 2:255." });
  return serveQuranApiResponse(res, QURAN_API_BASE + "/ayah/" + encodeURIComponent(reference) + "/" + encodeURIComponent(edition));
});

app.get("/api/quran/full", async (req, res) => {
  const edition = String(req.query.edition || "quran-simple");
  if (!validQuranEdition(edition)) return res.status(400).json({ error: "نسخه متن قرآن معتبر نیست." });
  return serveQuranApiResponse(res, QURAN_API_BASE + "/quran/" + encodeURIComponent(edition));
});

app.get("/api/quran/search", async (req, res) => {
  const term = String(req.query.term || "").trim();
  const edition = String(req.query.edition || "quran-simple");
  const surah = String(req.query.surah || "all");
  if (!term || term.length > 80) return res.status(400).json({ error: "عبارت جست‌وجو باید بین ۱ تا ۸۰ نویسه باشد." });
  if (!validQuranEdition(edition)) return res.status(400).json({ error: "نسخه متن قرآن معتبر نیست." });
  if (surah !== "all" && (!/^\d{1,3}$/.test(surah) || Number(surah) < 1 || Number(surah) > 114)) {
    return res.status(400).json({ error: "شماره سوره معتبر نیست." });
  }
  const url = QURAN_API_BASE + "/search/" + encodeURIComponent(term) + "/" + encodeURIComponent(surah) + "/" + encodeURIComponent(edition);
  return serveQuranApiResponse(res, url);
});

app.get("/api/quran/surah", async (req, res) => {
  const surah = Number(req.query.number);
  const edition = String(req.query.edition || "quran-uthmani");
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) return res.status(400).json({ error: "شماره سوره باید بین ۱ تا ۱۱۴ باشد." });
  if (!validQuranEdition(edition)) return res.status(400).json({ error: "نسخه متن قرآن معتبر نیست." });
  return serveQuranApiResponse(res, QURAN_API_BASE + "/surah/" + surah + "/" + encodeURIComponent(edition));
});

app.get("/api/storage/:bucket", async (req, res) => {
  try {
    const bucket = req.params.bucket;
    const clientId = req.query.clientId;
    if (!STORAGE_BUCKETS.has(bucket) || !validClientId(clientId)) return res.status(400).json({ error: "درخواست ذخیره‌سازی معتبر نیست." });
    res.json({ items: await readBucket(clientId, bucket) });
  } catch (error) { console.error("Storage read error:", error); res.status(500).json({ error: "خواندن اطلاعات ذخیره‌شده ممکن نشد." }); }
});
app.post("/api/storage/:bucket", async (req, res) => {
  try {
    const bucket = req.params.bucket;
    const clientId = req.get("x-noor-client");
    const record = req.body && typeof req.body === "object" ? req.body : {};
    if (!STORAGE_BUCKETS.has(bucket) || !validClientId(clientId)) return res.status(400).json({ error: "شناسه یا بخش ذخیره‌سازی معتبر نیست." });
    if (Buffer.byteLength(JSON.stringify(record), "utf8") > 30000) return res.status(413).json({ error: "حجم این مورد برای ذخیره‌سازی بیش از حد مجاز است." });
    const count = await appendBucket(clientId, bucket, record);
    res.status(201).json({ saved: true, count });
  } catch (error) { console.error("Storage write error:", error); res.status(500).json({ error: "ذخیره اطلاعات روی دیسک پایدار انجام نشد." }); }
});
app.get("/api/banks/asbab", async (req, res) => {
  try { res.type("application/json").send(await fs.readFile(path.join(BANK_ROOT, "asbab.json"), "utf8")); }
  catch (error) { console.error("Persistent bank read error:", error); res.status(500).json({ error: "بانک پژوهشی از دیسک پایدار خوانده نشد." }); }
});

async function readResearchJson(filename) {
  return JSON.parse(await fs.readFile(path.join(__dirname, "public", "data", filename), "utf8"));
}
function parseVerseReferenceParts(value) {
  const refs = [];
  for (const part of String(value || "").split(";")) {
    const match = part.trim().match(/^(\d{1,3}):(\d{1,3})(?:-(\d{1,3}))?$/);
    if (!match) continue;
    const surah = Number(match[1]), first = Number(match[2]), last = Number(match[3] || match[2]);
    if (surah >= 1 && surah <= 114 && first >= 1 && last >= first &&
        last <= QURAN_SURAH_AYAH_COUNTS[surah - 1]) refs.push({ surah, first, last });
  }
  return refs;
}
function reportCoversVerse(report, surah, ayah) {
  return parseVerseReferenceParts(report.verse).some(ref =>
    ref.surah === surah && ayah >= ref.first && ayah <= ref.last
  );
}
function reportCoversSurah(report, surah) {
  return parseVerseReferenceParts(report.verse).some(ref => ref.surah === surah);
}
function expandResearchReferences(items, getReference) {
  const refs = new Set();
  for (const item of items || []) for (const ref of parseVerseReferenceParts(getReference(item))) {
    for (let ayah = ref.first; ayah <= ref.last; ayah++) refs.add(ref.surah + ":" + ayah);
  }
  return refs;
}

app.get("/api/research/coverage", async (req, res) => {
  try {
    const [index, asbab, hadith] = await Promise.all([
      readResearchJson("verse-research-index.json"),
      readResearchJson("asbab.json"),
      readResearchJson("hadith.json")
    ]);
    const asbabReports = (asbab.surahs || []).flatMap(item => item.reports || []);
    const asbabRefs = expandResearchReferences(asbabReports, item => item.verse);
    const hadithRefs = expandResearchReferences(hadith.records, item => item.verse);
    const total = (index.verses || []).length;
    res.json({
      totalSurahs: index.totalSurahs || 114,
      totalVerses: total,
      asbabCoveredVerses: asbabRefs.size,
      asbabReports: (asbab.surahs || []).reduce((n, item) => n + (item.reports || []).length, 0),
      hadithCoveredVerses: hadithRefs.size,
      hadithRecords: (hadith.records || []).length,
      tafsirBanks: Object.entries(tafsirBankState).map(([key, state]) => ({ key, status: state.status })),
      methodology: "دفتر پوشش، ثبت پرونده را نشان می‌دهد و تکمیل علمی را ادعا نمی‌کند."
    });
  } catch (error) {
    console.error("Research coverage error:", error);
    res.status(500).json({ error: "دفتر پوشش پژوهش قابل خواندن نیست." });
  }
});
app.get("/api/research/surah", async (req, res) => {
  const raw = String(req.query.number || "").replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const surahNumber = Number(raw);
  const kind = String(req.query.kind || "hadith");
  if (!/^\d+$/.test(raw) || !Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
    return res.status(400).json({ error: "شماره سوره باید بین ۱ تا ۱۱۴ باشد." });
  }
  if (!["hadith", "scholars", "overview"].includes(kind)) {
    return res.status(400).json({ error: "شاخه پژوهش معتبر نیست." });
  }
  try {
    if (kind === "hadith") {
      const hadithBank = await readResearchJson("hadith.json");
      const records = (hadithBank.records || []).filter(item => reportCoversSurah(item, surahNumber));
      return res.json({
        surah: surahNumber, hadith: { records }, counts: { hadith: records.length },
        caution: "این خروجی فقط نقل‌های ثبت‌شده در بانک داخلی را نشان می‌دهد؛ نبود رکورد، اثبات نبود روایت در همه منابع نیست."
      });
    }
    if (kind === "overview") {
      const [asbabBank, hadithBank] = await Promise.all([
        readResearchJson("asbab.json"), readResearchJson("hadith.json")
      ]);
      const asbabSurah = (asbabBank.surahs || []).find(item => Number(item.number) === surahNumber);
      const asbabReports = (asbabSurah?.reports || []).filter(item =>
        reportCoversSurah(item, surahNumber)
      );
      const hadithRecords = (hadithBank.records || []).filter(item => reportCoversSurah(item, surahNumber));
      const tafsirCounts = {};
      for (const [key, title] of Object.entries({ mizan: "المیزان", nemuneh: "تفسیر نمونه", noor: "تفسیر نور" })) {
        const verses = getTafsirSurahTexts(key, surahNumber);
        if (verses && verses.length) tafsirCounts[title] = verses.length;
      }
      return res.json({
        surah: surahNumber, name: asbabSurah?.name || "",
        asbab: { status: asbabSurah?.status || "not_reviewed", reports: asbabReports },
        hadith: { records: hadithRecords }, tafsirCounts,
        counts: { asbab: asbabReports.length, hadith: hadithRecords.length, tafsirSources: Object.keys(tafsirCounts).length },
        caution: "این نمای کلی فقط داده‌های ثبت‌شده در بانک داخلی را نشان می‌دهد؛ کامل‌بودن منابع یا اعتبار سند از آن نتیجه نمی‌شود."
      });
    }
    const tafsir = {};
    for (const [key, title] of Object.entries({ mizan: "المیزان", nemuneh: "تفسیر نمونه", noor: "تفسیر نور" })) {
      const verses = getTafsirSurahTexts(key, surahNumber);
      if (verses && verses.length) tafsir[title] = verses;
    }
    return res.json({
      surah: surahNumber, tafsir,
      counts: { tafsirSources: Object.keys(tafsir).length },
      caution: "فقط متن‌های موجود در بانک داخلی نمایش داده می‌شوند؛ نبود متن به معنی نبود تفسیر در منابع نیست."
    });
  } catch (error) {
    console.error("Surah research lookup error:", error);
    res.status(500).json({ error: "بازیابی پرونده پژوهشی سوره ناموفق بود." });
  }
});
app.get("/api/research/verse", async (req, res) => {
  const reference = parseVerseReference(req.query.reference);
  if (!reference) return res.status(400).json({ error: "ارجاع آیه معتبر نیست؛ نمونه: 2:255" });
  try {
    const [asbab, hadith, index] = await Promise.all([
      readResearchJson("asbab.json"),
      readResearchJson("hadith.json"),
      readResearchJson("verse-research-index.json")
    ]);
    const surah = (asbab.surahs || []).find(item => Number(item.number) === reference.surah);
    const verseRow = (index.verses || []).find(item => item.reference === reference.surah + ":" + reference.ayah);
    const asbabReports = (surah?.reports || []).filter(item => reportCoversVerse(item, reference.surah, reference.ayah));
    const existingHadithRecords = (hadith.records || []).filter(item => reportCoversVerse({ verse: item.verse }, reference.surah, reference.ayah));
    const primaryHadithRecords = await getPrimaryHadithForVerse(
      DATA_ROOT,
      reference.surah + ":" + reference.ayah
    );
    const hadithRecords = existingHadithRecords.concat(primaryHadithRecords);
    const tafsir = getAvailableTafsirTexts(reference.surah, reference.ayah);
    res.json({
      reference: reference.surah + ":" + reference.ayah,
      asbab: { status: asbabReports.length ? "reported_needs_verification" : (verseRow?.asbabStatus || "not_reviewed"), reports: asbabReports },
      hadith: { status: hadithRecords.length ? "reported_needs_verification" : (verseRow?.hadithStatus || "not_reviewed"), records: hadithRecords },
      tafsir: { available: Object.keys(tafsir), sources: tafsir },
      caution: "نبود رکورد در بانک فعلی، اثبات نبود گزارش در همه منابع نیست."
    });
  } catch (error) {
    console.error("Verse research lookup error:", error);
    res.status(500).json({ error: "بازیابی پرونده پژوهشی آیه ناموفق بود." });
  }
});



async function askGroq({ apiKey, model, instructions, input }) {
  // Prefer Groq when configured; automatically fall back to OpenRouter when
  // its key is available. This helps when one provider's route is unreachable.
  const groqKey = process.env.GROQ_API_KEY || (!process.env.OPENROUTER_API_KEY ? apiKey : null);
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const chatPayload = providerModel => ({
    model: providerModel,
    messages: [
      ...(instructions ? [{ role: "system", content: instructions }] : []),
      { role: "user", content: input }
    ],
    max_tokens: 3000,
    temperature: 0.2
  });
  const endpoints = [];
  if (groqKey) {
    endpoints.push({
      provider: "Groq",
      key: groqKey,
      url: "https://api.groq.com/openai/v1/responses",
      payload: { model, instructions, input, max_output_tokens: 3000 },
      read: data => {
        if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
        if (Array.isArray(data.output)) {
          return data.output.flatMap(item => Array.isArray(item.content) ? item.content : [])
            .filter(part => part.type === "output_text" && typeof part.text === "string")
            .map(part => part.text).join("\n").trim();
        }
        return "";
      }
    });
    endpoints.push({
      provider: "Groq",
      key: groqKey,
      url: "https://api.groq.com/openai/v1/chat/completions",
      payload: chatPayload(model),
      read: data => String(data.choices?.[0]?.message?.content || "").trim()
    });
  }
  if (openRouterKey) {
    endpoints.push({
      provider: "OpenRouter",
      key: openRouterKey,
      url: "https://openrouter.ai/api/v1/chat/completions",
      payload: chatPayload(process.env.OPENROUTER_MODEL || model || "openai/gpt-oss-20b"),
      read: data => String(data.choices?.[0]?.message?.content || "").trim()
    });
  }
  if (!endpoints.length) throw new Error("هیچ کلید معتبری برای Groq یا OpenRouter تنظیم نشده است.");

  let lastError;
  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(endpoint.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + endpoint.key,
            ...(endpoint.provider === "OpenRouter" ? {
              "HTTP-Referer": "https://noor-al-quran.sakooapps.ir",
              "X-Title": "Noor Al-Quran"
            } : {})
          },
          body: JSON.stringify(endpoint.payload),
          signal: AbortSignal.timeout(45000)
        });
        const raw = await response.text();
        let data;
        try { data = raw ? JSON.parse(raw) : {}; }
        catch {
          const error = new Error(endpoint.provider + " پاسخ غیر JSON برگرداند (HTTP " + response.status + ").");
          error.status = response.status;
          throw error;
        }
        if (!response.ok) {
          const error = new Error(endpoint.provider + " HTTP " + response.status + ": " +
            (data.error?.message || data.message || "خطای نامشخص سرویس"));
          error.status = response.status;
          error.provider = endpoint.provider;
          error.providerCode = data.error?.code || null;
          console.error(endpoint.provider + " returned HTTP " + response.status);
          lastError = error;
          if ([400, 401, 403, 404, 405, 422, 429, 500, 502, 503, 504].includes(response.status)) break;
          throw error;
        }
        const answer = endpoint.read(data);
        if (answer) return answer;
        throw new Error(endpoint.provider + " پاسخ فاقد متن دستیار بود.");
      } catch (error) {
        lastError = error;
        const transient = !error.status &&
          (error.name === "TimeoutError" || error.name === "AbortError" ||
           /UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|network/i.test(error.message || ""));
        const retryableStatus = [429, 500, 502, 503, 504].includes(error.status);
        if (attempt === 0 && (transient || retryableStatus)) {
          await new Promise(resolve => setTimeout(resolve, 600));
          continue;
        }
        break;
      }
    }
  }
  throw lastError || new Error("ارتباط با سرویس‌های هوش مصنوعی ناموفق بود.");
}
async function askGroqWithImage({ apiKey, instructions, input, imageData }) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(imageData || "");
  if (!match) throw new Error("تصویر باید JPEG، PNG یا WebP معتبر باشد.");
  const imageBytes = Buffer.from(match[2], "base64");
  if (!imageBytes.length || imageBytes.length > 12 * 1024 * 1024) throw new Error("حجم تصویر باید حداکثر ۱۲ مگابایت باشد.");
  const providers = [];
  if (process.env.GROQ_API_KEY || apiKey) providers.push({name:"Groq",key:process.env.GROQ_API_KEY || apiKey,url:"https://api.groq.com/openai/v1/chat/completions",model:process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct"});
  if (process.env.OPENROUTER_API_KEY) providers.push({name:"OpenRouter",key:process.env.OPENROUTER_API_KEY,url:"https://openrouter.ai/api/v1/chat/completions",model:process.env.OPENROUTER_VISION_MODEL || "google/gemini-2.0-flash-001"});
  let lastError;
  for (const p of providers) {
    try {
      const response = await fetch(p.url,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+p.key,...(p.name==="OpenRouter"?{"HTTP-Referer":"https://noor-al-quran.sakooapps.ir","X-Title":"Noor Al-Quran"}:{})},body:JSON.stringify({model:p.model,messages:[...(instructions?[{role:"system",content:instructions}]:[]),{role:"user",content:[{type:"text",text:input || "تصویر را بررسی کن و به فارسی پاسخ بده."},{type:"image_url",image_url:{url:"data:"+match[1]+";base64,"+match[2]}}]}],max_tokens:3000,temperature:0.2}),signal:AbortSignal.timeout(60000)});
      const data = await response.json().catch(()=>({}));
      if (!response.ok) { const e=new Error(p.name+" HTTP "+response.status+": "+(data.error?.message||"خطای نامشخص"));e.status=response.status;e.provider=p.name;lastError=e;continue; }
      const answer=String(data.choices?.[0]?.message?.content||"").trim();
      if(answer) return {answer,model:p.model,provider:p.name};
      lastError=new Error(p.name+" پاسخ متنی معتبری برای تصویر نداد.");
    } catch(e) { lastError=e; }
  }
  throw lastError || new Error("مدل بینایی تصویری روی سرور تنظیم نشده است.");
}
function aiErrorResponse(res, error, label) {
  const status = 502;
  const detail = String(error.message || "خطای نامشخص").slice(0, 700);
  console.error(label + ":", detail);
  let message = "ارتباط با سرویس هوش مصنوعی ناموفق بود.";
  if (error.status === 401 || error.status === 403) {
    message = (error.provider || "سرویس هوش مصنوعی") + " درخواست را رد کرد (HTTP " + error.status + "). کلید API، دسترسی حساب و نام مدل انتخاب‌شده را بررسی کنید.";
  } else if (/UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|TimeoutError|AbortError|fetch failed/i.test(detail)) {
    message = "ارتباط با سرویس‌های هوش مصنوعی پس از چند تلاش ناموفق بود. اگر هر دو کلید تنظیم شده‌اند، دسترسی خروجی HTTPS سرور و وضعیت ارائه‌دهنده‌ها را بررسی کنید.";
  } else if (error.status === 429) {
    message = (error.provider || "سرویس هوش مصنوعی") + " محدودیت تعداد درخواست یا سهمیه را اعمال کرده است؛ کمی بعد دوباره تلاش کنید.";
  }
  return res.status(status).json({ error: message, details: detail });
}



app.post("/api/translate/text", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const sourceText = String(req.body?.text || "").trim();
  const imageData = typeof req.body?.imageData === "string" ? req.body.imageData : "";
  const sourceLanguage = String(req.body?.sourceLanguage || "auto").slice(0, 40);
  const targetLanguage = String(req.body?.targetLanguage || "Persian").slice(0, 40);
  const supportedLanguages = {
    Persian: "فارسی", English: "انگلیسی", Arabic: "عربی", Spanish: "اسپانیایی",
    French: "فرانسوی", German: "آلمانی", Chinese: "چینی ساده‌شده",
    Russian: "روسی", Hindi: "هندی", Japanese: "ژاپنی", Portuguese: "پرتغالی"
  };
  const targetName = supportedLanguages[targetLanguage];
  if ((!sourceText && !imageData) || sourceText.length > 12000) {
    return res.status(400).json({ error: "متن یا تصویر برای ترجمه وارد کن؛ متن حداکثر ۱۲ هزار نویسه باشد." });
  }
  if (imageData && imageData.length > 17 * 1024 * 1024) return res.status(413).json({error:"حجم تصویر بیش از حد مجاز است."});
  if (!targetName) return res.status(400).json({ error: "زبان مقصد پشتیبانی نمی‌شود." });
  const clientIp = String(req.ip || "unknown");
  const now = Date.now();
  const recent = (hadithTranslationRateLimits.get("generic:" + clientIp) || []).filter(time => now - time < 60000);
  if (recent.length >= 10) return res.status(429).json({ error: "برای جلوگیری از مصرف بی‌رویه، حداکثر ۱۰ ترجمه در هر دقیقه مجاز است." });
  recent.push(now);
  hadithTranslationRateLimits.set("generic:" + clientIp, recent);
  try {
    const sourceHash = crypto.createHash("sha256").update(sourceText + "|" + (imageData ? crypto.createHash("sha256").update(imageData).digest("hex") : "")).digest("hex");
    const cacheKey = "generic:" + sourceLanguage + ":" + targetLanguage + ":" + sourceHash;
    const bank = await readHadithTranslationBank();
    const cached = bank.records[cacheKey];
    if (cached?.text && cached.translationVersion === 2) {
      return res.json({ translation: cached.text, cached: true, notice: cached.notice, imageAnalyzed: Boolean(imageData) });
    }
    const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
    const model = process.env.GROQ_MODEL || (process.env.GROQ_API_KEY ? "llama-3.3-70b-versatile" : (process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b"));
    if (!apiKey) return res.status(503).json({
      error: "کلید هوش مصنوعی روی سرور تنظیم نشده است؛ ترجمه هوشمند فعلاً فعال نیست.",
      aiConfigured: false
    });
    const instructions = `
تو مترجم حرفه‌ای و امانت‌دار به زبان فارسی معیار هستی.
متن ورودی را از زبان ${sourceLanguage === "auto" ? "تشخیص‌داده‌شده از روی متن" : sourceLanguage} به زبان ${targetName} روان و دقیق ترجمه کن.
همه جمله‌ها، عنوان‌ها، پاورقی‌های قابل مشاهده و جزئیات معنادار را کامل ترجمه کن؛ چیزی را حذف، خلاصه یا تفسیر نکن.
نام اشخاص، کتاب‌ها، آیات، اصطلاحات علمی و دینی را دقیق حفظ کن و در صورت نیاز معادل فارسی را کنار آن بیاور.
اگر متن شامل قرآن، حدیث یا متن دینی است، ترجمه امانت‌دارانه بده؛ هیچ حکم، شأن نزول، منبع، توضیح یا انتسابی جعل نکن.
اگر متن بخشی ناخوانا یا مبهم دارد، فقط همان بخش را با [نامشخص] مشخص کن و حدس نزن.
فقط ترجمه به زبان مقصد را برگردان؛ بدون مقدمه و توضیح درباره فرایند ترجمه.
`;
    const translationPrompt = "متن یا نوشته‌های قابل مشاهده در تصویر را کامل و دقیق به " + targetName + " ترجمه کن. ترتیب و ساختار متن را حفظ کن؛ اگر بخشی ناخواناست آن را حدس نزن و [ناخوانا] بنویس. " + (sourceText ? "متن همراه تصویر: " + sourceText : "");
    const translated = imageData ? (await askGroqWithImage({apiKey,instructions,input:translationPrompt,imageData})).answer : await askGroq({apiKey,model,instructions,input:"متن برای ترجمه کامل به "+targetName+":\n"+sourceText});
    if (!translated) throw new Error("ترجمه خالی از سرویس هوش مصنوعی دریافت شد.");
    const notice = "ترجمه کمکی هوش مصنوعی است؛ ترجمه انسانی یا نسخه چاپی معتبر نیست و در متون دینی باید بازبینی شود.";
    bank.records[cacheKey] = {
      text: translated, translationVersion: 2, language: targetLanguage,
      status: "machine_translation_unreviewed", provider: process.env.GROQ_API_KEY ? "Groq" : "OpenRouter",
      model, createdAt: new Date().toISOString(), sourceLanguage, targetLanguage,
      sourceTextSha256: sourceHash, notice
    };
    const temp = HADITH_TRANSLATIONS_FILE + ".tmp";
    await fs.mkdir(BANK_ROOT, { recursive: true });
    await fs.writeFile(temp, JSON.stringify(bank, null, 2), "utf8");
    await fs.rename(temp, HADITH_TRANSLATIONS_FILE);
    hadithTranslationCache = bank;
    return res.json({ translation: translated, cached: false, notice, imageAnalyzed: Boolean(imageData) });
  } catch (error) {
    return aiErrorResponse(res, error, "Universal text translation error");
  }
});

app.post("/api/hadith-library/translate", async (req, res) => {
  const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
  const model = process.env.GROQ_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b";
  if (!apiKey) return res.status(503).json({
    error: "کلید هوش مصنوعی روی سرور تنظیم نشده است؛ ترجمه ماشینی هنوز فعال نیست.",
    aiConfigured: false
  });
  const bookId = String(req.body.bookId || "");
  const recordId = String(req.body.recordId || "");
  if (!BOOKS.some(book => book.id === bookId) || !recordId || recordId.length > 180) {
    return res.status(400).json({ error: "شناسه روایت برای ترجمه معتبر نیست." });
  }
  const clientIp = String(req.ip || "unknown");
  const now = Date.now();
  const recent = (hadithTranslationRateLimits.get(clientIp) || []).filter(time => now - time < 60000);
  if (recent.length >= 8) return res.status(429).json({ error: "برای جلوگیری از مصرف بی‌رویه، حداکثر ۸ ترجمه در هر دقیقه مجاز است." });
  recent.push(now);
  hadithTranslationRateLimits.set(clientIp, recent);
  try {
    const sourceBook = BOOKS.find(book => book.id === bookId);
    const sourceRecords = await getPrimaryBookForSearch(sourceBook);
    const sourceRecord = sourceRecords.find(record => String(record.id) === recordId);
    const arabicText = String(sourceRecord?.arabicText || "").trim();
    if (!arabicText || arabicText.length > 12000) {
      return res.status(404).json({ error: "متن اصلی این روایت در بانک فعلی پیدا نشد یا طول آن بیش از حد مجاز است." });
    }
    const bank = await readHadithTranslationBank();
    const existing = bank.records[bookId + ":" + recordId];
    if (existing?.text && existing.translationVersion === 2) return res.json({ translation: existing, cached: true });
    const instructions = `
تو مترجم تخصصی متن حدیث عربی به فارسی معیار هستی.
تمام متن عربی داده‌شده را به فارسی معیار، روان، کامل و جمله‌به‌جمله ترجمه کن؛ هیچ جمله، عبارت یا بخش معناداری را حذف یا خلاصه نکن.
عبارت‌ها و جمله‌های عربی را به همان شکل عربی داخل ترجمه فارسی رها نکن؛ معنای آن‌ها را به فارسی برگردان. فقط نام‌های خاص و اصطلاحات دینیِ جاافتاده را در صورت نیاز حفظ کن و در نخستین کاربرد، معنای فارسی آن‌ها را نیز روشن کن.
هیچ توضیح، تفسیر، داوری سندی، شأن نزول، عبارت افزوده یا منبعی جعل نکن.
ضمیرها، نفی و اثبات، شرط‌ها و نسبت گوینده و مخاطب را دقیق حفظ کن؛ اگر بخشی واقعاً مبهم است، آن را با نزدیک‌ترین برگردان امانت‌دارانه منتقل کن و حدس تفسیری نزن.
خروجی فقط ترجمه فارسی باشد؛ بدون عنوان، مقدمه یا یادداشت.
`;
    const translated = await askGroq({
      apiKey, model, instructions,
      input: "متن عربی روایت برای ترجمه فارسی:\n" + arabicText
    });
    if (!translated) throw new Error("ترجمه خالی از سرویس هوش مصنوعی دریافت شد.");
    const entry = {
      text: translated,
      translationVersion: 2,
      language: "fa",
      status: "machine_translation_unreviewed",
      provider: process.env.GROQ_API_KEY ? "Groq" : "OpenRouter",
      model,
      createdAt: new Date().toISOString(),
      sourceBook: bookId,
      sourceRecordId: recordId,
      sourceTextSha256: crypto.createHash("sha256").update(arabicText).digest("hex"),
      notice: "ترجمه کمکی هوش مصنوعی است؛ ترجمه انسانی یا متن چاپی معتبر نیست و باید بازبینی شود."
    };
    await saveHadithMachineTranslation(bookId, recordId, entry);
    res.json({ translation: entry, cached: false });
  } catch (error) {
    return aiErrorResponse(res, error, "Hadith translation error");
  }
});

app.get("/api/hadith-library/translations/status", async (req, res) => {
  try {
    const bank = await readHadithTranslationBank();
    const counts = Object.fromEntries(BOOKS.map(book => [book.id,
      Object.keys(bank.records).filter(key => key.startsWith(book.id + ":")).length
    ]));
    res.json({
      status: "ready",
      machineTranslatedRecords: Object.values(counts).reduce((sum, value) => sum + value, 0),
      byBook: counts,
      humanTranslationRecords: 0,
      notice: "ترجمه‌های ماشینی از ترجمه‌های چاپی و انسانی جدا نگهداری می‌شوند."
    });
  } catch (error) {
    res.status(500).json({ error: "وضعیت بانک ترجمه خوانده نشد." });
  }
});

function parseVerseReference(value) {
  const normalized = String(value || "")
    .replace(/[۰-۹]/g, digit => "۰۱۲۳۴۵۶۷۸۹".indexOf(digit))
    .replace(/[٠-٩]/g, digit => "٠١٢٣٤٥٦٧٨٩".indexOf(digit));
  const match = normalized.match(/(\d{1,3})\s*[:：\/]\s*(\d{1,3})/);
  if (!match) return null;
  const surah = Number(match[1]);
  const ayah = Number(match[2]);
  if (surah < 1 || surah > 114 || ayah < 1 || ayah > 300) return null;
  const surahAyahCount = QURAN_SURAH_AYAH_COUNTS[surah - 1];
  if (!surahAyahCount || ayah > surahAyahCount) return null;
  return { surah, ayah };
}

function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function scopeTafsirTextToAyah(rawText, ayah, sourceKey = "") {
  const text = String(rawText || "").trim();
  const target = Number(ayah);
  if (!text || !Number.isInteger(target) || target < 1) return text;

  const toAscii = value => String(value)
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const normalized = toAscii(text);
  const verseBlocks = [...normalized.matchAll(/\x60\x60\x60arabic\s*([\s\S]*?)\x60\x60\x60/gi)]
    .map(match => {
      const numbers = [...match[1].matchAll(/\((\d{1,3})\)/g)];
      return {
        number: numbers.length ? Number(numbers[numbers.length - 1][1]) : null,
        arabic: match[1].replace(/\(\d{1,3}\)\s*$/, "").trim()
      };
    })
    .filter(item => Number.isInteger(item.number) && item.number > 0 && item.arabic);
  const uniqueVerseNumbers = [...new Set(verseBlocks.map(item => item.number))];
  if (!uniqueVerseNumbers.includes(target)) return text;

  const heading = normalized.match(/(?:^|\n)\s*#{1,4}\s*(?:تفسير|تفسیر|شرح|بيان|بیان)(?=[\s\p{Cf}*_]|$)/iu);
  if (!heading) return text;

  let commentary = text.slice(heading.index + heading[0].length).trim();
  const normalizedCommentary = toAscii(commentary);
  const notesHeading = normalizedCommentary.search(/(?:^|\n)\s*#{1,4}\s*(?:نکته(?:‌| )?ها|نكته(?:‌| )?ها|پیام(?:‌| )?ها|پيام(?:‌| )?ها)(?=\s|$)/i);
  if (notesHeading >= 0) commentary = commentary.slice(0, notesHeading).trim();
  commentary = commentary.replace(/\n\s*[-*_]{3,}\s*$/, "").trim();

  const sections = commentary
    .split(/\n\s*[-*_]{3,}\s*\n/g)
    .map(part => part.trim())
    .filter(Boolean);
  if (sourceKey !== "mizan" && sections.length === uniqueVerseNumbers.length) {
    const index = uniqueVerseNumbers.indexOf(target);
    if (index >= 0 && sections[index]) return sections[index];
  }

  if (sourceKey === "mizan") {
    const normalizeArabic = value => String(value || "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ک/g, "ك")
      .replace(/[^\p{L}\p{N}]/gu, "");

    // Extract Mizan's explicitly quoted verse paragraphs and map them to
    // the Arabic verse blocks bundled in the same source record.
    const markerPattern = /^\s*\*\s*﴿([^﴿]*?)﴾/gm;
    const anchors = [];
    for (const match of commentary.matchAll(markerPattern)) {
      const quote = normalizeArabic(match[1]);
      if (quote.length < 18) continue;
      const candidates = verseBlocks.filter(item => {
        const verse = normalizeArabic(item.arabic);
        return verse.includes(quote) || quote.includes(verse);
      });
      if (candidates.length !== 1) continue;
      const lineStart = commentary.lastIndexOf("\n", match.index) + 1;
      const nextMarker = commentary.slice(match.index + match[0].length)
        .search(/\n\s*\*\s*﴿/);
      const end = nextMarker < 0
        ? commentary.length
        : match.index + match[0].length + nextMarker;
      const excerpt = commentary.slice(lineStart, end).trim();
      if (excerpt.length >= 50) {
        anchors.push({ ayah: candidates[0].number, excerpt });
      }
    }

    const exact = anchors.filter(item => item.ayah === target);
    if (exact.length) {
      return "### بخش دارای ارجاع مستقیم به آیه " + target +
        "\n\nاین بخش با عبارت عربی همین آیه در متن المیزان تطبیق داده شده است.\n\n" +
        exact.map(item => item.excerpt).join("\n\n");
    }

    // If Mizan stores several verses as one entry and has no separate
    // paragraph for the requested verse, show only a small, clearly-labelled
    // neighborhood rather than silently substituting another verse.
    const nearby = anchors
      .filter(item => Math.abs(item.ayah - target) <= 2)
      .sort((a, b) => a.ayah - b.ayah)
      .slice(0, 5);
    if (nearby.length) {
      const numbers = [...new Set(nearby.map(item => item.ayah))];
      return "### بخش‌های نزدیک به آیه " + target + " در المیزان" +
        "\n\nبرای آیه " + target + " بند مستقلِ قابل‌تطبیقی در این مدخل پیدا نشد؛ " +
        "بنابراین به‌جای نسبت‌دادن متن آیات دیگر به این آیه، فقط بندهای دارای نقل مستقیم از آیات نزدیک (حداکثر دو آیه قبل یا بعد) نمایش داده می‌شود. " +
        "این متن، تفسیر مستقل آیه " + target + " محسوب نمی‌شود." +
        "\n\n**آیاتِ دارای بند در این گزیده:** " + numbers.join("، ") +
        "\n\n" + nearby.map(item =>
          "#### آیه " + item.ayah + "\n\n" + item.excerpt
        ).join("\n\n");
    }

    return "### متن مستقل آیه " + target + " در این مدخل یافت نشد" +
      "\n\nبانک دیجیتال فعلی المیزان این آیه را در یک مدخل مشترک ثبت کرده است، " +
      "اما نه بند مستقلی با نقل مستقیم از همین آیه پیدا شد و نه بند مشخصی از دو آیه قبل یا بعد. " +
      "برای جلوگیری از انتساب نادرست، متن نامرتبط نمایش داده نمی‌شود. " +
      "این پیام به معنی نبود بحث درباره آیه در تمام نسخه‌های چاپی یا دیگر منابع المیزان نیست.";
  }

  return text;
}
function getTafsirVerseText(key, surah, ayah) {
  const state = tafsirBankState[key];
  if (!state || state.status !== "ready") return null;
  const root = path.join(BANK_ROOT, "tafsir", key);
  for (const filename of state.files || []) {
    const file = path.join(root, filename);
    if (!fsSync.existsSync(file)) continue;
    let db;
    try {
      const { DatabaseSync } = require("node:sqlite");
      db = new DatabaseSync(file, { readOnly: true });

      // These licensed databases map verses to text through ayah_mapping.
      // Their text columns differ: Mizan/Nemuneh use content; Noor uses content_fa.
      const mappedContentColumns = {
        mizan: "content",
        nemuneh: "content",
        noor: "content_fa"
      };
      const contentColumn = mappedContentColumns[key];
      const tableNames = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
      ).all().map(row => row.name);
      if (key === "mizan" && tableNames.includes("ayah_mapping") && tableNames.includes("content")) {
        // Always keep the requested ayah visible. If Mizan has no independent
        // paragraph for it, collect directly-anchored paragraphs from the
        // two preceding and two following ayat across neighboring DB entries.
        const firstNearby = Math.max(1, ayah - 2);
        const lastNearby = Math.min(QURAN_SURAH_AYAH_COUNTS[surah - 1] || ayah + 2, ayah + 2);
        const nearbyRows = db.prepare(
          "SELECT c.content_id AS content_id, c.content AS tafsir_text " +
          "FROM content AS c JOIN ayah_mapping AS a ON a.content_id = c.content_id " +
          "WHERE CAST(a.surah_number AS INTEGER) = ? " +
          "AND CAST(a.ayah_number AS INTEGER) BETWEEN ? AND ? " +
          "AND c.content IS NOT NULL AND LENGTH(TRIM(c.content)) > 0 " +
          "GROUP BY c.content_id ORDER BY MIN(ABS(CAST(a.ayah_number AS INTEGER) - ?)) ASC LIMIT 30"
        ).all(surah, firstNearby, lastNearby, ayah);

        const directSections = new Map();
        for (const row of nearbyRows) {
          if (typeof row.tafsir_text !== "string" || !row.tafsir_text.trim()) continue;
          const mappedAyahs = db.prepare(
            "SELECT DISTINCT CAST(ayah_number AS INTEGER) AS ayah " +
            "FROM ayah_mapping WHERE content_id = ? AND CAST(surah_number AS INTEGER) = ? " +
            "AND CAST(ayah_number AS INTEGER) BETWEEN ? AND ? " +
            "ORDER BY CAST(ayah_number AS INTEGER) ASC"
          ).all(row.content_id, surah, firstNearby, lastNearby)
            .map(item => Number(item.ayah))
            .filter(number => Number.isInteger(number) && number >= firstNearby && number <= lastNearby);

          for (const mappedAyah of mappedAyahs) {
            const scoped = scopeTafsirTextToAyah(row.tafsir_text, mappedAyah, "mizan");
            const directHeading = "### بخش دارای ارجاع مستقیم به آیه " + mappedAyah;
            if (!scoped.startsWith(directHeading)) continue;
            const excerpt = scoped.slice(directHeading.length).trim();
            const keyForVerse = String(mappedAyah);
            if (!directSections.has(keyForVerse)) directSections.set(keyForVerse, excerpt);
          }
        }

        const exact = directSections.get(String(ayah));
        const neighbors = [...directSections.entries()]
          .map(([number, excerpt]) => ({ ayah: Number(number), excerpt }))
          .filter(item => item.ayah !== ayah)
          .sort((a, b) => a.ayah - b.ayah);

        let output = "### تفسیر المیزان برای آیه " + ayah + "\n\n";
        if (exact) {
          output += "### تفسیر مستقل آیه " + ayah +
            "\n\nاین بند با نقل مستقیم و قابل‌تطبیق از متن همین آیه شناسایی شده است.\n\n" + exact;
          if (neighbors.length) {
            output += "\n\n### آیات نزدیک در همان محدوده\n\n" +
              neighbors.map(item => "#### آیه " + item.ayah + "\n\n" + item.excerpt).join("\n\n");
          }
        } else {
          output += "برای آیه " + ayah + " بند مستقلِ دارای نقل مستقیم در مدخل‌های بررسی‌شده پیدا نشد. " +
            "بااین‌حال خود آیه " + ayah + " آیه اصلیِ درخواست‌شده است و در ادامه، فقط بندهای مستقلی از آیات نزدیکِ همین سوره (حداکثر دو آیه قبل و بعد) آورده می‌شود؛ " +
            "این بندها به‌جای تفسیر آیه " + ayah + " جا زده نمی‌شوند.\n\n";
          output += neighbors.length
            ? "### بخش‌های نزدیک به آیه " + ayah + " (محدوده " + firstNearby + " تا " + lastNearby + ")\n\n" +
              neighbors.map(item => "#### آیه " + item.ayah + "\n\n" + item.excerpt).join("\n\n")
            : "در این محدوده نیز بندِ دارای نقل مستقیم و قابل‌تطبیق پیدا نشد؛ برای جلوگیری از انتساب نادرست، متن نامرتبط نمایش داده نمی‌شود.";
        }
        return output.slice(0, 24000);
      }

      if (contentColumn && tableNames.includes("ayah_mapping") && tableNames.includes("content")) {
        const mapped = db.prepare(
          "SELECT c.content_id AS content_id, c." + quoteIdentifier(contentColumn) + " AS tafsir_text " +
          "FROM ayah_mapping AS a " +
          "JOIN content AS c ON c.content_id = a.content_id " +
          "WHERE CAST(a.surah_number AS INTEGER) = ? " +
          "AND CAST(a.ayah_number AS INTEGER) = ? " +
          "LIMIT 5"
        ).all(surah, ayah);
        const parts = [];
        for (const row of mapped) {
          if (typeof row.tafsir_text !== "string" || !row.tafsir_text.trim()) continue;
          let part = scopeTafsirTextToAyah(row.tafsir_text, ayah, key);
          if (key === "mizan" && part.trim() === row.tafsir_text.trim()) {
            const sharedRows = db.prepare(
              "SELECT DISTINCT CAST(ayah_number AS INTEGER) AS ayah " +
              "FROM ayah_mapping WHERE content_id = ? " +
              "AND CAST(surah_number AS INTEGER) = ? " +
              "ORDER BY CAST(ayah_number AS INTEGER) ASC"
            ).all(row.content_id, surah);
            const sharedAyahs = sharedRows.map(item => Number(item.ayah))
              .filter(number => Number.isInteger(number) && number > 0);
            if (sharedAyahs.length > 1) {
              const isContinuous = sharedAyahs.every((number, index) =>
                index === 0 || number === sharedAyahs[index - 1] + 1
              );
              const range = isContinuous
                ? "آیات " + sharedAyahs[0] + " تا " + sharedAyahs[sharedAyahs.length - 1]
                : "آیات " + sharedAyahs.join("، ");
              part = "### یادداشت درباره دامنه منبع\n\nاین مدخل در بانک اصلی المیزان به‌صورت یک متن مشترک برای " +
                range + " ثبت شده است؛ متن زیر تفسیر اختصاصی آیه " + ayah +
                " نیست و برای حفظ امانت علمی، به‌عنوان تفسیر گروهی نمایش داده می‌شود.\n\n" + part;
            }
          }
          parts.push(part);
        }
        const text = parts.join("\n\n").trim();
        if (text) return text.slice(0, 24000);
      }

      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      for (const table of tables) {
        const columns = db.prepare("PRAGMA table_info(" + quoteIdentifier(table.name) + ")").all().map(row => row.name);
        const norm = name => String(name).toLowerCase().replace(/[^a-z0-9]/g, "");
        const surahCol = columns.find(name => /^(sura|surah|surano|surahno|suranumber|surahnumber|surahid|suraid|chapter|chapterno|chapternumber)$/.test(norm(name)));
        const ayahCol = columns.find(name => /^(aya|ayah|ayat|ayano|ayahno|ayahnumber|verseno|versenumber|verse|ayaid|ayahid)$/.test(norm(name)));
        if (!surahCol || !ayahCol) continue;
        const textCols = columns.filter(name => /^(text|tafsir|content|translation|description|body|value|data|commentary|explanation|matn)/.test(norm(name)));
        const sql = "SELECT * FROM " + quoteIdentifier(table.name) +
          " WHERE CAST(" + quoteIdentifier(surahCol) + " AS INTEGER)=? AND CAST(" +
          quoteIdentifier(ayahCol) + " AS INTEGER)=? LIMIT 5";
        const rows = db.prepare(sql).all(surah, ayah);
        for (const row of rows) {
          const values = textCols.length
            ? textCols.map(name => row[name])
            : Object.entries(row).filter(([name, value]) =>
                typeof value === "string" && value.trim() &&
                ![surahCol, ayahCol].includes(name)
              ).map(([, value]) => value);
          const text = values.filter(value => typeof value === "string" && value.trim())
            .join("\n\n").trim();
          if (text) return text.slice(0, 6000);
        }
      }
    } catch (error) {
      console.error("Tafsir lookup failed for " + key + ": " + error.message);
    } finally {
      if (db) try { db.close(); } catch {}
    }
  }
  return null;
}


const QURAN_SURAH_AYAH_COUNTS = [7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6];
function auditTafsirCoverage(key, includeMissing = false) {
  const state = tafsirBankState[key];
  if (!state || state.status !== "ready") {
    return { key, status: "not_ready", error: state?.error || "بانک هنوز آماده نیست.", coveredVerses: 0 };
  }
  const contentColumn = ({ mizan: "content", nemuneh: "content", noor: "content_fa" })[key];
  const found = new Set();
  const errors = [];
  for (const filename of state.files || []) {
    const file = path.join(BANK_ROOT, "tafsir", key, filename);
    if (!fsSync.existsSync(file)) continue;
    let db;
    try {
      const { DatabaseSync } = require("node:sqlite");
      db = new DatabaseSync(file, { readOnly: true });
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(row => row.name));
      if (!tables.has("ayah_mapping") || !tables.has("content")) {
        errors.push(path.basename(file) + ": ساختار جدول آیه/متن شناسایی نشد");
        continue;
      }
      const columns = new Set(db.prepare("PRAGMA table_info(content)").all().map(row => row.name));
      if (!columns.has(contentColumn)) {
        errors.push(path.basename(file) + ": ستون متن " + contentColumn + " وجود ندارد");
        continue;
      }
      const rows = db.prepare(
        "SELECT DISTINCT CAST(a.surah_number AS INTEGER) AS surah, CAST(a.ayah_number AS INTEGER) AS ayah " +
        "FROM ayah_mapping AS a JOIN content AS c ON c.content_id = a.content_id " +
        "WHERE CAST(a.surah_number AS INTEGER) BETWEEN 1 AND 114 " +
        "AND CAST(a.ayah_number AS INTEGER) >= 1 " +
        "AND c." + quoteIdentifier(contentColumn) + " IS NOT NULL " +
        "AND LENGTH(TRIM(CAST(c." + quoteIdentifier(contentColumn) + " AS TEXT))) > 0"
      ).all();
      for (const row of rows) {
        const s = Number(row.surah), a = Number(row.ayah);
        if (Number.isInteger(s) && Number.isInteger(a) && a <= QURAN_SURAH_AYAH_COUNTS[s - 1]) found.add(s + ":" + a);
      }
    } catch (error) {
      errors.push(path.basename(file) + ": " + error.message);
    } finally {
      if (db) try { db.close(); } catch {}
    }
  }
  const totalVerses = QURAN_SURAH_AYAH_COUNTS.reduce((sum, count) => sum + count, 0);
  const perSurah = QURAN_SURAH_AYAH_COUNTS.map((total, index) => {
    let covered = 0;
    for (let ayah = 1; ayah <= total; ayah++) if (found.has((index + 1) + ":" + ayah)) covered++;
    return { surah: index + 1, total, covered, missing: total - covered };
  });
  const missingCount = totalVerses - found.size;
  const result = {
    key, status: errors.length ? (found.size ? "partial" : "audit_error") : "audited",
    coveredVerses: found.size, totalVerses,
    missingVerses: missingCount,
    coveragePercent: Number((found.size * 100 / totalVerses).toFixed(2)),
    perSurah, errors
  };
  if (includeMissing) {
    result.missingReferences = [];
    for (let surah = 1; surah <= 114; surah++) {
      for (let ayah = 1; ayah <= QURAN_SURAH_AYAH_COUNTS[surah - 1]; ayah++) {
        if (!found.has(surah + ":" + ayah)) result.missingReferences.push(surah + ":" + ayah);
      }
    }
  }
  return result;
}

function getAvailableTafsirTexts(surah, ayah) {
  // Display exact verse-level tafsirs first; grouped Mizan entries come last.
  const names = [
    ["mizan", "المیزان"],
    ["nemuneh", "تفسیر نمونه"],
    ["noor", "تفسیر نور"]
  ];
  const result = {};
  for (const [key, name] of names) {
    const text = getTafsirVerseText(key, surah, ayah);
    if (text) result[name] = text;
  }
  return result;
}

function getTafsirSurahTexts(key, surah, exactAyah = null) {
  const state = tafsirBankState[key];
  if (!state || state.status !== "ready") return null;
  const contentColumn = ({ mizan: "content", nemuneh: "content", noor: "content_fa" })[key];
  if (!contentColumn) return null;
  const root = path.join(BANK_ROOT, "tafsir", key);
  for (const filename of state.files || []) {
    const file = path.join(root, filename);
    if (!fsSync.existsSync(file)) continue;
    let db;
    try {
      const { DatabaseSync } = require("node:sqlite");
      db = new DatabaseSync(file, { readOnly: true });
      const rows = exactAyah ? db.prepare(
        "SELECT a.ayah_number AS ayah, c." + quoteIdentifier(contentColumn) + " AS tafsir_text " +
        "FROM ayah_mapping AS a JOIN content AS c ON c.content_id = a.content_id " +
        "WHERE CAST(a.surah_number AS INTEGER) = ? AND CAST(a.ayah_number AS INTEGER) = ? " +
        "ORDER BY CAST(a.ayah_number AS INTEGER) ASC LIMIT 5"
      ).all(surah, exactAyah) : db.prepare(
        "SELECT a.ayah_number AS ayah, c." + quoteIdentifier(contentColumn) + " AS tafsir_text " +
        "FROM ayah_mapping AS a JOIN content AS c ON c.content_id = a.content_id " +
        "WHERE CAST(a.surah_number AS INTEGER) = ? " +
        "ORDER BY CAST(a.ayah_number AS INTEGER) ASC LIMIT 300"
      ).all(surah);
      const verses = rows.map(row => ({
        ayah: Number(row.ayah),
        text: typeof row.tafsir_text === "string"
          ? (exactAyah ? scopeTafsirTextToAyah(row.tafsir_text, exactAyah, key) : row.tafsir_text.trim())
          : ""
      })).filter(row => row.ayah > 0 && row.text);
      if (verses.length) return verses;
    } catch (error) {
      console.error("Tafsir surah lookup failed for " + key + ": " + error.message);
    } finally {
      if (db) try { db.close(); } catch {}
    }
  }
  return [];
}

app.get("/api/tafsir/surah", (req, res) => {
  const surah = Number(String(req.query.surah || "").replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  const book = String(req.query.book || "");
  const ayahRaw = String(req.query.ayah || "")
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const ayah = ayahRaw ? Number(ayahRaw) : null;
  if (ayahRaw && (!Number.isInteger(ayah) || ayah < 1 || ayah > 286)) {
    return res.status(400).json({ error: "شماره آیه معتبر نیست." });
  }
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) {
    return res.status(400).json({ error: "شماره سوره معتبر نیست." });
  }
  if (!["mizan", "nemuneh", "noor"].includes(book)) {
    return res.status(404).json({ error: "این تفسیر هنوز در بانک داخلی نورالقرآن موجود نیست." });
  }
  let verses = getTafsirSurahTexts(book, surah, ayah);
  if (!verses || !verses.length) {
    return res.status(404).json({ error: "متن این سوره در بانک تفسیر پیدا نشد یا بانک آماده نیست." });
  }
  if (ayah && (!verses || !verses.some(item => Number(item.ayah) === ayah))) {
    return res.status(404).json({ error: "برای همین آیه در بانک فعلی این تفسیر متنی ثبت نشده است." });
  }
  const names = { mizan: "تفسیر المیزان", nemuneh: "تفسیر نمونه", noor: "تفسیر نور" };
  const authors = {
    mizan: "علامه سید محمدحسین طباطبایی؛ ترجمه فارسی سید محمدباقر موسوی همدانی",
    nemuneh: "آیت‌الله ناصر مکارم شیرازی و همکاران",
    noor: "حجت‌الاسلام محسن قرائتی"
  };
  res.json({
    surah, book, title: names[book], author: authors[book],
    source: "Furqan Apps — quran-app-data",
    license: "CC BY-ND 4.0",
    verses
  });
});

app.get("/api/tafsir/coverage", (req, res) => {
  try {
    const includeMissing = String(req.query.includeMissing || "") === "1";
    const reports = ["mizan", "nemuneh", "noor"].map(key => auditTafsirCoverage(key, includeMissing));
    res.json({
      totalSurahs: 114,
      totalVerses: QURAN_SURAH_AYAH_COUNTS.reduce((sum, count) => sum + count, 0),
      methodology: "شمارش ارجاع‌های یکتای ayah_mapping که به متن غیرخالی در جدول content متصل هستند؛ این گزارش پوشش داده است، نه ارزیابی علمی یا صحت محتوای تفسیر.",
      sources: reports
    });
  } catch (error) {
    console.error("Tafsir coverage audit failed:", error);
    res.status(500).json({ error: "ممیزی پوشش تفاسیر انجام نشد.", detail: error.message });
  }
});


const mizanRelatedIndexCache = new Map();
function normalizeMizanArabic(value) {
  return String(value || "").normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/[ک]/g, "ك")
    .replace(/[^\p{L}\p{N}]/gu, "");
}
async function getMizanRelatedEntries(surah, ayah) {
  const cacheKey = "mizan:" + surah + ":" + ayah;
  if (mizanRelatedIndexCache.has(cacheKey)) return mizanRelatedIndexCache.get(cacheKey);
  const verseResponse = await getCachedQuranApiResponse(
    QURAN_API_BASE + "/ayah/" + encodeURIComponent(surah + ":" + ayah) + "/quran-uthmani"
  );
  const verseText = String(verseResponse.data?.data?.text || "");
  const normalizedVerse = normalizeMizanArabic(verseText);
  const verseWords = verseText.split(/\s+/).map(normalizeMizanArabic).filter(Boolean);
  if (normalizedVerse.length < 20 || verseWords.length < 4) return [];
  // Prefer distinctive contiguous phrases (4-7 words), not generic single words.
  const phraseCandidates = [];
  for (let size = Math.min(7, verseWords.length); size >= 4; size--) {
    for (let i = 0; i <= verseWords.length - size; i++) {
      const phrase = verseWords.slice(i, i + size).join("");
      if (phrase.length >= 20 && !phraseCandidates.includes(phrase)) phraseCandidates.push(phrase);
    }
  }
  const state = tafsirBankState.mizan;
  if (!state || state.status !== "ready") return [];
  const root = path.join(BANK_ROOT, "tafsir", "mizan");
  const results = [];
  const seen = new Set();
  for (const filename of state.files || []) {
    const file = path.join(root, filename);
    if (!fsSync.existsSync(file)) continue;
    let db;
    try {
      const { DatabaseSync } = require("node:sqlite");
      db = new DatabaseSync(file, { readOnly: true });
      const rows = db.prepare(
        "SELECT c.content_id AS content_id, c.content AS tafsir_text, " +
        "GROUP_CONCAT(DISTINCT CAST(a.surah_number AS TEXT) || ':' || CAST(a.ayah_number AS TEXT)) AS mapped_refs " +
        "FROM content AS c JOIN ayah_mapping AS a ON a.content_id = c.content_id " +
        "WHERE c.content IS NOT NULL AND LENGTH(TRIM(c.content)) > 0 " +
        "GROUP BY c.content_id"
      ).all();
      for (const row of rows) {
        const mappedRefs = String(row.mapped_refs || "").split(",").filter(Boolean);
        if (!mappedRefs.length || mappedRefs.includes(surah + ":" + ayah)) continue;
        const sourceText = String(row.tafsir_text || "");
        const commentaryStart = sourceText.search(/(?:^|\n)\s*#{1,4}\s*(?:تفسير|تفسیر|شرح|بيان|بیان)(?=[\s\p{Cf}*_]|$)/iu);
        const commentary = commentaryStart >= 0 ? sourceText.slice(commentaryStart) : sourceText;
        const paragraphs = commentary.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean);
        let matched = null;
        for (const paragraph of paragraphs) {
          const normalizedParagraph = normalizeMizanArabic(paragraph);
          const phrase = phraseCandidates.find(candidate => normalizedParagraph.includes(candidate));
          if (phrase) { matched = { paragraph, phrase }; break; }
        }
        if (!matched) continue;
        const locationKey = mappedRefs.slice().sort().join(",");
        if (seen.has(locationKey)) continue;
        seen.add(locationKey);
        results.push({
          source: "المیزان",
          sourceReferences: mappedRefs,
          locationLabel: "محل ثبت در بانک دیجیتال: " + mappedRefs.slice(0, 12).join("، "),
          relation: "عبارت شاخصی از متن عربی آیه در این مدخل المیزان یافت شد؛ این نتیجه ارجاع لفظی است و به‌تنهایی اثبات‌کننده تفسیر مستقل آیه در این محل نیست.",
          matchedPhrase: matched.phrase,
          excerpt: matched.paragraph.slice(0, 5000),
          confidence: "تطبیق عبارت پیوسته حداقل چهارواژه‌ای؛ سیاق و ارتباط تفسیری باید بازبینی شود"
        });
      }
    } finally {
      if (db) try { db.close(); } catch {}
    }
  }
  results.sort((a,b) => a.sourceReferences.length - b.sourceReferences.length);
  const limited = results.slice(0, 8);
  mizanRelatedIndexCache.set(cacheKey, limited);
  return limited;
}

app.get("/api/tafsir/related", async (req, res) => {
  const reference = parseVerseReference(req.query.reference);
  const book = String(req.query.book || "mizan");
  if (!reference) return res.status(400).json({ error: "ارجاع آیه معتبر نیست؛ نمونه: 2:255" });
  if (book !== "mizan") return res.status(400).json({ error: "جست‌وجوی ارجاعات میان‌متنی فعلاً فقط برای المیزان فعال است." });
  try {
    const entries = await getMizanRelatedEntries(reference.surah, reference.ayah);
    res.json({
      reference: reference.surah + ":" + reference.ayah,
      book: "المیزان",
      entries,
      count: entries.length,
      methodology: "جست‌وجوی عبارت‌های پیوسته و شاخص از متن عربی آیه در تمام مدخل‌های بانک المیزان؛ محل ثبت بر اساس نگاشت بانک دیجیتال است، نه شماره صفحه چاپی.",
      caution: "این ابزار عبارت‌های پیوسته حداقل چهارواژه‌ای را جست‌وجو می‌کند؛ ممکن است ارجاعات مفهومی، بازنویسی‌ها یا نقل‌های با اختلاف لفظ را پیدا نکند. هر نتیجه باید در سیاق منبع بازبینی شود."
    });
  } catch (error) {
    console.error("Mizan cross-reference search failed:", error);
    res.status(502).json({ error: "جست‌وجوی ارجاعات مرتبط المیزان فعلاً انجام نشد." });
  }
});

app.get("/api/tafsir/verse", async (req, res) => {
  const reference = parseVerseReference(req.query.reference);
  if (!reference) return res.status(400).json({ error: "ارجاع آیه معتبر نیست؛ نمونه: 2:255" });
  const sources = getAvailableTafsirTexts(reference.surah, reference.ayah);
  const anyPreparing = Object.keys(TAFSIR_SOURCES).some(key => !tafsirBankState[key] || tafsirBankState[key].status === "preparing");
  if (!Object.keys(sources).length && anyPreparing) {
    res.set("Retry-After", "4");
    return res.status(503).json({ error: "بانک‌های تفسیری هنوز در حال آماده‌سازی‌اند؛ چند لحظه دیگر دوباره تلاش کنید.", preparing: true });
  }

  // When Mizan has no independently anchored paragraph for the requested
  // ayah, always show the complete five-ayah Quran window (target +/- 2).
  // Quran text is clearly separated from tafsir excerpts so no text is
  // misrepresented as commentary.
  if (sources["المیزان"] && sources["المیزان"].includes(
    "برای آیه " + reference.ayah + " بند مستقلِ دارای نقل مستقیم"
  )) {
    try {
      const first = Math.max(1, reference.ayah - 2);
      const last = Math.min(QURAN_SURAH_AYAH_COUNTS[reference.surah - 1], reference.ayah + 2);
      const [arabicResult, persianResult] = await Promise.all([
        getCachedQuranApiResponse(QURAN_API_BASE + "/surah/" + reference.surah + "/quran-uthmani"),
        getCachedQuranApiResponse(QURAN_API_BASE + "/surah/" + reference.surah + "/fa.makarem")
      ]);
      const arabicAyahs = arabicResult.data?.data?.ayahs || [];
      const persianAyahs = persianResult.data?.data?.ayahs || [];
      const persianByNumber = new Map(persianAyahs.map(item => [Number(item.numberInSurah), item.text]));
      const windowText = arabicAyahs
        .filter(item => Number(item.numberInSurah) >= first && Number(item.numberInSurah) <= last)
        .map(item => {
          const number = Number(item.numberInSurah);
          const isTarget = number === reference.ayah;
          return "#### آیه " + number + (isTarget ? " — آیه اصلی درخواست‌شده" : "") +
            "\n\n**متن عربی:** " + String(item.text || "") +
            (persianByNumber.has(number) ? "\n\n**ترجمه فارسی:** " + persianByNumber.get(number) : "");
        }).join("\n\n");
      if (windowText) {
        sources["المیزان"] +=
          "\n\n### متن کامل آیات پیرامونی در بازه " + reference.surah + ":" + first + " تا " + reference.surah + ":" + last +
          "\n\nاین بخش متن قرآن و ترجمه آن است، نه متن تفسیر. آیه درخواست‌شده در مرکز بازه مشخص شده و بندهای تفسیری موجود برای آیات دیگر جداگانه آمده‌اند.\n\n" +
          windowText;
      }
    } catch (error) {
      console.error("Mizan Quran neighborhood enrichment failed:", error.message);
    }
  }

  // Mizan sometimes stores an explicit discussion of an ayah under another
  // database mapping. Surface only strong, same-surah cross-references and
  // label them as cross-references, never as independent tafsir of the target.
  if (sources["المیزان"]) {
    try {
      const related = await getMizanRelatedEntries(reference.surah, reference.ayah);
      const ranked = related.map(entry => {
        const refs = (entry.sourceReferences || []).map(value => String(value));
        const sameSurah = refs.some(value => value.startsWith(reference.surah + ":"));
        const excerpt = String(entry.excerpt || "");
        const hasTargetQuote = normalizeMizanArabic(excerpt).includes(
          normalizeMizanArabic(String(entry.matchedPhrase || ""))
        );
        const hasContext = /يهود|یهود|گوساله|گوساله|چند روز|ايام معدودة|أياما معدودة/i.test(excerpt);
        return { entry, score: (sameSurah ? 100 : 0) + (hasTargetQuote ? 20 : 0) + (hasContext ? 30 : 0) };
      }).filter(item =>
        // A lexical match alone is not enough: require the same surah,
        // the quoted target phrase, and explicit thematic context.
        item.entry.sourceReferences?.some(value => String(value).startsWith(reference.surah + ":")) &&
        normalizeMizanArabic(String(item.entry.excerpt || "")).includes(
          normalizeMizanArabic(String(item.entry.matchedPhrase || ""))
        ) &&
        /يهود|یهود|گوساله|چند روز|ايام معدودة|أياما معدودة/i.test(String(item.entry.excerpt || ""))
      )
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map(item => item.entry);

      if (ranked.length) {
        const crossReferences = ranked.map(entry =>
          "#### محل ثبت در بانک: " + (entry.sourceReferences || []).join("، ") +
          "\n\nاین متن در محل دیگری از المیزان ثبت شده و به‌عنوان ارجاع مرتبط نمایش داده می‌شود؛ شماره آیه اصلی همچنان " +
          reference.surah + ":" + reference.ayah + " است.\n\n" + entry.excerpt
        ).join("\n\n---\n\n");
        sources["المیزان"] +=
          "\n\n### ارجاع تفسیری مرتبط در بخش دیگری از المیزان\n\n" +
          "در متن فعلی بانک، بند مستقل این آیه در محل اصلی پیدا نشد؛ اما بحث مستقیم درباره عبارت همین آیه در مدخل‌های زیر یافت شد. این ارجاع‌ها جایگزین تفسیر مستقل آیه نیستند.\n\n" +
          crossReferences;
      }
    } catch (error) {
      console.error("Mizan verse cross-reference enrichment failed:", error.message);
    }
  }

  res.json({
    reference: reference.surah + ":" + reference.ayah,
    available: Object.keys(sources),
    sources,
    status: Object.keys(sources).length ? "available" : "not_found_or_not_ready"
  });
});

app.get("/api/ai/status", async (req, res) => {
  const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
  const model = process.env.GROQ_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b";
  if (!apiKey) return res.status(503).json({ configured: false, error: "هیچ‌یک از کلیدهای GROQ_API_KEY یا OPENROUTER_API_KEY تنظیم نشده است." });
  try {
    const testResponse = await askGroq({
      apiKey,
      model,
      instructions: "Reply briefly with exactly OK.",
      input: "Connection test. Reply with exactly: OK"
    });
    res.json({
      configured: true,
      apiReachable: true,
      authorized: true,
      model,
      provider: process.env.GROQ_API_KEY ? (process.env.OPENROUTER_API_KEY ? "Groq + OpenRouter fallback" : "Groq") : "OpenRouter",
      testResponse: testResponse.slice(0, 80),
      testedRoutes: "Groq Responses/Chat Completions with OpenRouter fallback"
    });
  } catch (error) {
    const detail = String(error.message || error).slice(0, 500);
    res.status(502).json({
      configured: true,
      apiReachable: false,
      authorized: error.status !== 401 && error.status !== 403 ? null : false,
      model,
      error: detail
    });
  }
});

app.get("/api/tafsir/status", (req, res) => {
  const books = Object.entries(TAFSIR_SOURCES).map(([key, source]) => ({
    key, title: source.title, author: source.author,
    source: "Furqan Apps — quran-app-data",
    license: "CC BY-ND 4.0",
    status: tafsirBankState[key]?.status || "preparing",
    files: tafsirBankState[key]?.files || [],
    schemas: tafsirBankState[key]?.schemas || [],
    error: tafsirBankState[key]?.error || null
  }));
  res.json({
    status: books.every(book => book.status === "ready") ? "ready" : "preparing_or_partial",
    licenseUrl: "https://creativecommons.org/licenses/by-nd/4.0/",
    books
  });
});

const healthPayload = () => ({
  status: "ok",
  app: "Noor Al-Quran",
  build_marker: "calendar-menu-healthz-fix-2026-12-31",
  message: "سرور نورالقرآن فعال است."
});

app.get("/api/health", (req, res) => res.json(healthPayload()));
app.get("/healthz", (req, res) => res.status(200).json(healthPayload()));

app.post("/api/chat", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
    const model = process.env.GROQ_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b";
    const question = String(req.body.question || "").trim();
    const verse = String(req.body.verse || "").trim();
    if (!question || question.length > 4000) {
      return res.status(400).json({ error: "لطفاً پرسش معتبر و حداکثر ۴۰۰۰ کاراکتری وارد کنید." });
    }

    let contextText = "برای این پرسش، متن منبع داخلیِ آیه‌محور بازیابی نشده است.";
    const contextMeta = { reference: null, tafsirSources: [], asbabCount: 0, hadithCount: 0 };
    const sourceTexts = {};
    const requestedSources = Array.isArray(req.body.sources)
      ? req.body.sources.filter(value => ["quran", "tafsir", "hadith", "asbab", "knowledge", "atlas", "sunni"].includes(value))
      : ["quran", "tafsir", "hadith", "asbab", "knowledge"];
    const reference = parseVerseReference(verse) || parseVerseReference(question);
    if (reference) {
      contextMeta.reference = reference.surah + ":" + reference.ayah;
      const tafsir = requestedSources.includes("tafsir") ? getAvailableTafsirTexts(reference.surah, reference.ayah) : {};
      contextMeta.tafsirSources = Object.keys(tafsir);
      Object.assign(sourceTexts, tafsir);
      const contextParts = [];
      for (const [name, text] of Object.entries(tafsir)) {
        contextParts.push("متن بازیابی‌شده از " + name + ":\n" + text.slice(0, 3500));
      }
      if (requestedSources.includes("asbab")) try {
        const asbab = await readResearchJson("asbab.json");
        const surah = (asbab.surahs || []).find(item => Number(item.number) === reference.surah);
        const reports = (surah?.reports || []).filter(item =>
          reportCoversVerse(item, reference.surah, reference.ayah)
        );
        contextMeta.asbabCount = reports.length;
        if (reports.length) contextParts.push("گزارش‌های شأن نزول ثبت‌شده (نیازمند توجه به ارزیابی هر مورد):\n" +
          reports.slice(0, 5).map(item =>
            "گزارش: " + (item.summary || "") + "\nمنبع: " + (item.source || "ثبت نشده") +
            "\nارزیابی: " + (item.reliability || "بررسی نشده") +
            "\nدامنه: " + (item.scope || "مشخص نشده")
          ).join("\n\n"));
      } catch (error) {
        contextParts.push("بانک شأن نزول در این درخواست قابل خواندن نبود.");
      }
      if (requestedSources.includes("hadith")) try {
        const hadith = await readResearchJson("hadith.json");
        const records = (hadith.records || []).filter(item =>
          reportCoversVerse({ verse: item.verse }, reference.surah, reference.ayah)
        );
        contextMeta.hadithCount = records.length;
        if (records.length) contextParts.push("نقل‌های روایی ثبت‌شده؛ هیچ‌یک صرفاً با نقل شدن صحیح‌السند فرض نشود:\n" +
          records.slice(0, 5).map(item =>
            "خلاصه: " + (item.summary || "") + "\nمنبع: " + (item.sourceBook || "نامشخص") +
            "؛ " + (item.sourceLocator || "نشانی ثبت نشده") +
            "\nطریق: " + (item.narratorChain || "ثبت نشده") +
            "\nوضعیت سند: " + (item.chainStatus || "بررسی نشده") +
            "\nیادداشت: " + (item.researchNote || "")
          ).join("\n\n"));
      } catch (error) {
        contextParts.push("بانک روایات در این درخواست قابل خواندن نبود.");
      }
      contextText = contextParts.length
        ? contextParts.join("\n\n")
        : "برای این آیه در بانک‌های داخلی فعلی متن تفسیری، گزارش شأن نزول یا نقل روایی بازیابی نشد. این نبودِ رکورد، اثبات نبود منبع در همه کتاب‌ها نیست.";
    }

    const sourceCards = [];
    const searchText = normalizeHadithSearchText([question, verse].filter(Boolean).join(" "));
    const stopWords = new Set(["درباره","برای","درباره","چیست","چگونه","آیا","چه","است","هست","را","از","به","در","با","و","یا","که","این","آن","من","ما","شده","شود","کنید","لطفا","لطفاً","مورد"]);
    const terms = [...new Set(searchText.split(/\s+/).filter(term => term.length >= 3 && !stopWords.has(term)))].slice(0, 8);
    if (!reference && requestedSources.includes("quran") && terms.length) {
      try {
        const result = await getCachedQuranApiResponse(QURAN_API_BASE + "/quran/fa.fooladvand");
        const surahs = result.data?.data?.surahs || [];
        const matches = [];
        for (const surah of surahs) {
          for (const ayah of surah.ayahs || []) {
            const normalized = normalizeHadithSearchText(ayah.text || "");
            const score = terms.reduce((sum, term) => sum + (normalized.includes(term) ? 1 : 0), 0);
            if (score > 0) matches.push({ score, surah: surah.number, surahName: surah.name, ayah: ayah.numberInSurah, text: ayah.text });
          }
        }
        matches.sort((a,b) => b.score-a.score);
        for (const item of matches.slice(0, 5)) {
          sourceCards.push({
            type: "quran", title: "قرآن کریم — ترجمه فولادوند",
            text: item.text,
            reference: item.surah + ":" + item.ayah + (item.surahName ? "؛ سوره " + item.surahName : ""),
            notice: "نتیجه بر اساس جست‌وجوی واژگانی در ترجمه فولادوند بازیابی شده است؛ ارتباط معنایی آیات باید با مطالعه سیاق بررسی شود."
          });
        }
      } catch (error) {
        console.error("Topical Quran search unavailable:", error.message);
      }
    }
    if (reference && requestedSources.includes("quran")) {
      const editions = [
        ["quran-uthmani", "متن عربی قرآن"],
        ["fa.fooladvand", "ترجمه محمدمهدی فولادوند"],
        ["fa.makarem", "ترجمه آیت‌الله مکارم شیرازی"],
        ["fa.ghomshei", "ترجمه الهی قمشه‌ای"]
      ];
      for (const [edition, title] of editions) {
        try {
          const result = await getCachedQuranApiResponse(
            QURAN_API_BASE + "/ayah/" + encodeURIComponent(reference.surah + ":" + reference.ayah) + "/" + encodeURIComponent(edition)
          );
          const verseData = result.data?.data || {};
          if (verseData.text) sourceCards.push({
            type: "quran", title, text: String(verseData.text),
            reference: reference.surah + ":" + reference.ayah,
            notice: "داده آیه از سرویس متن قرآن بازیابی شد؛ ترجمه‌ها به نام مترجم مشخص شده‌اند."
          });
        } catch (error) {
          console.error("Quran verse source unavailable (" + edition + "):", error.message);
        }
      }
    }
    if (reference && requestedSources.includes("tafsir")) {
      for (const [name, text] of Object.entries(sourceTexts)) {
        sourceCards.push({ type: "tafsir", title: name, text: text.slice(0, 5000), reference: contextMeta.reference,
          notice: "متن از بانک تفسیری داخلی بازیابی شده است؛ شماره صفحه در رکورد موجود نبود." });
      }
    }
    if (requestedSources.includes("hadith") && terms.length) {
      try {
        const [translationBank] = await Promise.all([readHadithTranslationBank()]);
        const ranked = [];
        for (const book of BOOKS) {
          const records = await getPrimaryBookForSearch(book);
          for (const record of records) {
            const saved = translationBank.records[book.id + ":" + record.id];
            const translations = {
              ...(record.translations && typeof record.translations === "object" ? record.translations : {}),
              ...(saved?.text ? { fa_ai: saved.text } : {})
            };
            const searchable = normalizeHadithSearchText([
              record.arabicText, translations.fa, translations.fa_ai,
              record.chapterTitle, record.chapterPath, record.topics, record.tags
            ]);
            const score = terms.reduce((sum, term) => sum + (searchable.includes(term) ? 1 : 0), 0);
            if (score > 0) ranked.push({ score, book, record, translations, saved });
          }
        }
        ranked.sort((a,b) => b.score-a.score);
        for (const item of ranked.slice(0, 6)) {
          const fa = flattenHadithSearchValue(item.translations.fa_ai || item.translations.fa || "");
          const text = fa || item.record.arabicText || "متن روایت در رکورد موجود نیست.";
          const machine = Boolean(item.translations.fa_ai);
          sourceCards.push({
            type: "hadith", title: item.record.sourceBook || item.book.name,
            text: text.slice(0, 2500),
            reference: [item.record.author || item.book.author, item.record.volume ? "جلد " + item.record.volume : "", item.record.chapterTitle || "", item.record.localNumber ? "شماره " + item.record.localNumber : ""].filter(Boolean).join("؛ "),
            sourceUrl: item.record.sourceUrl || "",
            notice: machine ? "ترجمه فارسی کمکی هوش مصنوعی و بازبینی‌نشده است." :
              (item.translations.fa ? "ترجمه فارسی در داده منبع ثبت شده؛ مشخصات مترجم باید در رکورد منبع بررسی شود." :
              "متن عربی منبع نمایش داده شده؛ ترجمه فارسی ثبت‌شده‌ای در این رکورد پیدا نشد.")
          });
        }
        contextMeta.hadithCount = Math.max(contextMeta.hadithCount, sourceCards.filter(item => item.type === "hadith").length);
      } catch (error) {
        console.error("General hadith retrieval failed:", error.message);
      }
    }
    if (requestedSources.includes("asbab") && terms.length) {
      try {
        const bank = await readResearchJson("asbab.json");
        const reports = (bank.surahs || []).flatMap(surah => (surah.reports || []).map(report => ({...report, surahName:surah.name})));
        const ranked = reports.map(report => {
          const text = normalizeHadithSearchText([report.summary, report.source, report.scope].join(" "));
          return { report, score: terms.reduce((sum,term)=>sum+(text.includes(term)?1:0),0) };
        }).filter(item => item.score > 0).sort((a,b)=>b.score-a.score).slice(0,5);
        for (const item of ranked) {
          sourceCards.push({
            type: "asbab", title: "گزارش شأن نزول — " + (item.report.surahName || "سوره ثبت‌شده"),
            text: item.report.summary || "خلاصه گزارش ثبت نشده است.",
            reference: item.report.verse || "",
            notice: "منبع: " + (item.report.source || "ثبت نشده") + "؛ ارزیابی: " + (item.report.reliability || "بررسی‌نشده") + "؛ این گزارش نیازمند بررسی مستقل است."
          });
        }
        contextMeta.asbabCount = Math.max(contextMeta.asbabCount, ranked.length);
      } catch (error) {
        console.error("General asbab retrieval failed:", error.message);
      }
    }
    if (requestedSources.includes("knowledge") && terms.length) {
      try {
        const bank = await readResearchJson("islamic-knowledge.json");
        const entries = (bank.entries || []).map(entry => {
          const deep = entry.deepStudy || {};
          const searchable = normalizeHadithSearchText([
            entry.title, entry.summary, entry.keywords, entry.questions,
            (deep.studyOutline || []).map(part => [part.heading, part.body]),
            deep.hadithResearch, deep.comparisonNotes, deep.method,
            (deep.quranReferences || []).map(ref => [ref.ref, ref.note])
          ]);
          const score = terms.reduce((sum, term) => sum + (searchable.includes(term) ? 1 : 0), 0);
          return { entry, score };
        }).filter(item => item.score > 0).sort((a,b) => b.score-a.score);
        for (const item of entries.slice(0, 5)) {
          const e = item.entry, deep = e.deepStudy || {};
          const outline = (deep.studyOutline || []).slice(0, 4)
            .map(part => (part.heading || "") + ": " + (part.body || "")).join("\\n");
          const verses = (deep.quranReferences || []).slice(0, 5)
            .map(ref => (ref.ref || "") + " — " + (ref.note || "")).join("\\n");
          sourceCards.push({
            type: "knowledge",
            title: "دانشنامه نورالقرآن — " + (e.title || "مدخل موضوعی"),
            text: [e.summary || "", outline, verses ? "آیات مرتبط ثبت‌شده:\\n" + verses : "",
              deep.hadithResearch || "", deep.comparisonNotes || ""].filter(Boolean).join("\\n\\n").slice(0, 4200),
            reference: "مدخل: " + (e.title || "نامشخص") + "؛ حوزه: " + (e.category || "ثبت نشده"),
            notice: "این محتوا از بانک داخلی دانشنامه بازیابی شده است؛ معرفی آموزشی است و جایگزین مراجعه به منابع اصلی نیست."
          });
        }
      } catch (error) {
        console.error("Islamic knowledge retrieval failed:", error.message);
      }
    }
    if (requestedSources.includes("atlas") && terms.length) {
      try {
        const bank = await readResearchJson("encyclopedia-atlas.json");
        const matches = (bank.entries || []).map(entry => {
          const searchable = normalizeHadithSearchText([
            entry.title, entry.summary, entry.keywords,
            (entry.sections || []).map(part => [part.title, part.text]),
            entry.sources
          ]);
          const score = terms.reduce((sum, term) => sum + (searchable.includes(term) ? 1 : 0), 0);
          return { entry, score };
        }).filter(item => item.score > 0).sort((a,b) => b.score-a.score);
        for (const item of matches.slice(0, 5)) {
          const e = item.entry;
          sourceCards.push({
            type: "atlas", title: "اطلس دانشنامه — " + e.title,
            text: [e.summary || "", ...(e.sections || []).slice(0, 4).map(part => (part.title || "") + ": " + (part.text || ""))].join("\n\n").slice(0, 4200),
            reference: "مدخل: " + e.title + "؛ حوزه: " + (e.category || "ثبت نشده"),
            notice: "منابع پیشنهادی: " + (e.sources || []).join("؛ ") + ". این مدخل خلاصه پژوهشی است؛ منابع پیشنهادی به معنی بررسی مستقیم صفحه یا تصحیح سند نیستند."
          });
        }
      } catch (error) {
        console.error("Encyclopedia atlas retrieval failed:", error.message);
      }
    }
    if (requestedSources.includes("sunni") && terms.length) {
      try {
        const bank = await readResearchJson("comparative-bibliography.json");
        const matches = (bank.sources || []).map(source => {
          const searchable = normalizeHadithSearchText([source.title, source.author, source.genre, source.areas, source.note]);
          const score = terms.reduce((sum, term) => sum + (searchable.includes(term) ? 1 : 0), 0);
          return { source, score };
        }).filter(item => item.score > 0).sort((a,b) => b.score-a.score);
        for (const item of matches.slice(0, 8)) {
          const source = item.source;
          sourceCards.push({
            type: "sunni-bibliography", title: "کتاب‌شناسی اهل‌سنت — " + source.title,
            text: "پدیدآورنده: " + source.author + "\nگونه: " + source.genre + "\nحوزه‌ها: " + (source.areas || []).join("، ") + "\nیادداشت: " + source.note,
            reference: "شناسه کتاب‌شناختی: " + source.id,
            url: source.url || null,
            notice: "فقط اطلاعات کتاب‌شناختی بازیابی شده است؛ متن کتاب در بانک داخلی حاضر نیست. از این رکورد نمی‌توان قول یا دیدگاه مشخصی به مؤلف نسبت داد."
          });
        }
      } catch (error) {
        console.error("Comparative Sunni bibliography retrieval failed:", error.message);
      }
    }
    if (sourceCards.length) {
      contextText += "\n\nمنابع موضوعی بازیابی‌شده:\n" + sourceCards.map(item =>
        item.title + "؛ " + (item.reference || "ارجاع دقیق ثبت نشده") + "\n" + item.text + "\n" + (item.notice || "")
      ).join("\n\n");
    }
    const instructions = `
تو دستیار پژوهشی دانشنامه هوشمند نورالقرآن هستی.
به فارسی دقیق، روشن و بی‌طرف پاسخ بده. منابع شیعه و اهل‌سنت را جداگانه معرفی کن و هیچ سنتی را یکدست فرض نکن.
میان متن قرآن، ترجمه، تفسیر، گزارش تاریخی، روایت حدیثی و برداشت خودت تفاوت بگذار.
اگر متن منبع در ورودی ارائه شده، فقط بر اساس همان متن به مفسر یا کتاب دیدگاه نسبت بده.
هیچ آیه، حدیث، شأن نزول، نام کتاب، راوی، شماره جلد یا صفحه‌ای را جعل یا از حافظه تکمیل نکن.
نقل در تفسیر را به‌تنهایی تصحیح سند تلقی نکن. وضعیت سند را مطابق اطلاعات ورودی گزارش کن.
نبود رکورد در بانک داخلی را به معنی نبود روایت یا شأن نزول در همه منابع معرفی نکن.
جست‌وجوی موضوعی روایات در این نسخه بر متن عربی، ترجمه‌های ثبت‌شده و اطلاعات دسته‌بندی موجود تکیه دارد؛ همه احادیث هنوز ترجمه فارسی کامل ندارند. نبود نتیجه را نبود روایت تلقی نکن.
اگر فقط فهرست کتاب‌شناختی بازیابی شده و متن منبع در دسترس نیست، صرفاً نام و حوزه منبع را معرفی کن و هیچ دیدگاه یا نقل‌قولی را به مؤلف نسبت نده. اگر اطلاعات کافی نیست، محدودیت را صریح بیان کن و پاسخ را به‌صورت تحلیل مقدماتی ارائه بده.
`;
    const input = "آیه یا موضوع مورد بررسی:\n" + (verse || "مشخص نشده") +
      "\n\nپرسش کاربر:\n" + question +
      "\n\nداده‌های پژوهشی بازیابی‌شده از بانک داخلی نورالقرآن:\n" + contextText;

    if (!apiKey) {
      return res.json({
        answer: contextMeta.reference
          ? "اتصال هوش مصنوعی در حال حاضر تنظیم نشده است؛ اما پرونده و متن منابع داخلی این آیه در همین صفحه در دسترس است. پاسخ زیر تحلیل ماشینی نیست."
          : "اتصال هوش مصنوعی تنظیم نشده است؛ با این حال منابع مرتبطی که در ادامه بازیابی شده‌اند نمایش داده می‌شوند. برای دریافت جمع‌بندی تحلیلی خودکار، باید اتصال هوش مصنوعی سرور فعال باشد.",
        context: contextMeta,
        sourceTexts,
        sourceContext: contextText,
        sources: sourceCards,
        analysisStatus: "unavailable"
      });
    }

    try {
      const answer = await askGroq({ apiKey, model, instructions, input });
      if (!answer) throw new Error("پاسخ معتبری از دستیار دریافت نشد.");
      return res.json({
        answer, context: contextMeta, sourceTexts,
        sourceContext: contextText, sources: sourceCards, analysisStatus: "completed"
      });
    } catch (error) {
      console.error("AI assistant unavailable; returning local research context:", error.message);
      return res.json({
        answer: "ارتباط با هوش مصنوعی برقرار نشد؛ برای جلوگیری از نمایش پاسخ ساختگی، تحلیل ماشینی ارائه نشد. با این حال منابع بازیابی‌شده از بانک داخلی در ادامه نمایش داده می‌شوند.",
        context: contextMeta,
        sourceTexts,
        sourceContext: contextText,
        sources: sourceCards,
        analysisStatus: "unavailable"
      });
    }
  } catch (error) {
    return aiErrorResponse(res, error, "Chat error");
  }
});

app.post("/api/assistant/chat", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const question = String(req.body?.question || "").trim();
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
  const imageData = typeof req.body?.imageData === "string" ? req.body.imageData : "";
  if ((!question && !imageData) || question.length > 4000) return res.status(400).json({ error: "پرسش یا تصویر لازم است؛ پرسش حداکثر ۴۰۰۰ نویسه باشد." });
  const ip = String(req.ip || "unknown"), now = Date.now(), key = "general-chat:" + ip;
  const recent = (hadithTranslationRateLimits.get(key) || []).filter(t => now - t < 60000);
  if (recent.length >= 8) return res.status(429).json({ error: "برای جلوگیری از مصرف بی‌رویه، حداکثر ۸ پرسش در هر دقیقه مجاز است." });
  recent.push(now); hadithTranslationRateLimits.set(key, recent);
  const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "کلید هوش مصنوعی روی سرور تنظیم نشده است؛ گفت‌وگوی هوشمند هنوز فعال نیست.", aiConfigured: false });
  try {
    const model = process.env.GROQ_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b";
    const safeHistory = history.filter(m => m && ["user","assistant"].includes(m.role) && typeof m.content === "string")
      .map(m => ({role:m.role,content:m.content.slice(0,2000)}));
    const instructions = "تو دستیار عمومی فارسی نورالقرآن هستی. به زبان فارسی معیار، روشن، محترمانه و کاربردی پاسخ بده؛ اگر کاربر زبان دیگری خواست همان زبان را به‌کار ببر. برای موضوعات علمی، پزشکی، حقوقی، مالی و ایمنی، محدودیت دانسته‌ها را روشن کن و قطعیت بی‌پایه نده. اگر اطلاعات به‌روز لازم است و دسترسی وب نداری، صریح بگو که نمی‌توانی زنده بررسی کنی. در مسائل دینی میان متن قطعی منبع، دیدگاه عالمان و برداشت خودت تفاوت بگذار؛ حدیث، آیه، منبع، فتوا یا نقل‌قول جعل نکن. اگر مطمئن نیستی بگو مطمئن نیستی. اطلاعات محرمانه، رمز، کد یک‌بارمصرف یا شماره کامل کارت/حساب را درخواست نکن.";
    const conversation = safeHistory.map(m => (m.role === "user" ? "کاربر: " : "دستیار: ") + m.content).join("\n");
    if (imageData && imageData.length > 17 * 1024 * 1024) return res.status(413).json({error:"حجم تصویر بیش از حد مجاز است."});
    const prompt=(conversation ? conversation+"\n" : "")+"پرسش تازه کاربر: "+(question || "لطفاً تصویر پیوست‌شده را توصیف و بررسی کن.");
    const result = imageData ? await askGroqWithImage({apiKey,instructions,input:prompt,imageData}) : {answer:await askGroq({apiKey,model,instructions,input:prompt}),model};
    if (!result.answer) throw new Error("پاسخ خالی از سرویس هوش مصنوعی دریافت شد.");
    return res.json({answer:result.answer,model:result.model||model,notice:"پاسخ تولیدشده با هوش مصنوعی است؛ اطلاعات حساس یا تصمیم‌های تخصصی را مستقل بررسی کنید.",imageAnalyzed:Boolean(imageData)});
  } catch(error) { return aiErrorResponse(res,error,"General Persian assistant error"); }
});

app.post("/api/compare", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
    const model = process.env.GROQ_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b";
    if (!apiKey) {
      return res.status(503).json({ error: "اتصال هوش مصنوعی هنوز تنظیم نشده است." });
    }

    const verse = String(req.body.verse || "").trim();
    const rawSources = req.body.sources && typeof req.body.sources === "object"
      ? req.body.sources : {};
    const allowed = ["تفسیر نور", "تفسیر نمونه", "المیزان", "مجمع‌البیان"];
    const sources = {};
    let totalLength = 0;

    for (const name of allowed) {
      const value = typeof rawSources[name] === "string" ? rawSources[name].trim() : "";
      if (value.length > 8000) {
        return res.status(400).json({ error: "متن هر تفسیر نباید بیش از ۸۰۰۰ نویسه باشد." });
      }
      if (value) {
        sources[name] = value;
        totalLength += value.length;
      }
    }

    if (!verse || verse.length > 100 || totalLength > 20000) {
      return res.status(400).json({
        error: "مشخصات آیه معتبر نیست یا مجموع متن‌های واردشده بیش از ۲۰۰۰۰ نویسه است."
      });
    }

    const reference = parseVerseReference(verse);
    if (!reference) {
      return res.status(400).json({ error: "برای تحلیل تطبیقی، آیه را با قالب شماره سوره:شماره آیه وارد کنید؛ نمونه: 2:255" });
    }
    const retrievedSources = getAvailableTafsirTexts(reference.surah, reference.ayah);
    for (const [name, text] of Object.entries(retrievedSources)) {
      if (!sources[name]) {
        sources[name] = text;
        totalLength += text.length;
      }
    }
    if (totalLength > 20000) {
      return res.status(413).json({ error: "حجم متن‌های بازیابی‌شده و واردشده برای تحلیل بیش از حد مجاز است؛ متن دستی را کوتاه‌تر کنید." });
    }
    const anyPreparing = Object.keys(TAFSIR_SOURCES).some(key => !tafsirBankState[key] || tafsirBankState[key].status === "preparing");
    if (Object.keys(sources).length < 2 && anyPreparing) {
      return res.status(503).json({ error: "بانک‌های تفسیری هنوز در حال آماده‌سازی‌اند؛ چند لحظه دیگر دوباره تلاش کنید.", preparing: true });
    }
    if (Object.keys(sources).length < 2) {
      const bankStatus = Object.entries(tafsirBankState)
        .map(([key, value]) => key + "=" + (value.status || "preparing"))
        .join("، ");
      return res.status(200).json({
        answer: "برای این آیه هنوز متن دست‌کم دو تفسیر از بانک‌های آماده‌شده پیدا نشد. متن‌های بازیابی‌شده: " +
          (Object.keys(sources).join("، ") || "هیچ‌کدام") +
          ". وضعیت بانک‌ها: " + (bankStatus || "در حال آماده‌سازی") +
          ". برای جلوگیری از انتساب نادرست، تحلیل تطبیقیِ منبع‌محور در این وضعیت اجرا نشد."
      });
    }

    const instructions = `
تو پژوهشگر کمکی نورالقرآن هستی. تمام پاسخ را فقط به زبان فارسی معیار بنویس؛ پاسخ عربی یا ترکیبی از عربی و فارسی قابل قبول نیست. اصطلاح عربی را فقط در صورت ضرورت کوتاه نقل کن و بلافاصله معنای فارسی آن را توضیح بده.
ساختار پاسخ را با عنوان‌های فارسی «دیدگاه هر منبع به ترتیب تفسیر نور، تفسیر نمونه و المیزان»، «شباهت‌ها»، «تفاوت‌ها» و «جمع‌بندی پژوهشی» تنظیم کن. اگر متن ورودی عربی است، آن را برای تحلیل بفهم اما نتیجه را فارسی بنویس.
اگر دو یا چند متن تفسیر در ورودی وجود دارد، فقط بر اساس همان متن‌ها مقایسه مستند انجام بده؛ دیدگاهی را بدون شاهد به مفسری نسبت نده.
اگر هیچ متن تفسیری ارائه نشده، یک «تحلیل مقدماتی آیه» ارائه کن: معنای کلی و محور آیه را با احتیاط توضیح بده، سپس تفاوت روش‌های شناخته‌شده تفسیری مانند تفسیر قرآن به قرآن، تحلیل ادبی و رویکرد روایی را در حد کلی شرح بده؛ اما ادعا نکن که متن همین آیه را از کتاب‌های المیزان، نمونه، نور یا مجمع‌البیان بازیابی و بررسی کرده‌ای.
در حالت بدون متن منبع، هیچ نقل‌قول، شأن نزول، حدیث، شماره جلد یا صفحه و دیدگاه اختصاصی را جعل نکن. اگر درباره معنای آیه یا نسبت دادن دیدگاهی اطمینان نداری، صریحاً محدودیت را بیان کن.
خروجی را متناسب با اطلاعات موجود تنظیم کن و در پایان روشن کن که برای مقایسه دقیقِ دیدگاه چهار تفسیر باید متن همان آیه از منابع اصلی بررسی شود.
`;

    const input = "آیه مورد بررسی: " + verse + "\n\n" +
      (Object.keys(sources).length
        ? Object.entries(sources).map(([name, content]) =>
            "===== متن ارائه‌شده از " + name + " =====\n" + content
          ).join("\n\n")
        : "هیچ متن تفسیری در ورودی ارائه نشده است؛ فقط تحلیل مقدماتی و محتاطانه آیه را ارائه کن و ادعای بررسی مستقیم منابع تفسیری نداشته باش.");

    const answer = await askGroq({ apiKey, model, instructions, input });

    if (!answer) {
      return res.status(502).json({ error: "پاسخ معتبری از هوش مصنوعی دریافت نشد." });
    }
    res.json({ answer });
  } catch (error) {
    return aiErrorResponse(res, error, "Comparison error");
  }
});

app.post("/api/research", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
    const model = process.env.GROQ_MODEL || process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b";
    const type = String(req.body.type || "").trim();
    const reference = String(req.body.reference || "").trim();
    const question = String(req.body.question || "").trim();
    const topics = {
      asbab: "شأن نزول و زمینه تاریخی",
      hadith: "روایات اهل‌بیت (ع)",
      scholars: "مقایسه دیدگاه علما و مفسران",
      topic: "تحلیل موضوعی و مفهومی قرآن"
    };
    if (!topics[type] || !reference || reference.length > 300 || question.length > 3000) {
      return res.status(400).json({ error: "نوع پژوهش یا متن ورودی معتبر نیست." });
    }

    const referenceMatch = parseVerseReference(reference);
    // نام سوره در API قدیمی نیز پذیرفته می‌شود تا جست‌وجوی روایات و مفسران
    // در نسخه‌هایی از رابط کاربری که هنوز از این مسیر استفاده می‌کنند، کار کند.
    let requestedSurahNumber = null;
    if (!referenceMatch && (type === "hadith" || type === "scholars")) {
      const normalizeName = value => String(value || "")
        .trim().toLowerCase()
        .replace(/^سوره\s*/i, "")
        .replace(/[\u064B-\u065F\u0670]/g, "")
        .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/ة/g, "ه")
        .replace(/[\s‌ـ]+/g, "");
      const normalizedInput = normalizeName(reference);
      const aliases = { "کوثر": 108, "توحید": 112, "اخلاص": 112, "حمد": 1, "فاتحه": 1, "یاسین": 36, "یس": 36, "تبارک": 67, "ملک": 67, "عم": 78, "نبأ": 78 };
      requestedSurahNumber = aliases[normalizedInput] || null;
      if (!requestedSurahNumber) {
        try {
          const bank = await readResearchJson("asbab.json");
          const match = (bank.surahs || []).find(item => normalizeName(item.name) === normalizedInput);
          if (match) requestedSurahNumber = Number(match.number) || null;
        } catch (error) {
          console.error("Could not resolve surah name for research:", error.message);
        }
      }
      if (!Number.isInteger(requestedSurahNumber) || requestedSurahNumber < 1 || requestedSurahNumber > 114) {
        requestedSurahNumber = null;
      }
    }

    // شأن نزول از بانک محلی خوانده می‌شود؛ نبود گزارش، به‌معنای اثبات نبود سبب نزول نیست.
    if (type === "asbab") {
      if (!referenceMatch) {
        return res.status(400).json({
          error: "برای بازیابی مستند شأن نزول، نشانی آیه را به شکل شماره سوره:شماره آیه وارد کنید؛ نمونه: 2:189."
        });
      }
      let bank, verseIndex;
      try {
        [bank, verseIndex] = await Promise.all([
          readResearchJson("asbab.json"),
          readResearchJson("verse-research-index.json")
        ]);
      } catch (error) {
        return res.status(503).json({ error: "بانک شأن نزول یا دفتر پوشش پژوهش در دسترس نیست." });
      }
      const surah = (bank.surahs || []).find(item => Number(item.number) === referenceMatch.surah);
      const verseRow = (verseIndex.verses || []).find(item => item.reference === referenceMatch.surah + ":" + referenceMatch.ayah);
      const reports = (surah?.reports || []).filter(item => {
        const match = String(item.verse || "").match(/^(\d+):(\d+)(?:-(\d+))?/);
        if (!match || Number(match[1]) !== referenceMatch.surah) return false;
        const firstAyah = Number(match[2]);
        const lastAyah = match[3] ? Number(match[3]) : firstAyah;
        return referenceMatch.ayah >= firstAyah && referenceMatch.ayah <= lastAyah;
      });
      if (!reports.length) {
        const state = verseRow?.asbabStatus || "not_reviewed";
        const statusText = state === "not_reviewed"
          ? "این سوره هنوز در بانک پژوهشی شأن نزول بررسی و ثبت نشده است."
          : "در نسخه فعلی بانک، گزارشی برای این آیه ثبت نشده است.";
        return res.json({
          answer: statusText + "\n\nاین نتیجه به‌معنای نبود قطعی شأن نزول نیست؛ فقط نشان می‌دهد در داده‌های فعلی نورالقرآن گزارش مستند و ثبت‌شده‌ای برای این آیه موجود نیست. از ساختن گزارش یا نسبت دادن آن به معصومان(ع) خودداری شده است.",
          status: state,
          sourceCount: 0,
          reference
        });
      }
      const answer = reports.map((item, index) =>
        (index + 1) + ") " + item.summary +
        "\nمنبع: " + (item.source || "در رکورد منبع دقیق ثبت نشده است") +
        "\nارزیابی: " + (item.reliability || "نیازمند بررسی") +
        "\nدامنه گزارش: " + (item.scope || "مشخص نشده")
      ).join("\n\n");
      return res.json({
        answer: "گزارش‌های ثبت‌شده در بانک شأن نزول نورالقرآن برای " + reference + ":\n\n" +
          answer + "\n\nتوجه: نقل شدن در یک تفسیر به‌تنهایی به معنای صحت سند نیست. وضعیت این گزارش‌ها را در متن هر مورد ببینید.",
        status: surah.status,
        sourceCount: reports.length,
        reference
      });
    }

    if (type === "hadith") {
      if (!referenceMatch && !requestedSurahNumber) return res.status(400).json({ error: "نام سوره یا نشانی آیه را وارد کنید؛ مانند کوثر یا 4:159." });
      let database;
      try { database = await readResearchJson("hadith.json"); }
      catch { return res.status(503).json({ error: "بانک روایات نورالقرآن در دسترس نیست." }); }
      const records = (database.records || []).filter(item => {
        if (referenceMatch) return reportCoversVerse({ verse: item.verse }, referenceMatch.surah, referenceMatch.ayah);
        const match = String(item.verse || "").match(/^(\d+):(\d+)(?:-(\d+))?/);
        return match && Number(match[1]) === requestedSurahNumber;
      });
      if (!records.length) return res.json({
        answer: requestedSurahNumber
          ? "در بانک داخلی فعلی برای این سوره روایتی ثبت نشده است. این به معنی نبود روایت در منابع نیست؛ بانک هنوز جامع نیست."
          : "در بانک داخلی فعلی برای این آیه روایتی ثبت نشده است. این به معنی نبود روایت در منابع نیست؛ منابع هنوز به‌طور کامل بررسی نشده‌اند.",
        status: "not_reviewed", records: [], sourceCount: 0, reference
      });
      return res.json({
        answer: records.map((item, index) =>
          (index + 1) + ") " + (item.summary || "خلاصه ثبت نشده") +
          "\nمنبع: " + (item.sourceBook || "نامشخص") + "؛ " + (item.sourceLocator || "نشانی دقیق ثبت نشده") +
          "\nطریق: " + (item.narratorChain || "ثبت نشده") +
          "\nوضعیت سند: " + (item.chainStatus || "بررسی نشده") +
          "\nیادداشت: " + (item.researchNote || "")
        ).join("\n\n"),
        status: "reported_needs_verification", records, sourceCount: records.length, reference,
        caution: "نقل در تفسیر به‌تنهایی به معنای صحت سند یا شأن نزول تاریخی نیست."
      });
    }

    if (type === "scholars") {
      if (!referenceMatch && !requestedSurahNumber) {
        return res.status(400).json({ error: "نام سوره یا نشانی آیه را وارد کنید؛ مانند کوثر یا 4:159." });
      }
      if (requestedSurahNumber) {
        const sourceTexts = {};
        for (const [key, title] of Object.entries({ mizan: "المیزان", nemuneh: "تفسیر نمونه", noor: "تفسیر نور" })) {
          const verses = getTafsirSurahTexts(key, requestedSurahNumber);
          if (verses && verses.length) sourceTexts[title] = verses.map(item => "آیه " + item.ayah + "\n" + item.text).join("\n\n");
        }
        const answer = Object.keys(sourceTexts).length
          ? "متن‌های تفسیری موجود در بانک داخلی برای سوره شماره " + requestedSurahNumber + " بازیابی شد."
          : "برای این سوره در حال حاضر متن تفسیری از بانک‌های داخلی بازیابی نشد؛ بنابراین دیدگاهی به مفسری نسبت داده نمی‌شود.";
        return res.json({ answer, sourceTexts, status: Object.keys(sourceTexts).length ? "source_texts_found" : "no_source_text" });
      }
      const retrieved = getAvailableTafsirTexts(referenceMatch.surah, referenceMatch.ayah);
      if (Object.keys(retrieved).length === 0) {
        return res.json({
          answer: "برای این آیه متنی از بانک‌های داخلی المیزان، نمونه و نور بازیابی نشد؛ بنابراین دیدگاهی به مفسری نسبت داده نمی‌شود.",
          status: "no_source_text", sources: [], sourceTexts: {}
        });
      }
      const sourceText = Object.entries(retrieved).map(([name, text]) =>
        "===== متن بازیابی‌شده از " + name + " =====\n" + text
      ).join("\n\n");
      const researchInstructions = `
تو دستیار مقایسه دیدگاه مفسران در نورالقرآن هستی.
فقط بر اساس متن‌های واقعیِ ارائه‌شده در ورودی مقایسه کن.
برای هر منبع، محور تفسیر، نکات برجسته و استدلالی را که واقعاً در متن آمده توضیح بده.
شباهت‌ها و تفاوت‌ها را جدا کن. هیچ دیدگاه، نقل‌قول، جلد یا صفحه‌ای را از حافظه نساز.
اگر متن یک منبع در ورودی نیست، درباره آن منبع اظهار نظر اختصاصی نکن.
پاسخ را فارسی بنویس و محدودیت داده‌ها را روشن کن.
`;
      const researchInput = "آیه مورد بررسی: " + reference +
        "\nپرسش تکمیلی: " + (question || "مقایسه دیدگاه‌های بازیابی‌شده") +
        "\n\n" + sourceText;
      let answer = "متن منابع داخلی بازیابی شد. متن هر تفسیر در ادامه جداگانه نمایش داده می‌شود.";
      let analysisStatus = "unavailable";
      if (apiKey) {
        try {
          answer = await askGroq({ apiKey, model, instructions: researchInstructions, input: researchInput });
          analysisStatus = "completed";
        } catch (error) {
          answer += "\n\nتحلیل خودکار فعلاً در دسترس نیست (" + String(error.message || error).slice(0, 240) + "). متن منابع در ادامه نمایش داده شده است.";
        }
      } else {
        answer += "\n\nکلید هوش مصنوعی تنظیم نشده است؛ تحلیل خودکار اجرا نشد، اما متن منابع در ادامه قابل مطالعه است.";
      }
      return res.json({
        answer, status: "retrieved_from_tafsir", analysisStatus,
        sources: Object.keys(retrieved), sourceTexts: retrieved
      });
    }

    if (!apiKey) {
      return res.status(503).json({ error: "اتصال هوش مصنوعی هنوز تنظیم نشده است." });
    }

    const instructions = `
تو دستیار پژوهشی دانشنامه نورالقرآن با رویکرد منابع شیعه هستی.
به فارسی دقیق، روشن و بی‌طرف پاسخ بده.
موضوع این درخواست: ${topics[type]}.
اصول الزامی:
- هرگز آیه، حدیث، شأن نزول، نام کتاب، نام راوی، شماره جلد یا صفحه جعل نکن.
- میان گزارش تاریخی، روایت حدیثی، نظر مفسر و تحلیل خودت تفاوت روشن بگذار.
- اگر از حافظه دانشی خود گزارشی می‌آوری اما مأخذ دقیق و قابل اطمینان نداری، آن را قطعی معرفی نکن و صریحاً بگو نیازمند بررسی در منبع اصلی است.
- در روایات، اعتبار سند را بدون اطلاعات رجالی و منبع دقیق تأیید نکن؛ صرف نقل شدن را معادل صحت ندان.
- در شأن نزول، گزارش‌های مختلف و اختلاف نقل‌ها را جداگانه توضیح بده و شأن نزول را با تطبیق یا جَری خلط نکن.
- در مقایسه علما، فقط دیدگاه‌های شناخته‌شده و قابل انتساب را با احتیاط گزارش کن؛ اگر اطمینان نداری نام شخص را به دیدگاه نسبت نده.
- در تحلیل موضوعی، آیات مرتبط را فقط در صورت اطمینان به شماره و متن معرفی کن؛ در غیر این صورت ارجاع دقیق نساز.
- اگر اطلاعات کافی نیست، محدودیت را بیان کن و مسیر مراجعه به منابع اولیه را پیشنهاد بده.
ساختار پاسخ:
۱) خلاصه پاسخ
۲) بررسی تفصیلی متناسب با موضوع
۳) منابع و میزان اطمینان به هر گزارش (بدون ساختن ارجاع)
۴) اختلاف‌ها و نکات نیازمند تحقیق بیشتر
۵) جمع‌بندی.
این پاسخ ابزار راهنمای پژوهش است و نباید به‌عنوان تحقیق سندشناختی نهایی معرفی شود.
`;

    const input = "آیه یا موضوع: " + reference +
      "\nپرسش تکمیلی: " + (question || "لطفاً موضوع را به‌صورت جامع بررسی کن.") +
      "\nلطفاً تمرکز را بر منابع و دیدگاه‌های شیعه قرار بده.";

    const answer = await askGroq({ apiKey, model, instructions, input });
    if (!answer) return res.status(502).json({ error: "پاسخ معتبری از هوش مصنوعی دریافت نشد." });
    res.json({ answer });
  } catch (error) {
    return aiErrorResponse(res, error, "Research error");
  }
});


// Route proxy: keep routing requests same-origin so mobile browsers do not depend on
// third-party CORS behavior. Validate inputs and bound upstream time.
app.post("/api/navigation/ai-advice", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const candidates = Array.isArray(req.body?.candidates) ? req.body.candidates.slice(0, 3) : [];
  if (!candidates.length || candidates.some(item => !Number.isFinite(Number(item.minutes)) || !Number.isFinite(Number(item.kilometers)))) {
    return res.status(400).json({ error: "اطلاعات مقایسه مسیرها معتبر نیست." });
  }
  const apiKey = process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY;
  const model = process.env.GROQ_MODEL || (process.env.GROQ_API_KEY ? "llama-3.3-70b-versatile" : (process.env.OPENROUTER_MODEL || "openai/gpt-oss-20b"));
  if (!apiKey) return res.status(503).json({ error: "هوش مصنوعی سرور برای تحلیل مسیر تنظیم نشده است." });
  const safeCandidates = candidates.map((item, index) => ({
    index,
    minutes: Math.max(0, Math.min(100000, Number(item.minutes))),
    kilometers: Math.max(0, Math.min(100000, Number(item.kilometers))),
    verifiedReports: (Array.isArray(item.verifiedReports) ? item.verifiedReports : []).slice(0, 30).map(report => ({
      type: String(report.type || "unknown").slice(0, 30),
      label: String(report.label || "").slice(0, 100),
      ageMinutes: Math.max(0, Math.min(100000, Number(report.ageMinutes) || 0))
    }))
  }));
  const instructions = "تو دستیار تحلیل مسیر نور هستی. فقط داده‌های ارائه‌شده را تحلیل کن؛ هرگز ترافیک زنده، آب‌وهوا، کیفیت آسفالت، دوربین یا حادثه‌ای را که در ورودی نیست ادعا نکن. گزارش‌ها مردمی و فقط در صورت تأیید ثبت شده‌اند، اما همچنان ممکن است ناقص باشند. ایمنی را بر کوتاهی جزئی مسیر مقدم بدان. خروجی فقط JSON معتبر با کلیدهای recommendedIndex (عدد صفرمبنا)، advice (متن فارسی کوتاه با توضیح مقایسه و محدودیت داده‌ها)، confidence (low|medium|high) باشد. اگر تفاوت معناداری نیست، مسیر کم‌خطرتر و سپس سریع‌تر را پیشنهاد کن.";
  try {
    const answer = await askGroq({ apiKey, model, instructions, input: JSON.stringify({ mode: String(req.body?.mode || "auto"), candidates: safeCandidates }) });
    const raw = String(answer || "").replace(/^`{3}(?:json)?/i, "").replace(/`{3}$/i, "").trim();
    const parsed = JSON.parse(raw);
    const recommendedIndex = Math.max(0, Math.min(candidates.length - 1, Math.trunc(Number(parsed.recommendedIndex) || 0)));
    return res.json({ recommendedIndex, advice: String(parsed.advice || "مقایسه بر اساس داده‌های موجود انجام شد.").slice(0, 1800), confidence: ["low","medium","high"].includes(parsed.confidence) ? parsed.confidence : "low" });
  } catch (error) {
    return aiErrorResponse(res, error, "Navigation AI advice error");
  }
});

app.post("/api/navigation/route", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const locations = Array.isArray(body.locations) ? body.locations : [];
  const validPoint = point => point && Number.isFinite(Number(point.lat)) &&
    Number.isFinite(Number(point.lon)) && Math.abs(Number(point.lat)) <= 90 &&
    Math.abs(Number(point.lon)) <= 180;
  const costing = ["auto", "pedestrian", "bicycle"].includes(String(body.costing))
    ? String(body.costing) : "auto";
  if (locations.length !== 2 || !locations.every(validPoint)) {
    return res.status(400).json({ error: "مبدأ و مقصد معتبر برای محاسبه مسیر لازم است." });
  }
  const payload = {
    locations: locations.map(point => ({ lat: Number(point.lat), lon: Number(point.lon) })),
    costing,
    units: "kilometers",
    language: "en-US",
    alternates: 2
  };
  try {
    const upstream = await fetch("https://valhalla1.openstreetmap.de/route", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error("Navigation route provider returned HTTP", upstream.status);
      return res.status(502).json({ error: "سرویس محاسبه مسیر موقتاً پاسخ‌گو نیست؛ کمی بعد دوباره تلاش کنید." });
    }
    if (!data.trip?.legs?.[0]?.shape) {
      return res.status(422).json({ error: "برای این مبدأ و مقصد مسیر قابل استفاده‌ای پیدا نشد." });
    }
    return res.json(data);
  } catch (error) {
    console.error("Navigation route provider unavailable:", error.message);
    return res.status(503).json({
      error: "ارتباط با موتور مسیریابی برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید."
    });
  }
});

let nextNominatimRequestAt = 0;
let nominatimQueue = Promise.resolve();
function isIranCoordinate(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 24 && lat <= 40 && lon >= 44 && lon <= 64;
}
function formatIranAddress(parts, fallback = "") {
  const ordered = [
    parts?.name, parts?.house_number, parts?.road, parts?.pedestrian,
    parts?.neighbourhood, parts?.suburb, parts?.quarter, parts?.city,
    parts?.town, parts?.village, parts?.county, parts?.state
  ].filter(Boolean);
  const unique = [...new Set(ordered.map(value => String(value).trim()).filter(Boolean))];
  return unique.length ? unique.join("، ") : String(fallback || "");
}
async function searchNominatim(query) {
  const run = async () => {
    const wait = Math.max(0, nextNominatimRequestAt - Date.now());
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    nextNominatimRequestAt = Date.now() + 1100;
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "10");
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0 (navigation geocoding)" },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("Nominatim HTTP " + response.status);
    const results = await response.json();
    return (Array.isArray(results) ? results : []).map(item => {
      const lat = Number(item.lat), lon = Number(item.lon);
      return {
        lat, lon,
        name: formatIranAddress({ name: item.name, ...item.address }, item.display_name),
        display_name: item.display_name || "",
        countrycode: String(item.address?.country_code || "").toLowerCase()
      };
    }).filter(item => Number.isFinite(item.lat) && Number.isFinite(item.lon) && Math.abs(item.lat) <= 90 && Math.abs(item.lon) <= 180);
  };
  const task = nominatimQueue.then(run, run);
  nominatimQueue = task.then(() => undefined, () => undefined);
  return task;
}
app.get("/api/navigation/geocode", async (req, res) => {
  res.set("Cache-Control", "public, max-age=900, stale-while-revalidate=3600");
  const query = String(req.query.q || "").trim();
  const biasLat = Number(req.query.lat), biasLon = Number(req.query.lon);
  const hasBias = Number.isFinite(biasLat) && Number.isFinite(biasLon) && Math.abs(biasLat) <= 90 && Math.abs(biasLon) <= 180;
  if (!query || query.length > 160) return res.status(400).json({ error: "نام مکان باید بین ۱ تا ۱۶۰ نویسه باشد." });
  const coordinate = query.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,، ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coordinate) {
    const lat = Number(coordinate[1]), lon = Number(coordinate[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return res.json({ results: [{ lat, lon, name: query, display_name: query, countrycode: "" }], provider: "coordinates" });
  }

  const collected = [], failures = [];
  // Query both Iran-biased and unqualified names. Returning after the first
  // non-empty response hid same-name places from other Iranian cities.
  for (const term of [...new Set([query + ", Iran", query])]) {
    try {
      const url = new URL("https://photon.komoot.io/api/");
      url.searchParams.set("q", term);
      url.searchParams.set("lang", "fa");
      url.searchParams.set("limit", "20");
      if (hasBias) {
        url.searchParams.set("lat", String(biasLat));
        url.searchParams.set("lon", String(biasLon));
        url.searchParams.set("zoom", String(Math.max(5, Math.min(18, Number(req.query.zoom) || 13))));
      }
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0" },
        signal: AbortSignal.timeout(9000)
      });
      if (!response.ok) throw new Error("Photon HTTP " + response.status);
      const data = await response.json();
      for (const feature of data.features || []) {
        const properties = feature.properties || {};
        const lat = Number(feature.geometry?.coordinates?.[1]);
        const lon = Number(feature.geometry?.coordinates?.[0]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        const locality = [properties.city, properties.town, properties.village, properties.county].filter(Boolean)[0] || "";
        const region = properties.state || properties.county || "";
        const country = properties.country || (String(properties.countrycode || "").toLowerCase() === "ir" ? "ایران" : "");
        const context = [locality, region, country].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join("، ");
        collected.push({
          lat, lon, name: properties.name || query,
          display_name: [properties.name, properties.street, properties.district, properties.suburb, locality, region, country]
            .filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join("، "),
          context, city: locality, region, country,
          category: [properties.type, properties.osm_value].filter(Boolean).join(" / "),
          countrycode: String(properties.countrycode || "").toLowerCase(),
          osm_type: properties.osm_type || "", osm_id: properties.osm_id || ""
        });
      }
    } catch (error) { failures.push(error); }
  }

  const dedupe = items => {
    const seen = new Set(), output = [];
    for (const item of items) {
      const identity = item.osm_type && item.osm_id
        ? item.osm_type + ":" + item.osm_id
        : Number(item.lat).toFixed(5) + "," + Number(item.lon).toFixed(5) + "|" + String(item.name || "").toLowerCase();
      if (!seen.has(identity)) { seen.add(identity); output.push(item); }
    }
    return output;
  };
  let results = dedupe(collected);
  if (!results.length) {
    try {
      const fallback = await searchNominatim(query);
      results = dedupe(fallback.map(item => ({
        ...item, context: [item.city, item.county, item.state].filter(Boolean).join("، "),
        country: item.country || "", region: item.state || "", category: item.type || ""
      })));
    } catch (error) { failures.push(error); }
  }
  if (results.length) return res.json({ results: results.slice(0, 30), provider: collected.length ? "photon" : "nominatim" });
  if (failures.length) {
    console.error("Navigation geocoding unavailable:", failures.map(error => error.message).join(" | "));
    return res.status(503).json({ error: "سرویس‌های جست‌وجوی مکان موقتاً پاسخ نمی‌دهند. کمی بعد دوباره تلاش کنید یا مختصات را به شکل 35.7,51.4 وارد کنید." });
  }
  return res.status(404).json({ error: "مکان پیدا نشد؛ نام شهر، محله یا نشانی را دقیق‌تر وارد کنید." });
});
function startServer() {
  app.listen(PORT, () => {
    console.log("Noor Al-Quran server running on port " + PORT + "; persistent storage: " + DATA_ROOT);
    initializeTafsirBanks().catch(error => console.error("Tafsir initialization error:", error));
    if (process.env.ENABLE_PRIMARY_HADITH_IMPORT !== "false") {
      runPrimaryHadithImport(DATA_ROOT).then(status => {
        console.log("Primary hadith library import status: " + JSON.stringify(status));
      }).catch(error => {
        console.error("Primary hadith library import failed:", error.message);
      });
    }
  });
}
initializePersistentStorage().then(startServer).catch(error => {
  // A disk mount problem must not take down the Quran search and reading application.
  console.error("Persistent storage unavailable; starting app without persistent storage:", error);
  startServer();
});

// نسخه اصلاح‌شده تحلیل تطبیقی: ورود متن تفاسیر اختیاری است.

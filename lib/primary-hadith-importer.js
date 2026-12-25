const fs = require("node:fs/promises");
const path = require("node:path");

const BASE_URL = "https://raw.githubusercontent.com/narmafraz/ThaqalaynData/master";
const SOURCE_REPOSITORY = "https://github.com/narmafraz/ThaqalaynData";
const SOURCE_VERSION = "thaqalayndata-v2";
const BOOKS = [
  { id: "al-kafi", name: "الکافی", author: "شیخ کلینی", expected: 15366 },
  { id: "man-la-yahduruhu-al-faqih", name: "من لا یحضره الفقیه", author: "شیخ صدوق", expected: 6382 },
  { id: "tahdhib-al-ahkam", name: "تهذیب الأحکام", author: "شیخ طوسی", expected: 13201 },
  { id: "al-istibsar", name: "الاستبصار", author: "شیخ طوسی", expected: 4220 }
];

const state = {
  status: "idle",
  source: SOURCE_REPOSITORY,
  sourceVersion: SOURCE_VERSION,
  startedAt: null,
  updatedAt: null,
  currentBook: null,
  completedBooks: [],
  books: {},
  totalRecords: 0,
  error: null
};

let importPromise = null;
let activeRequests = 0;
const requestQueue = [];
const MAX_REQUESTS = 8;

async function acquireRequestSlot() {
  if (activeRequests < MAX_REQUESTS) {
    activeRequests++;
    return;
  }
  await new Promise(resolve => requestQueue.push(resolve));
  activeRequests++;
}
function releaseRequestSlot() {
  activeRequests--;
  const next = requestQueue.shift();
  if (next) next();
}
async function fetchJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    await acquireRequestSlot();
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "NoorAlQuran/1.0 (research library)" },
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) {
        if ((response.status === 429 || response.status >= 500) && attempt < 4) {
          lastError = new Error("منبع داده پاسخ HTTP " + response.status + " داد: " + url);
        } else {
          throw new Error("منبع داده پاسخ HTTP " + response.status + " داد: " + url);
        }
      } else {
        return await response.json();
      }
    } catch (error) {
      lastError = error;
      if (attempt === 4 || !(error.name === "TimeoutError" || error.name === "TypeError")) throw error;
    } finally {
      releaseRequestSlot();
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 1200));
  }
  throw lastError || new Error("دریافت داده ناموفق بود: " + url);
}
function apiUrlFromPath(apiPath) {
  const relativePath = String(apiPath || "").replace(/^\/+/, "").replace(/:/g, "/");
  return BASE_URL + "/" + relativePath + ".json";
}
function cleanText(value) {
  if (Array.isArray(value)) return value.map(cleanText).filter(Boolean).join("\n").trim();
  if (value && typeof value === "object") {
    for (const key of ["fa", "fa_ir", "persian", "farsi", "title", "name", "text", "ar", "en"]) {
      if (value[key]) { const selected = cleanText(value[key]); if (selected) return selected; }
    }
    return Object.values(value).map(cleanText).filter(Boolean).join(" ").trim();
  }
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}
function normalizeHadith(wrapper, context, book) {
  const outer = wrapper && wrapper.data ? wrapper.data : wrapper || {};
  const verse = outer.verse || outer;
  const aiChunks = verse.ai && Array.isArray(verse.ai.chunks)
    ? verse.ai.chunks.map(chunk => chunk.arabic_text || "").filter(Boolean)
    : [];
  const arabicText = cleanText(verse.text) || aiChunks.join("\n").trim();
  if (!arabicText) return null;
  const pathValue = verse.path || outer.path || context.path || "";
  const translations = verse.translations && typeof verse.translations === "object"
    ? verse.translations
    : {};
  const chain = verse.narrator_chain || verse.isnad_matn?.narrators || null;
  const relationRefs = verse.relations || outer.relations || {};
  return {
    id: book.id + ":" + (pathValue.split(":").slice(1).join(":") || String(verse.index || verse.local_index || "")),
    sourceId: book.id,
    sourceBook: book.name,
    author: book.author,
    volume: context.volume || null,
    chapterPath: outer.chapter_path || context.chapterPath || null,
    chapterTitle: cleanText(outer.chapter_title || context.chapterTitle) || null,
    localNumber: Number(verse.local_index || verse.index || 0) || null,
    globalIndex: Number(verse.index || 0) || null,
    path: pathValue || null,
    arabicText,
    translations,
    narratorChain: chain,
    relations: relationRefs,
    relatedQuran: Array.isArray(verse.related_quran) ? verse.related_quran : [],
    gradings: Array.isArray(verse.gradings) ? verse.gradings : [],
    topics: Array.isArray(verse.topics) ? verse.topics : [],
    tags: Array.isArray(verse.tags) ? verse.tags : [],
    contentType: verse.content_type || verse.part_type || "Hadith",
    sourceUrl: verse.source_url || outer.source_url || null,
    attribution: "متن دیجیتال منبع؛ نیازمند مقابله با چاپ معتبر و ارزیابی مستقل سند"
  };
}
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}
function updateProgress(extra = {}) {
  state.updatedAt = new Date().toISOString();
  Object.assign(state, extra);
}
async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + ".tmp";
  await fs.writeFile(temp, JSON.stringify(value), "utf8");
  await fs.rename(temp, file);
}
async function importBook(book, root, progressFile) {
  const target = path.join(root, book.id + ".json");
  const partialFile = path.join(root, book.id + ".partial.json");
  try {
    const saved = JSON.parse(await fs.readFile(target, "utf8"));
    if (saved.sourceVersion === SOURCE_VERSION && Array.isArray(saved.records) && saved.records.length) {
      state.books[book.id] = { status: "ready", records: saved.records.length, expected: book.expected, file: book.id + ".json" };
      state.completedBooks = BOOKS.filter(item => state.books[item.id]?.status === "ready").map(item => item.id);
      state.totalRecords = BOOKS.reduce((sum, item) => sum + (state.books[item.id]?.records || 0), 0);
      return saved.records.length;
    }
  } catch (_) {}

  const manifest = await fetchJson(BASE_URL + "/books/" + book.id + ".json");
  let records = [];
  const seen = new Set();
  try {
    const partial = JSON.parse(await fs.readFile(partialFile, "utf8"));
    if (partial.sourceVersion === SOURCE_VERSION && Array.isArray(partial.records)) {
      records = partial.records;
      for (const item of records) if (item.id) seen.add(item.id);
      console.log("Resuming " + book.id + " from " + records.length + " saved records.");
    }
  } catch (_) {}
  let lastCheckpoint = records.length;
  let checkpointQueue = Promise.resolve();
  async function checkpointIfNeeded() {
    if (records.length - lastCheckpoint < 250) return;
    lastCheckpoint = records.length;
    checkpointQueue = checkpointQueue.then(async () => {
      state.books[book.id] = { status: "downloading", records: records.length, expected: book.expected };
      const otherBookRecords = BOOKS.filter(item => item.id !== book.id)
        .reduce((sum, item) => sum + (state.books[item.id]?.records || 0), 0);
      updateProgress({ totalRecords: otherBookRecords + records.length });
      await writeJsonAtomic(progressFile, state);
      await writeJsonAtomic(partialFile, { sourceVersion: SOURCE_VERSION, records });
    });
    await checkpointQueue;
  }
  const context = { volume: null, chapterPath: null, chapterTitle: null };

  async function visit(apiPath, inherited, metadata = {}) {
    // Some catalog entries are editorial headings with zero hadiths and no JSON file.
    // Skip these metadata-only chapters instead of aborting the whole book import on HTTP 404.
    if (metadata.part_type === "Chapter" && Number(metadata.verse_count) === 0) return;
    if (typeof apiPath !== "string" || !apiPath.trim()) {
      console.warn("Skipping source chapter with missing path in " + book.id);
      return;
    }
    const node = await fetchJson(apiUrlFromPath(apiPath));
    const data = node && node.data ? node.data : node || {};
    const kind = node.kind || "";
    const nextContext = {
      volume: data.part_type === "Volume" ? Number(data.local_index || data.index) : inherited.volume,
      chapterPath: data.path || inherited.chapterPath,
      chapterTitle: cleanText(data.titles?.fa || data.titles?.ar || data.titles?.en || data.title) || inherited.chapterTitle
    };

    const children = Array.isArray(data.chapters) ? data.chapters : [];
    if (children.length) {
      await mapLimit(children.filter(child => child && typeof child.path === "string" && child.path.trim()), 4, child => visit(child.path, nextContext, child));
      await checkpointIfNeeded();
      return;
    }

    const refs = Array.isArray(data.verse_refs) ? data.verse_refs : [];
    if (refs.length) {
      await mapLimit(refs.filter(ref => ref && typeof ref.path === "string" && ref.path.trim()), 8, async ref => {
        const expectedId = book.id + ":" + String(ref.path || "").split(":").slice(1).join(":");
        if (seen.has(expectedId)) return;
        const detail = await fetchJson(apiUrlFromPath(ref.path));
        const record = normalizeHadith(detail, nextContext, book);
        if (record && !seen.has(record.id)) {
          seen.add(record.id);
          records.push(record);
        }
      });
      await checkpointIfNeeded();
      return;
    }

    if (kind === "verse_detail" || data.verse || data.text || data.ai) {
      const record = normalizeHadith(node, nextContext, book);
      if (record && !seen.has(record.id)) {
        seen.add(record.id);
        records.push(record);
      }
    }
    await checkpointIfNeeded();
  }

  const rootChildren = manifest.data?.chapters || [];
  await mapLimit(rootChildren, 4, child => visit(child.path, context));
  if (!records.length) throw new Error("هیچ متن روایی از منبع دریافت نشد؛ ساختار پاسخ تغییر کرده یا داده در دسترس نیست.");

  const output = {
    title: book.name,
    author: book.author,
    source: SOURCE_REPOSITORY,
    sourceName: "Thaqalayn Project",
    sourceNotice: "داده‌ها برای استفاده آموزشی و پژوهشی ارائه شده‌اند؛ هنگام بازنشر باید نام Thaqalayn Project ذکر شود.",
    sourceVersion: SOURCE_VERSION,
    importedAt: new Date().toISOString(),
    expectedCatalogCount: book.expected,
    importedRecords: records.length,
    countNote: "عدد فهرست منبع معیار شمارش مدخل‌هاست؛ تعداد رکوردهای دریافت‌شده جداگانه گزارش می‌شود.",
    records
  };
  await writeJsonAtomic(target, output);
  await fs.unlink(partialFile).catch(() => {});
  state.books[book.id] = { status: "ready", records: records.length, expected: book.expected, file: book.id + ".json" };
  state.completedBooks = BOOKS.filter(item => state.books[item.id]?.status === "ready").map(item => item.id);
  state.totalRecords = BOOKS.reduce((sum, item) => sum + (state.books[item.id]?.records || 0), 0);
  updateProgress();
  await writeJsonAtomic(progressFile, state);
  return records.length;
}

async function runPrimaryHadithImport(dataRoot) {
  if (importPromise) return importPromise;
  importPromise = (async () => {
    const root = path.join(dataRoot, "banks", "hadith-primary");
    const progressFile = path.join(root, "status.json");
    await fs.mkdir(root, { recursive: true });
    try {
      const old = JSON.parse(await fs.readFile(progressFile, "utf8"));
      if (old && old.sourceVersion === SOURCE_VERSION) Object.assign(state, old);
    } catch (_) {}
    if (state.completedBooks?.length === BOOKS.length) {
      state.status = "ready";
      return getPrimaryHadithStatus();
    }
    state.status = "downloading";
    state.startedAt = state.startedAt || new Date().toISOString();
    state.error = null;
    updateProgress();
    await writeJsonAtomic(progressFile, state);
    for (const book of BOOKS) {
      if (state.books[book.id]?.status === "ready") continue;
      state.currentBook = book.id;
      updateProgress();
      await writeJsonAtomic(progressFile, state);
      try {
        await importBook(book, root, progressFile);
      } catch (error) {
        state.books[book.id] = { status: "error", records: state.books[book.id]?.records || 0, expected: book.expected, error: error.message };
        state.error = book.id + ": " + error.message;
        state.status = "partial";
        updateProgress();
        await writeJsonAtomic(progressFile, state);
        break;
      }
    }
    state.currentBook = null;
    state.status = state.completedBooks.length === BOOKS.length ? "ready" : "partial";
    updateProgress();
    await writeJsonAtomic(progressFile, state);
    return getPrimaryHadithStatus();
  })().finally(() => { importPromise = null; });
  return importPromise;
}

const loadedBookCache = new Map();
function normalizeVerseReference(value) {
  const match = String(value || "").match(/(\d{1,3})[:/](\d{1,3})/);
  return match ? Number(match[1]) + ":" + Number(match[2]) : null;
}
function relationMatchesReference(record, reference) {
  for (const [relation, paths] of Object.entries(record.relations || {})) {
    for (const item of Array.isArray(paths) ? paths : []) {
      const match = String(item).match(/quran[:/](\d{1,3})[:/](\d{1,3})/);
      if (match && Number(match[1]) + ":" + Number(match[2]) === reference) return relation;
    }
  }
  for (const item of record.relatedQuran || []) {
    if (normalizeVerseReference(item.ref) === reference) return item.relationship || "related_quran";
  }
  return null;
}
async function loadBookRecords(dataRoot, book) {
  const file = path.join(dataRoot, "banks", "hadith-primary", book.id + ".json");
  try {
    const stat = await fs.stat(file);
    const cached = loadedBookCache.get(book.id);
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.records;
    const parsed = JSON.parse(await fs.readFile(file, "utf8"));
    const records = Array.isArray(parsed.records) ? parsed.records : [];
    loadedBookCache.set(book.id, { mtimeMs: stat.mtimeMs, records });
    return records;
  } catch (_) {
    return [];
  }
}
async function getPrimaryHadithForVerse(dataRoot, verseReference) {
  const reference = normalizeVerseReference(verseReference);
  if (!reference) return [];
  const matches = [];
  for (const book of BOOKS) {
    const records = await loadBookRecords(dataRoot, book);
    for (const record of records) {
      const relation = relationMatchesReference(record, reference);
      if (!relation) continue;
      const chain = record.narratorChain;
      const chainText = typeof chain === "string" ? chain :
        Array.isArray(chain?.parts) ? chain.parts.map(part => part.text || "").filter(Boolean).join("، ") :
        Array.isArray(chain) ? chain.map(part => typeof part === "string" ? part : part.text || "").filter(Boolean).join("، ") : "";
      matches.push({
        id: record.id,
        verse: reference,
        category: "primary_hadith",
        imam: "در متن دیجیتال به‌صورت ساختاریافته مشخص نشده",
        summary: record.arabicText,
        arabicText: record.arabicText,
        translations: record.translations,
        sourceBook: record.sourceBook,
        sourceLocator: [record.volume ? "جلد " + record.volume : "", record.chapterTitle || "", record.path || ""].filter(Boolean).join("، "),
        narratorChain: chainText || "در داده دریافت‌شده مشخص نشده",
        chainStatus: "این بانک ارزیابی رجالی مستقل یا تصحیح سند ارائه نمی‌کند.",
        sourceUrl: record.sourceUrl,
        researchNote: "نوع پیوند آیه در داده منبع: " + relation + "؛ پیوند موضوعی لزوماً به معنای نقل مستقیم آیه در متن روایت نیست.",
        verificationStatus: "needs_verification"
      });
    }
  }
  return matches;
}

function getPrimaryHadithStatus() {
  return {
    status: state.status,
    source: state.source,
    sourceVersion: state.sourceVersion,
    startedAt: state.startedAt,
    updatedAt: state.updatedAt,
    currentBook: state.currentBook,
    completedBooks: state.completedBooks || [],
    books: state.books,
    totalRecords: state.totalRecords || 0,
    error: state.error,
    note: "متن منبع دیجیتال است؛ وجود رکورد به‌معنی تصحیح سند یا مقابله با چاپ نیست."
  };
}
module.exports = { BOOKS, runPrimaryHadithImport, getPrimaryHadithStatus, getPrimaryHadithForVerse };


const express = require("express");
const path = require("path");
const fs = require("fs/promises");
const fsSync = require("fs");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const tar = require("tar");
const DATA_ROOT = process.env.DATA_DIR || "/data";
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
  const { XzReadableStream } = await import("xz-decompress");
  const input = Readable.toWeb(fsSync.createReadStream(archivePath));
  const decoded = Readable.fromWeb(new XzReadableStream(input));
  const tarPath = archivePath.replace(/\\.xz$/i, ".tar");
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
      tafsirBankState[key] = { status: "ready", files: files.map(file => path.basename(file)), schemas };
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
  try { await fs.access(target); }
  catch { try { await fs.copyFile(source, target); } catch (error) { console.error("Could not initialize asbab bank:", error.message); } }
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

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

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


async function askGroq({ apiKey, model, instructions, input }) {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: input }
      ],
      temperature: 0.2,
      stream: false
    })
  });

  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error("Groq returned a non-JSON response (HTTP " + response.status + ").");
  }

  if (!response.ok) {
    const message = data.error?.message || data.message || "Unknown provider error";
    console.error("Groq HTTP", response.status, message);
    throw new Error("Groq HTTP " + response.status + ": " + message);
  }

  const answer = data.choices?.[0]?.message?.content;
  if (typeof answer === "string" && answer.trim()) return answer.trim();
  if (Array.isArray(answer)) {
    const text = answer.map(part => part.text || "").join("\n").trim();
    if (text) return text;
  }
  throw new Error("Groq response did not contain assistant text.");
}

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

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    app: "Noor Al-Quran",
    message: "سرور نورالقرآن فعال است."
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    const model = process.env.GROQ_MODEL || "openai/gpt-oss-20b";

    if (!apiKey) {
      return res.status(503).json({
        error: "اتصال هوش مصنوعی هنوز تنظیم نشده است."
      });
    }

    const question = String(req.body.question || "").trim();
    const verse = String(req.body.verse || "").trim();

    if (!question || question.length > 4000) {
      return res.status(400).json({
        error: "لطفاً پرسش معتبر و حداکثر ۴۰۰۰ کاراکتری وارد کنید."
      });
    }

    const instructions = `
تو دستیار پژوهشی دانشنامه هوشمند نورالقرآن هستی.
به زبان فارسی و با احترام پاسخ بده.
در تحلیل آیات قرآن، میان متن قرآن، ترجمه، تفسیر و برداشت شخصی تفاوت بگذار.
دیدگاه شیعه و منابع معتبر اسلامی را در اولویت قرار بده.
هیچ آیه، حدیث، شأن نزول، نام کتاب یا شماره صفحه‌ای را جعل نکن.
اگر منبع دقیق در دسترس نیست، صریحاً بگو که نیاز به بررسی منبع دارد.
در اختلاف دیدگاه مفسران، دیدگاه‌ها را منصفانه مقایسه کن.
پاسخ‌ها روشن، مستند و قابل فهم باشند.
هوش مصنوعی را جایگزین قرآن‌پژوهی و مراجعه به منابع اصلی معرفی نکن.
`;

    const input = `
آیه یا موضوع مورد بررسی:
${verse || "مشخص نشده"}

پرسش کاربر:
${question}
`;

    const answer = await askGroq({ apiKey, model, instructions, input });

    if (!answer) {
      return res.status(502).json({
        error: "پاسخ معتبری از هوش مصنوعی دریافت نشد."
      });
    }

    res.json({ answer });

  } catch (error) {
    console.error("Chat error:", error);
    res.status(500).json({
      error: "خطای داخلی سرور رخ داد."
    });
  }
});


app.post("/api/compare", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    const model = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
    if (!apiKey) {
      return res.status(503).json({ error: "اتصال هوش مصنوعی هنوز تنظیم نشده است." });
    }

    const verse = String(req.body.verse || "").trim();
    const rawSources = req.body.sources && typeof req.body.sources === "object"
      ? req.body.sources : {};
    const allowed = ["المیزان", "تفسیر نمونه", "تفسیر نور", "مجمع‌البیان"];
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

    if (Object.keys(sources).length < 2) {
      return res.status(200).json({
        answer: "برای مقایسهٔ واقعی تفاسیر، متن دست‌کم دو منبع لازم است. در حال حاضر بانک داخلیِ متن تفاسیر هنوز به این بخش متصل نشده؛ بنابراین تحلیل تطبیقیِ مستند اجرا نمی‌شود تا دیدگاهی به مفسران نسبت داده نشود.\n\nگام بعدی: پس از اتصال بانک تفاسیر، متن آیه از منابع درون برنامه بازیابی خواهد شد و دیگر نیازی به واردکردن دستی متن نخواهد بود."
      });
    }

    const instructions = `
تو پژوهشگر کمکی نورالقرآن هستی. تمام پاسخ را فقط به زبان فارسی معیار بنویس؛ پاسخ عربی یا ترکیبی از عربی و فارسی قابل قبول نیست. اصطلاح عربی را فقط در صورت ضرورت کوتاه نقل کن و بلافاصله معنای فارسی آن را توضیح بده.
ساختار پاسخ را با عنوان‌های فارسی «دیدگاه هر منبع»، «شباهت‌ها»، «تفاوت‌ها» و «جمع‌بندی» تنظیم کن. اگر متن ورودی عربی است، آن را برای تحلیل بفهم اما نتیجه را فارسی بنویس.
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
    console.error("Comparison error:", error);
    res.status(500).json({ error: "خطای داخلی هنگام مقایسه تفاسیر رخ داد." });
  }
});

app.post("/api/research", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    const model = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
    if (!apiKey) {
      return res.status(503).json({ error: "اتصال هوش مصنوعی هنوز تنظیم نشده است." });
    }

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

    // Do not present model-generated text as a sourced hadith or a verified scholar quotation.
    // These branches remain unavailable until a citable source corpus is connected.
    if (type === "hadith") {
      return res.status(200).json({
        answer: "بانک مستند روایات هنوز به این بخش متصل نشده است. برای جلوگیری از نسبت‌دادن حدیثِ بدون مأخذ، فعلاً متن روایت یا سندی تولید نمی‌کنیم.\n\nوضعیت پژوهش: در انتظار اتصال منابع حدیثی قابل ارجاع.\nموضوع درخواست: " + reference + (question ? "\nپرسش شما: " + question : "")
      });
    }
    if (type === "scholars") {
      return res.status(200).json({
        answer: "بانک متن و ارجاعات دیدگاه مفسران هنوز به این بخش متصل نشده است. بنابراین فعلاً دیدگاهی را بدون متن منبع، جلد/صفحه یا شناسه قابل بررسی به مفسری نسبت نمی‌دهیم.\n\nوضعیت پژوهش: در انتظار اتصال متن‌های تفسیری و منابع قابل ارجاع.\nموضوع درخواست: " + reference + (question ? "\nپرسش شما: " + question : "")
      });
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
    console.error("Research error:", error);
    res.status(500).json({ error: "خطای داخلی هنگام پژوهش رخ داد." });
  }
});

function startServer() {
  app.listen(PORT, () => {
    console.log("Noor Al-Quran server running on port " + PORT + "; persistent storage: " + DATA_ROOT);
    initializeTafsirBanks().catch(error => console.error("Tafsir initialization error:", error));
  });
}
initializePersistentStorage().then(startServer).catch(error => {
  // A disk mount problem must not take down the Quran search and reading application.
  console.error("Persistent storage unavailable; starting app without persistent storage:", error);
  startServer();
});

// نسخه اصلاح‌شده تحلیل تطبیقی: ورود متن تفاسیر اختیاری است.

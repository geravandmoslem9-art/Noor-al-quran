
/* گزارش خطاهای جاوااسکریپت برای عیب‌یابی نورالقرآن */
(function () {
  function showScriptError(message) {
    var box = document.getElementById("noorScriptError");
    if (!box) {
      box = document.createElement("div");
      box.id = "noorScriptError";
      box.style.cssText = "position:fixed;z-index:99999;bottom:10px;left:10px;right:10px;background:#fff0f0;color:#8b1e1e;border:2px solid #c33;border-radius:10px;padding:12px;font:14px/1.8 Tahoma,sans-serif;direction:rtl;max-height:35vh;overflow:auto";
      document.body.appendChild(box);
    }
    box.textContent = "خطای اجرای نورالقرآن: " + String(message);
  }
  window.addEventListener("error", function (event) {
    showScriptError(event.message || "خطای نامشخص جاوااسکریپت");
  });
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason && event.reason.message ? event.reason.message : event.reason;
    showScriptError("خطای ارتباط یا اجرای درخواست: " + String(reason || "نامشخص"));
  });
})();
const API_BASE = "https://api.alquran.cloud/v1";

// شناسه تصادفی مرورگر برای تفکیک اطلاعات هر کاربر روی دیسک پایدار.
// این شناسه ورود امن یا جایگزین حساب کاربری نیست.
function getNoorClientId() {
  let id = localStorage.getItem("noorClientId");
  if (!id) {
    id = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
          const r = Math.random() * 16 | 0;
          return (c === "x" ? r : (r & 3 | 8)).toString(16);
        });
    localStorage.setItem("noorClientId", id);
  }
  return id;
}
async function saveNoorRecord(bucket, record) {
  try {
    const response = await fetch("/api/storage/" + encodeURIComponent(bucket), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Noor-Client": getNoorClientId() },
      body: JSON.stringify(record)
    });
    if (!response.ok) throw new Error("ذخیره‌سازی انجام نشد: " + response.status);
    return true;
  } catch (error) {
    console.warn("Noor persistent save failed:", error);
    return false;
  }
}
async function loadNoorRecords(bucket) {
  const response = await fetch("/api/storage/" + encodeURIComponent(bucket) + "?clientId=" + encodeURIComponent(getNoorClientId()));
  if (!response.ok) throw new Error("خواندن اطلاعات ذخیره‌شده ممکن نشد.");
  const data = await response.json();
  return Array.isArray(data.items) ? data.items : [];
}
function addPersonalVerseControls(card, verse, arabicElement, translationElement) {
  const reference = verse.surah.number + ":" + verse.numberInSurah;
  const bookmark = document.createElement("button");
  bookmark.type = "button";
  bookmark.className = "secondary";
  bookmark.style.marginTop = "8px";
  bookmark.textContent = "☆ نشان‌کردن آیه";
  bookmark.addEventListener("click", async function() {
    bookmark.disabled = true;
    const ok = await saveNoorRecord("bookmarks", {
      reference,
      surah: verse.surah.name,
      arabic: arabicElement.textContent,
      translation: translationElement.textContent
    });
    bookmark.textContent = ok ? "✓ آیه ذخیره شد" : "ذخیره ناموفق بود؛ دوباره تلاش کنید";
    bookmark.disabled = false;
  });
  card.appendChild(bookmark);

  const note = document.createElement("button");
  note.type = "button";
  note.className = "secondary";
  note.style.marginTop = "8px";
  note.textContent = "✎ افزودن یادداشت پژوهشی";
  note.addEventListener("click", async function() {
    const text = window.prompt("یادداشت خود را برای آیه " + reference + " بنویسید:");
    if (!text || !text.trim()) return;
    note.disabled = true;
    const ok = await saveNoorRecord("notes", { reference, text: text.trim().slice(0, 5000) });
    note.textContent = ok ? "✓ یادداشت ذخیره شد" : "ذخیره ناموفق بود؛ دوباره تلاش کنید";
    note.disabled = false;
  });
  card.appendChild(note);
}
async function refreshPersonalArchive() {
  const host = document.getElementById("personalArchive");
  if (!host) return;
  host.textContent = "در حال بارگذاری آرشیو شخصی...";
  try {
    const [history, bookmarks, notes] = await Promise.all([
      loadNoorRecords("history"), loadNoorRecords("bookmarks"), loadNoorRecords("notes")
    ]);
    host.replaceChildren();
    const groups = [
      ["تاریخچه جست‌وجو و پژوهش", history.slice(-20).reverse(), item => (item.kind || "جست‌وجو") + ": " + (item.query || item.reference || "")],
      ["آیات نشان‌شده", bookmarks.slice(-20).reverse(), item => item.reference + " — " + (item.translation || item.arabic || "")],
      ["یادداشت‌های پژوهشی", notes.slice(-20).reverse(), item => item.reference + " — " + item.text]
    ];
    groups.forEach(([heading, items, describe]) => {
      const section = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = heading + " (" + items.length + ")";
      section.appendChild(title);
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "هنوز موردی ذخیره نشده است.";
        section.appendChild(empty);
      } else {
        items.forEach(item => {
          const p = document.createElement("p");
          p.textContent = describe(item);
          section.appendChild(p);
        });
      }
      host.appendChild(section);
    });
  } catch (error) {
    host.textContent = "آرشیو فعلاً در دسترس نیست: " + error.message;
  }
}


async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("پاسخ سرویس معتبر نبود: " + response.status);
  }

  const data = await response.json();

  if (data.code !== 200 || !data.data) {
    throw new Error("اطلاعات دریافتی از سرویس کامل نیست.");
  }

  return data.data;
}

async function fetchAyah(globalNumber, edition) {
  return await fetchJson(
    API_BASE + "/ayah/" +
    encodeURIComponent(globalNumber) + "/" +
    encodeURIComponent(edition)
  );
}

async function runWithLimit(items, limit, task) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;

      try {
        results[index] = await task(items[index], index);
      } catch (error) {
        results[index] = null;
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) {
    workers.push(worker());
  }

  await Promise.all(workers);
  return results;
}

async function searchQuran() {
  const input = document.getElementById("quranSearch");
  const mode = document.getElementById("quranSearchMode").value;
  const result = document.getElementById("searchResult");
  const button = document.getElementById("quranSearchButton");
  const value = input.value.trim();

  if (!value) {
    result.textContent = "لطفاً یک واژه یا عبارت برای جست‌وجو وارد کنید.";
    return;
  }

  if (value.length > 80) {
    result.textContent = "عبارت جست‌وجو بیش از حد طولانی است.";
    return;
  }

  button.disabled = true;
  button.textContent = "در حال جست‌وجو...";
  result.textContent = "در حال بررسی متن قرآن کریم...";

  try {
    const edition = mode === "persian" ? "fa.makarem" : "quran-simple-clean";

    const searchUrl = API_BASE + "/search/" +
      encodeURIComponent(value) + "/all/" + edition;

    const searchData = await fetchJson(searchUrl);
    const matches = searchData.matches || [];
    saveNoorRecord("history", { kind: "جست‌وجوی قرآن", query: value, mode, resultCount: matches.length });

    result.replaceChildren();

    const summary = document.createElement("p");
    summary.textContent = "تعداد نتایج یافت‌شده: " + matches.length;
    result.appendChild(summary);

    if (matches.length === 0) {
      const empty = document.createElement("p");
      empty.textContent = "برای این عبارت نتیجه‌ای پیدا نشد. می‌توانید واژه دیگری را امتحان کنید.";
      result.appendChild(empty);
      return;
    }

    const notice = document.createElement("p");
    notice.className = "muted";
    notice.textContent = "در حال دریافت متن عربی و ترجمه فارسی آیات...";
    result.appendChild(notice);

    const cards = matches.map((verse) => {
      const card = document.createElement("div");
      card.className = "verse-result";

      const arabic = document.createElement("div");
      arabic.className = "verse-arabic";
      arabic.dir = "rtl";
      arabic.lang = "ar";
      arabic.textContent = "در حال دریافت متن عربی آیه...";

      const translation = document.createElement("div");
      translation.className = "verse-translation";
      translation.dir = "rtl";
      translation.lang = "fa";

      const label = document.createElement("div");
      label.className = "translation-label";
      label.textContent = "ترجمه فارسی — مکارم شیرازی";

      const translationText = document.createElement("div");
      translationText.textContent = "در حال دریافت ترجمه...";

      translation.appendChild(label);
      translation.appendChild(translationText);

      const info = document.createElement("p");
      info.className = "verse-meta";
      info.textContent =
        verse.surah.name + " | شماره سوره: " +
        verse.surah.number + " | شماره آیه: " +
        verse.numberInSurah;

      card.appendChild(arabic);
      card.appendChild(translation);
      card.appendChild(info);
      addPersonalVerseControls(card, verse, arabic, translationText);

      const tafsirButton = document.createElement("button");
      tafsirButton.type = "button";
      tafsirButton.className = "secondary";
      tafsirButton.textContent = "مطالعه تفاسیر این سوره";
      tafsirButton.setAttribute(
        "aria-label",
        "رفتن به کتابخانه تفاسیر سوره " + surahNames[verse.surah.number - 1]
      );
      tafsirButton.addEventListener("click", function() {
        const tafsirInput = document.getElementById("tafsirSurah");
        tafsirInput.value = surahNames[verse.surah.number - 1];
        document.getElementById("tafsir").scrollIntoView({
          behavior: "smooth",
          block: "start"
        });
        tafsirInput.focus({ preventScroll: true });
      });
      card.appendChild(tafsirButton);

      const compareButton = document.createElement("button");
      compareButton.type = "button";
      compareButton.textContent = "مقایسه چهار تفسیر این آیه";
      compareButton.style.marginTop = "8px";
      compareButton.addEventListener("click", function() {
        openTafsirComparison(
          verse.surah.number,
          verse.numberInSurah,
          surahNames[verse.surah.number - 1]
        );
      });
      card.appendChild(compareButton);

      const smartButton = document.createElement("button");
      smartButton.type = "button";
      smartButton.className = "secondary";
      smartButton.textContent = "تحلیل تطبیقی هوشمند";
      smartButton.style.marginTop = "8px";
      smartButton.addEventListener("click", function() {
        openSmartCompare(
          verse.surah.number + ":" + verse.numberInSurah,
          verse.surah.name
        );
      });
      card.appendChild(smartButton);

      const asbabButton = document.createElement("button");
      asbabButton.className = "secondary";
      asbabButton.style.marginTop = "8px";
      asbabButton.textContent = "بررسی شأن نزول";
      asbabButton.addEventListener("click", function() {
        openResearch("asbab", verse.surah.number + ":" + verse.numberInSurah);
      });
      card.appendChild(asbabButton);

      const hadithButton = document.createElement("button");
      hadithButton.className = "secondary";
      hadithButton.style.marginTop = "8px";
      hadithButton.textContent = "روایات مرتبط اهل‌بیت";
      hadithButton.addEventListener("click", function() {
        openResearch("hadith", verse.surah.number + ":" + verse.numberInSurah);
      });
      card.appendChild(hadithButton);

      result.appendChild(card);

      return {
        verse: verse,
        arabicElement: arabic,
        translationElement: translationText
      };
    });

    notice.textContent = "نتایج پیدا شد؛ در حال تکمیل ترجمه‌ها...";

    await runWithLimit(cards, 5, async (item) => {
      const verse = item.verse;

      if (mode === "persian" && typeof verse.text === "string" && verse.text.trim()) {
        item.translationElement.textContent = verse.text;
      } else {
        try {
          const translation = await fetchAyah(
            verse.surah.number + ":" + verse.numberInSurah,
            "fa.makarem"
          );
          item.translationElement.textContent = translation.text;
        } catch (error) {
          item.translationElement.textContent =
            "ترجمه این آیه فعلاً از سرویس دریافت نشد.";
        }
      }

      try {
        const arabic = await fetchAyah(verse.number, "quran-uthmani");
        item.arabicElement.textContent = arabic.text;
      } catch (error) {
        item.arabicElement.textContent =
          "متن عربی این آیه فعلاً دریافت نشد.";
      }
    });

    notice.textContent = "جست‌وجو و دریافت اطلاعات آیات انجام شد.";

    const source = document.createElement("p");
    source.className = "muted";
    source.textContent =
      "منبع متن قرآن و ترجمه: AlQuran Cloud | ترجمه فارسی: مکارم شیرازی.";
    result.appendChild(source);

  } catch (error) {
    result.textContent =
      "در دریافت نتایج مشکلی پیش آمد: " + error.message +
      " لطفاً اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.";
  } finally {
    button.disabled = false;
    button.textContent = "جست‌وجو در قرآن";
  }
}

document.getElementById("quranSearch").addEventListener("keydown", function(event) {
  if (event.key === "Enter") searchQuran();
});

// نام سوره‌ها به ترتیب شماره رسمی قرآن
const surahNames = [
  "فاتحه","بقره","آل عمران","نساء","مائده","انعام","اعراف","انفال","توبه",
  "یونس","هود","یوسف","رعد","ابراهیم","حجر","نحل","اسراء","کهف","مریم",
  "طه","انبیاء","حج","مؤمنون","نور","فرقان","شعراء","نمل","قصص","عنکبوت",
  "روم","لقمان","سجده","احزاب","سبأ","فاطر","یس","صافات","ص","زمر","غافر",
  "فصلت","شوری","زخرف","دخان","جاثیه","احقاف","محمد","فتح","حجرات","ق",
  "ذاریات","طور","نجم","قمر","الرحمن","واقعه","حدید","مجادله","حشر",
  "ممتحنه","صف","جمعه","منافقون","تغابن","طلاق","تحریم","ملک","قلم",
  "حاقه","معارج","نوح","جن","مزمل","مدثر","قیامه","انسان","مرسلات","نبأ",
  "نازعات","عبس","تکویر","انفطار","مطففین","انشقاق","بروج","طارق","اعلی",
  "غاشیه","فجر","بلد","شمس","لیل","ضحی","شرح","تین","علق","قدر","بینه",
  "زلزال","عادیات","قارعه","تکاثر","عصر","همزه","فیل","قریش","ماعون",
  "کوثر","کافرون","نصر","مسد","اخلاص","فلق","ناس"
];

function normalizeSurahName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ة/g, "ه")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[\s‌ـ]+/g, "");
}

function resolveSurah(value) {
  const input = normalizeSurahName(value);
  if (!input) return null;

  if (/^\d+$/.test(input)) {
    const number = Number(input);
    return number >= 1 && number <= 114 ? number : null;
  }

  const aliases = {
    "حمد": 1,
    "الفاتحه": 1,
    "آلعمران": 3,
    "اسرا": 17,
    "بنیاسرائیل": 17,
    "یاسین": 36,
    "مومن": 40,
    "حمسجده": 41,
    "تبارک": 67,
    "دهر": 76,
    "عم": 78,
    "انشراح": 94,
    "اقرا": 96,
    "تبت": 111,
    "توحید": 112,
    "کوثر": 108,
    "فلق": 113,
    "ناس": 114
  };

  if (aliases[input]) return aliases[input];

  const index = surahNames.findIndex(
    name => normalizeSurahName(name) === input
  );

  return index >= 0 ? index + 1 : null;
}

function openTafsir(book) {
  const input = document.getElementById("tafsirSurah");
  const surah = resolveSurah(input.value);

  if (!surah) {
    alert("نام یا شماره سوره را درست وارد کنید؛ مثلاً کوثر یا ۱۰۸.");
    input.focus();
    return;
  }

  const books = {
    mizan: {
      title: "تفسیر المیزان",
      author: "علامه سید محمدحسین طباطبایی؛ ترجمه سید محمدباقر موسوی همدانی",
      url: "https://persianquran.com/tafasir/mizan/" + surah + "/"
    },
    nemuneh: {
      title: "تفسیر نمونه",
      author: "آیت‌الله ناصر مکارم شیرازی و همکاران",
      url: "https://persianquran.com/tafasir/nemooneh/" + surah + "/"
    },
    noor: {
      title: "تفسیر نور",
      author: "حجت‌الاسلام محسن قرائتی",
      url: "https://persianquran.com/tafasir/noor/" + surah + "/"
    },
    majma: {
      title: "تفسیر مجمع‌البیان",
      author: "امین‌الاسلام فضل بن حسن طبرسی؛ ترجمه محمد بیستونی",
      url: "https://persianquran.com/tafasir/majma/" + surah + "/"
    }
  };

  const selected = books[book];
  if (!selected) return;

  document.getElementById("tafsirModalTitle").textContent =
    selected.title + " ـ سوره " + surahNames[surah - 1];
  document.getElementById("tafsirModalNote").textContent =
    selected.author + " | متن کامل در پایگاه فارسی قرآن باز می‌شود.";
  const link = document.getElementById("tafsirSourceLink");
  link.href = selected.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "بازکردن متن کامل " + selected.title + " در صفحه جدید";
  const frame = document.getElementById("tafsirFrame");
  frame.src = "about:blank";
  frame.style.display = "none";
  document.getElementById("tafsirModal").style.display = "block";
  document.body.style.overflow = "hidden";

  // بازکردن مستقیم منبع؛ برخی سایت‌ها نمایش داخل iframe را مسدود می‌کنند.
  const opened = window.open(selected.url, "_blank", "noopener");
  if (!opened) {
    document.getElementById("tafsirModalNote").textContent +=
      " مرورگر بازشدن خودکار پنجره را مسدود کرد؛ پیوند زیر را لمس کنید.";
  }
}

function closeTafsir() {
  document.getElementById("tafsirModal").style.display = "none";
  document.getElementById("tafsirFrame").src = "about:blank";
  document.body.style.overflow = "";
}

function openTafsirComparison(surah, ayah, surahName) {
  const books = [
    {
      key: "mizan",
      title: "المیزان",
      author: "علامه طباطبایی",
      url: "https://persianquran.com/tafasir/mizan/" + surah + "/"
    },
    {
      key: "nemuneh",
      title: "تفسیر نمونه",
      author: "آیت‌الله مکارم شیرازی و همکاران",
      url: "https://persianquran.com/tafasir/nemooneh/" + surah + "/"
    },
    {
      key: "noor",
      title: "تفسیر نور",
      author: "حجت‌الاسلام قرائتی",
      url: "https://persianquran.com/tafasir/noor/" + surah + "/"
    },
    {
      key: "majma",
      title: "مجمع‌البیان",
      author: "امین‌الاسلام طبرسی؛ ترجمه محمد بیستونی",
      url: "https://persianquran.com/tafasir/majma/" + surah + "/"
    }
  ];

  document.getElementById("comparisonTitle").textContent =
    "مقایسه تفاسیر آیه " + ayah + " سوره " + surahName;
  document.getElementById("comparisonNote").textContent =
    "برای اطمینان از نمایش کامل متن، هر تفسیر در صفحه جداگانه منبع باز می‌شود. پس از مطالعه متن‌ها می‌توانید از تحلیل تطبیقی هوشمند استفاده کنید.";

  const panels = document.getElementById("comparisonPanels");
  panels.replaceChildren();

  books.forEach(function(book) {
    const panel = document.createElement("section");
    panel.className = "comparison-panel";
    const heading = document.createElement("h4");
    heading.textContent = book.title + " — " + book.author;
    const link = document.createElement("a");
    link.href = book.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "مطالعه متن تفسیر سوره " + surahName;
    link.style.display = "inline-block";
    link.style.padding = "10px";
    link.style.background = "#e8efe8";
    link.style.borderRadius = "8px";
    panel.appendChild(heading);
    panel.appendChild(link);
    panels.appendChild(panel);
  });

  document.getElementById("comparisonModal").style.display = "block";
  document.body.style.overflow = "hidden";
}

function closeTafsirComparison() {
  document.getElementById("comparisonModal").style.display = "none";
  document.getElementById("comparisonPanels").replaceChildren();
  document.body.style.overflow = "";
}

document.getElementById("tafsirSurah").addEventListener("keydown", function(event) {
  if (event.key === "Enter") openTafsir("mizan");
});

function openSmartCompare(reference, surahName) {
  document.getElementById("compareVerse").value =
    reference + " — " + surahName;
  document.getElementById("smartCompareResult").textContent =
    "بخش‌های مرتبط از منابع را وارد کنید و سپس تحلیل را آغاز کنید.";
  document.getElementById("smartCompareModal").style.display = "block";
  document.body.style.overflow = "hidden";
}

function closeSmartCompare() {
  document.getElementById("smartCompareModal").style.display = "none";
  document.body.style.overflow = "";
}

async function runSmartComparison() {
  const verse = document.getElementById("compareVerse").value.trim();
  const result = document.getElementById("smartCompareResult");
  const button = document.getElementById("runCompareButton");
  const sources = {
    "المیزان": document.getElementById("compareMizan").value.trim(),
    "تفسیر نمونه": document.getElementById("compareNemuneh").value.trim(),
    "تفسیر نور": document.getElementById("compareNoor").value.trim(),
    "مجمع‌البیان": document.getElementById("compareMajma").value.trim()
  };
  if (!verse) {
    result.textContent = "ابتدا یک آیه را از بخش جست‌وجوی قرآن انتخاب کنید.";
    return;
  }

  button.disabled = true;
  button.textContent = "در حال تحلیل...";
  result.textContent = "در حال بررسی شباهت‌ها، تفاوت‌ها و نکات اختصاصی هر تفسیر...";

  try {
    const response = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verse, sources })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "تحلیل انجام نشد.");
    result.textContent = data.answer || "پاسخی دریافت نشد.";\n    saveNoorRecord("answers", { kind: "تحلیل تطبیقی", reference: verse, answer: data.answer || "" });
  } catch (error) {
    result.textContent = "خطا: " + error.message;
  } finally {
    button.disabled = false;
    button.textContent = "تحلیل تطبیقی آیه";
  }
}

async function askAI() {
  const question = document.getElementById("question").value.trim();
  const verse = document.getElementById("verse").value.trim();
  const chat = document.getElementById("chat");
  const button = document.getElementById("sendButton");

  if (!question) {
    chat.textContent = "لطفاً پرسش خود را بنویسید.";
    return;
  }

  button.disabled = true;
  button.textContent = "در حال دریافت پاسخ...";
  chat.textContent = "در حال ارتباط با دستیار هوشمند نورالقرآن...";

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: question,
        verse: verse
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "ارتباط با دستیار برقرار نشد.");
    }

    chat.textContent = data.answer || "پاسخی از دستیار دریافت نشد.";\n    saveNoorRecord("answers", { kind: "دستیار هوشمند", reference: verse, question, answer: data.answer || "" });

  } catch (error) {
    chat.textContent = "خطا: " + error.message;
  } finally {
    button.disabled = false;
    button.textContent = "ارسال پرسش";
  }
}



let activeResearchType = "asbab";

function openResearch(type, reference) {
  activeResearchType = type || "asbab";
  const labels = {
    asbab: "شأن نزول",
    hadith: "روایات اهل‌بیت",
    scholars: "دیدگاه مفسران",
    topic: "تحلیل موضوعی"
  };
  document.querySelectorAll("[data-research-type]").forEach(function(button) {
    button.classList.toggle("active", button.getAttribute("data-research-type") === activeResearchType);
  });
  const input = document.getElementById("researchReference");
  if (reference) input.value = reference;
  document.getElementById("researchResult").textContent =
    "شاخه «" + (labels[activeResearchType] || "پژوهش") + "» انتخاب شد. برای آغاز، دکمه شروع پژوهش را بزنید.";
  document.getElementById("history").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function runResearch() {
  const reference = document.getElementById("researchReference").value.trim();
  const question = document.getElementById("researchQuestion").value.trim();
  const result = document.getElementById("researchResult");
  const button = document.getElementById("runResearchButton");
  if (!reference) {
    result.textContent = "ابتدا یک آیه یا موضوع وارد کنید؛ مثلاً ۱۰۸:۱ یا سوره کوثر.";
    document.getElementById("researchReference").focus();
    return;
  }
  button.disabled = true;
  button.textContent = "در حال پژوهش...";
  result.textContent = "در حال آماده‌سازی بررسی پژوهشی؛ لطفاً کمی صبر کنید...";
  try {
    if (activeResearchType === "asbab") {
      const dbResponse = await fetch("/api/banks/asbab");
      if (!dbResponse.ok) throw new Error("بانک اطلاعات شأن نزول بارگذاری نشد.");
      const database = await dbResponse.json();
      const surahInput = reference.replace(/^سوره\\s*/i, "").split(/[：:]/)[0].trim();
      const surahNumber = resolveSurah(surahInput);
      if (!surahNumber) {
        result.textContent = "برای جست‌وجوی شأن نزول، نام یا شماره سوره را وارد کنید؛ مانند کوثر یا ۱۰۸.";
        return;
      }
      const record = (database.surahs || []).find(item => item.number === surahNumber);
      if (!record) {
        result.textContent = "برای این سوره هنوز پرونده‌ای در بانک پژوهشی ثبت نشده است.";
        return;
      }
      if (!record.reports || record.reports.length === 0) {
        result.textContent = "سوره " + record.name + " (شماره " + record.number + ")\\n\\nوضعیت: هنوز بررسی و ثبت منبع در بانک پژوهشی تکمیل نشده است. این وضعیت به معنی نبود شأن نزول نیست. برای جلوگیری از نقل مطالب تأییدنشده، فعلاً گزارشی به‌عنوان شأن نزول قطعی نمایش داده نمی‌شود.";
        return;
      }
      result.textContent = "شأن نزول سوره " + record.name + " (شماره " + record.number + ")\\n\\n" +
        record.reports.map((item, index) =>
          (index + 1) + ") گزارش: " + item.summary + "\\n\\nمنبع ثبت‌شده: " + item.source +
          "\\n\\nارزیابی: " + item.reliability +
          (item.scope ? "\\n\\nنکته: " + item.scope : "")
        ).join("\\n\\n--------------------\\n\\n") +
        "\\n\\nیادآوری: نقل شدن یک گزارش به‌تنهایی به معنای اعتبار سند آن نیست.";\n      saveNoorRecord("history", { kind: "پژوهش شأن نزول", reference, result: result.textContent });
      return;
    }
    const response = await fetch("/api/research", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: activeResearchType,
        reference: reference,
        question: question
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "پژوهش انجام نشد.");
    result.textContent = data.answer || "پاسخ معتبری دریافت نشد.";\n    saveNoorRecord("answers", { kind: "پژوهش " + activeResearchType, reference, question, answer: data.answer || "" });\n    saveNoorRecord("history", { kind: "پژوهش " + activeResearchType, reference });
  } catch (error) {
    result.textContent = "خطا در اجرای پژوهش: " + error.message;
  } finally {
    button.disabled = false;
    button.textContent = "شروع پژوهش";
  }
}

document.addEventListener("click", function(event) {
  const choice = event.target.closest("[data-research-type]");
  if (!choice) return;
  openResearch(choice.getAttribute("data-research-type"));
});

/* رویدادهای دکمه‌ها از فایل خارجی متصل می‌شوند تا به onclick درون HTML وابسته نباشند. */
document.addEventListener("click", function(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.getAttribute("data-action");
  const handlers = {
    "search": function() { searchQuran(); },
    "tafsir-mizan": function() { openTafsir("mizan"); },
    "tafsir-nemuneh": function() { openTafsir("nemuneh"); },
    "tafsir-noor": function() { openTafsir("noor"); },
    "tafsir-majma": function() { openTafsir("majma"); },
    "close-tafsir": closeTafsir,
    "close-tafsir-comparison": closeTafsirComparison,
    "close-smart-compare": closeSmartCompare,
    "run-comparison": runSmartComparison,
    "run-research": runResearch,
    "ask-ai": askAI
  };
  if (handlers[action]) handlers[action]();
});


/* استقرار مجدد برای اطمینان از انتشار فایل اسکریپت نورالقرآن */

/* آزمون اتصال خودکار گیت‌هاب به ساکوکلاد - ۲۲ دسامبر ۲۰۲۶ */


document.addEventListener("DOMContentLoaded", function() { refreshPersonalArchive(); });

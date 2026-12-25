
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
const API_BASE = "/api/quran";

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

async function fetchTafsirJsonWithWait(url, options = {}) {
  const maxWaitMs = Number(options.maxWaitMs || 120000);
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started <= maxWaitMs) {
    let response;
    try {
      response = await fetch(url, { cache: "no-store" });
      const data = await response.json();
      if (response.ok) return data;
      lastError = new Error(data.error || "دریافت متن تفسیر ممکن نشد.");
      if (![404, 503].includes(response.status)) throw lastError;
    } catch (error) {
      if (error === lastError) throw error;
      lastError = error;
    }

    let status;
    try {
      const statusResponse = await fetch("/api/tafsir/status", { cache: "no-store" });
      if (statusResponse.ok) status = await statusResponse.json();
    } catch (_) {}
    const books = status && Array.isArray(status.books) ? status.books : [];
    const preparing = books.some(book => book.status === "preparing");
    const ready = books.some(book => book.status === "ready");
    if (!preparing) {
      if (ready && lastError) throw lastError;
      const failures = books.filter(book => book.status === "unavailable")
        .map(book => (book.title || book.key) + ": " + (book.error || "نامشخص"));
      throw new Error(failures.length
        ? "آماده‌سازی بعضی بانک‌های تفسیر ناموفق بود؛ " + failures.join(" | ")
        : (lastError ? lastError.message : "بانک‌های تفسیری آماده نیستند."));
    }
    await new Promise(resolve => setTimeout(resolve, 4000));
  }
  throw new Error("آماده‌سازی بانک‌های تفسیری بیش از دو دقیقه طول کشید. صفحه را باز نگه دارید و دوباره تلاش کنید.");
}

function selectedTranslationEdition() {
  const selector = document.getElementById("translationEdition");
  const edition = selector ? selector.value : "fa.fooladvand";
  return ["fa.makarem", "fa.fooladvand", "fa.ghomshei", "all"].includes(edition) ? edition : "fa.fooladvand";
}
function selectedTranslationLabel(edition = selectedTranslationEdition()) {
  return ({
    "fa.makarem": "مکارم شیرازی",
    "fa.fooladvand": "فولادوند",
    "fa.ghomshei": "الهی قمشه‌ای"
  })[edition] || "ترجمه فارسی";
}

async function fetchAyah(globalNumber, edition) {
  const query = API_BASE + "/ayah?reference=" +
    encodeURIComponent(globalNumber) + "&edition=" + encodeURIComponent(edition);
  try {
    return await fetchJson(query);
  } catch (networkError) {
    // آیه‌های منفرد هم از بسته کامل ذخیره‌شده بازیابی می‌شوند.
    const full = await fetchJson(API_BASE + "/full?edition=" + encodeURIComponent(edition));
    for (const surah of (full.surahs || [])) {
      const ayah = (surah.ayahs || []).find(item => Number(item.number) === Number(globalNumber));
      if (ayah) return ayah;
    }
    throw networkError;
  }
}


async function fetchSurahWithOfflineFallback(number, edition) {
  const directUrl = "/api/quran/surah?number=" + encodeURIComponent(number) + "&edition=" + encodeURIComponent(edition);
  try { return await fetchJson(directUrl); }
  catch (directError) {
    const full = await fetchJson("/api/quran/full?edition=" + encodeURIComponent(edition));
    const surah = (full.surahs || []).find(item => Number(item.number) === Number(number));
    if (!surah) throw directError;
    return surah;
  }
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

function normalizeArabicSearchText(value) {
  return String(value || "")
    .normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/ـ/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[،؛؟.!؟,:;()\[\]{}«»“”"']/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function hasExactArabicWordOrPhrase(verseText, query) {
  const verseWords = normalizeArabicSearchText(verseText).split(" ").filter(Boolean);
  const queryWords = normalizeArabicSearchText(query).split(" ").filter(Boolean);
  if (!queryWords.length || queryWords.length > verseWords.length) return false;
  for (let start = 0; start <= verseWords.length - queryWords.length; start++) {
    if (queryWords.every((word, offset) => verseWords[start + offset] === word)) return true;
  }
  return false;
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
    const chosenEdition = selectedTranslationEdition();
    const edition = mode === "persian"
      ? (chosenEdition === "all" ? "fa.fooladvand" : chosenEdition)
      : "quran-simple";
    const searchTerm = mode === "arabic" ? normalizeArabicSearchText(value) : value;
    // جست‌وجوی عبارت روی کل متن قرآن انجام می‌شود؛ به رفتار جست‌وجوی واژه‌ای سرویس بیرونی وابسته نیست.
    const fullData = await fetchJson("/api/quran/full?edition=" + encodeURIComponent(edition));
    let matches = (fullData.surahs || []).flatMap(surah =>
      (surah.ayahs || []).map(ayah => ({
        number: ayah.number,
        numberInSurah: ayah.numberInSurah,
        text: ayah.text,
        surah: { number: surah.number, name: surah.name, englishName: surah.englishName }
      }))
    );
    const normalizedQuery = mode === "arabic"
      ? normalizeArabicSearchText(searchTerm)
      : String(searchTerm).normalize("NFC").replace(/[ًٌٍَُِّْٰـ]/g, "").replace(/[\u064A]/g, "ی").replace(/\s+/g, " ").trim();
    matches = matches.filter(verse => {
      if (mode === "arabic") {
        return hasExactArabicWordOrPhrase(verse.text, normalizedQuery);
      }
      const haystack = String(verse.text || "").normalize("NFC")
        .replace(/[ًٌٍَُِّْٰـ]/g, "").replace(/[\u064A]/g, "ی")
        .replace(/\s+/g, " ").trim();
      return haystack.includes(normalizedQuery);
    });
    const totalMatches = matches.length;
    matches = matches.slice(0, 100);

    result.replaceChildren();

    const summary = document.createElement("p");
    summary.textContent = "تعداد نتایج یافت‌شده: " + totalMatches +
      (totalMatches > 100 ? " — نمایش ۱۰۰ نتیجه نخست" : "");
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
      label.textContent = "ترجمه فارسی — " + selectedTranslationLabel();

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
      compareButton.textContent = "مقایسه متن سه تفسیر این آیه";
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
            selectedTranslationEdition()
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
      "متن و ترجمه از طریق مخزن داخلی نورالقرآن دریافت شد؛ ترجمه فارسی: " + selectedTranslationLabel() + ".";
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

async function loadSurahReader() {
  const selector = document.getElementById("readerSurah");
  const button = document.getElementById("readSurahButton");
  const output = document.getElementById("surahReaderResults");
  if (!selector || !button || !output) return;
  const number = Number(selector.value);
  if (!Number.isInteger(number) || number < 1 || number > 114) {
    output.textContent = "لطفاً یک سوره معتبر انتخاب کنید.";
    return;
  }

  button.disabled = true;
  button.textContent = "در حال دریافت سوره...";
  output.textContent = "در حال دریافت متن عربی و سه ترجمه فارسی...";
  try {
    const selectedEdition = selectedTranslationEdition();
    const editions = selectedEdition === "all"
      ? ["fa.makarem", "fa.fooladvand", "fa.ghomshei"]
      : [selectedEdition];
    const [arabicResult, ...translationResults] = await Promise.allSettled([
      fetchSurahWithOfflineFallback(number, "quran-uthmani"),
      ...editions.map(edition => fetchSurahWithOfflineFallback(number, edition))
    ]);
    if (arabicResult.status !== "fulfilled") throw arabicResult.reason;
    const arabic = arabicResult.value;
    const arabicAyat = arabic.ayahs || [];
    if (!arabicAyat.length) throw new Error("متن عربی این سوره خالی است.");

    const translations = editions.map((edition, index) => ({
      edition,
      label: selectedTranslationLabel(edition),
      surah: translationResults[index].status === "fulfilled" ? translationResults[index].value : null,
      error: translationResults[index].status === "rejected" ? translationResults[index].reason?.message : null
    }));
    translations.forEach(item => {
      if (item.surah && (item.surah.ayahs || []).length !== arabicAyat.length) {
        item.error = "تعداد آیات ترجمه با متن عربی برابر نیست.";
        item.surah = null;
      }
    });

    output.replaceChildren();
    const heading = document.createElement("div");
    heading.className = "verse-translation";
    const title = document.createElement("strong");
    title.textContent = "سوره " + (surahNames[number - 1] || arabic.name) +
      " — " + arabicAyat.length.toLocaleString("fa-IR") + " آیه";
    heading.appendChild(title);
    const meta = document.createElement("p");
    meta.className = "muted";
    meta.textContent = (arabic.revelationType === "Meccan" ? "مکی" : "مدنی") +
      " • " + (selectedEdition === "all" ? "نمایش هر سه ترجمه" : "ترجمه " + selectedTranslationLabel(selectedEdition));
    heading.appendChild(meta);
    output.appendChild(heading);

    const unavailable = translations.filter(item => !item.surah);
    if (unavailable.length) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "برخی ترجمه‌ها فعلاً از سرویس دریافت نشدند: " +
        unavailable.map(item => item.label).join("، ") + ". متن‌های دریافت‌شده نمایش داده می‌شوند.";
      output.appendChild(note);
    }

    // پخش‌کننده یکپارچه: هر دو قاری، پخش آیه‌ای و ادامه خودکار تا پایان سوره
    const audioPanel = document.createElement("section");
    audioPanel.className = "reader-audio-panel";
    audioPanel.style.cssText = "border:1px solid #d9e4d7;border-radius:14px;padding:14px;margin:16px 0;background:#f8fbf7;display:grid;gap:10px";
    const audioTitle = document.createElement("strong");
    audioTitle.textContent = "🎧 پخش صوت و ترتیل قرآن";
    const audioCoverage = document.createElement("p");
    audioCoverage.className = "muted";
    audioCoverage.textContent = "آرشیو آیه‌به‌آیه برای همه ۶٬۲۳۶ آیه قرآن؛ پخش یک آیه یا کل سوره با دو قاری و منبع جایگزین در صورت خطا.";
    const reciterLabel = document.createElement("label");
    reciterLabel.textContent = "انتخاب قاری";
    const reciterSelect = document.createElement("select");
    reciterSelect.setAttribute("aria-label", "انتخاب قاری قرآن");
    [
      { value: "abdulbasit", label: "صوت عبدالباسط عبدالصمد" },
      { value: "parhizgar", label: "ترتیل شهریار پرهیزگار" }
    ].forEach(item => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      reciterSelect.appendChild(option);
    });
    const ayahLabel = document.createElement("label");
    ayahLabel.textContent = "شروع از آیه";
    const ayahSelect = document.createElement("select");
    ayahSelect.setAttribute("aria-label", "انتخاب آیه یا پخش کل سوره");
    const wholeSurahOption = document.createElement("option");
    wholeSurahOption.value = "full";
    wholeSurahOption.textContent = "▶ پخش کل سوره";
    ayahSelect.appendChild(wholeSurahOption);
    arabicAyat.forEach((item, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = "آیه " + Number(item.numberInSurah).toLocaleString("fa-IR");
      ayahSelect.appendChild(option);
    });
    ayahSelect.value = "0";
    const audioControls = document.createElement("div");
    audioControls.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
    const audioPlayButton = document.createElement("button");
    audioPlayButton.type = "button";
    audioPlayButton.textContent = "▶ پخش";
    const audioStopButton = document.createElement("button");
    audioStopButton.type = "button";
    audioStopButton.className = "secondary";
    audioStopButton.textContent = "■ توقف";
    const audioNextButton = document.createElement("button");
    audioNextButton.type = "button";
    audioNextButton.className = "secondary";
    audioNextButton.textContent = "⏭ آیه بعد";
    const audioDownload = document.createElement("a");
    audioDownload.textContent = "دریافت فایل همین آیه";
    audioDownload.target = "_blank";
    audioDownload.rel = "noopener";
    audioDownload.style.cssText = "padding:8px";
    const audioStatus = document.createElement("span");
    audioStatus.className = "muted";
    audioStatus.setAttribute("aria-live", "polite");
    audioStatus.textContent = "قاری و آیه شروع را انتخاب کنید.";
    const audioElement = document.createElement("audio");
    audioElement.preload = "none";
    audioElement.controls = true;
    audioElement.style.width = "100%";
    let activeAudioIndex = 0;
    let audioSequenceActive = false;
    let playWholeSurah = false;
    let activeAudioCandidates = [];
    let activeAudioCandidateIndex = 0;
    let audioFallbackPromise = null;
    function audioUrlsFor(index) {
      const item = arabicAyat[index];
      if (!item) return [];
      const fileName = String(number).padStart(3, "0") +
        String(Number(item.numberInSurah)).padStart(3, "0") + ".mp3";
      if (reciterSelect.value === "parhizgar") {
        // Maqra's Parhizgar set contains all 6,236 verified ayah files.
        return [
          "https://huggingface.co/datasets/maqra-project/parhizgar-48kbps/resolve/main/" + fileName,
          "https://everyayah.com/data/Parhizgar_48kbps/" + fileName
        ];
      }
      // Maqra mirror has a checksum-verified file for every Quran ayah;
      // the original EveryAyah directory and AlQuran Cloud remain fallbacks.
      return [
        "https://huggingface.co/datasets/maqra-project/abdul-basit-murattal-192kbps/resolve/main/" + fileName,
        "https://cdn.islamic.network/quran/audio/192/ar.abdulbasitmurattal/" + Number(item.number) + ".mp3",
        "https://everyayah.com/data/Abdul_Basit_Murattal_192kbps/" + fileName
      ];
    }
    async function resolveAudioFileUrl(index) {
      const candidates = audioUrlsFor(index);
      if (!candidates.length) throw new Error("Audio URL unavailable");
      return candidates[0];
    }
    async function playFromAudioCandidate(candidateIndex) {
      activeAudioCandidateIndex = candidateIndex;
      const url = activeAudioCandidates[candidateIndex];
      if (!url) throw new Error("فایل صوتی این آیه در منابع موجود نیست.");
      audioElement.src = url;
      audioElement.load();
      audioDownload.href = url;
      audioDownload.style.display = "inline-block";
      await audioElement.play();
      audioSequenceActive = true;
      const ayahNumber = Number(arabicAyat[activeAudioIndex].numberInSurah);
      const reciterName = reciterSelect.value === "parhizgar" ? "شهریار پرهیزگار" : "عبدالباسط عبدالصمد";
      audioStatus.textContent = "در حال پخش آیه " + ayahNumber + " — " + reciterName +
        (candidateIndex ? " (منبع جایگزین)" : "");
      audioPlayButton.textContent = "Ⅱ مکث";
    }
    function tryNextAudioSource() {
      if (audioFallbackPromise) return audioFallbackPromise;
      audioFallbackPromise = (async function() {
        for (let candidate = activeAudioCandidateIndex + 1; candidate < activeAudioCandidates.length; candidate++) {
          try {
            await playFromAudioCandidate(candidate);
            return true;
          } catch (_) { /* try the next verified mirror */ }
        }
        return false;
      })().finally(function() { audioFallbackPromise = null; });
      return audioFallbackPromise;
    }
    async function updateAudioDownload() {
      audioDownload.removeAttribute("href");
      audioDownload.style.display = "none";
      try {
        const url = await resolveAudioFileUrl(activeAudioIndex);
        audioDownload.href = url;
        audioDownload.download = "";
        audioDownload.style.display = "inline-block";
      } catch (_) {
        audioStatus.textContent = "نشانی فایل برای دریافت فعلاً در دسترس نیست؛ دکمه پخش را برای تلاش دوباره بزنید.";
      }
    }
    async function playAudioAt(index) {
      if (index < 0 || index >= arabicAyat.length) {
        audioSequenceActive = false;
        audioStatus.textContent = "پایان سوره.";
        audioPlayButton.textContent = "▶ پخش دوباره";
        return;
      }
      activeAudioIndex = index;
      ayahSelect.value = playWholeSurah ? "full" : String(index);
      const ayahNumber = Number(arabicAyat[index].numberInSurah);
      const reciterName = reciterSelect.value === "parhizgar" ? "شهریار پرهیزگار" : "عبدالباسط عبدالصمد";
      audioStatus.textContent = "در حال دریافت نشانی معتبر فایل آیه " + ayahNumber + " با صدای " + reciterName + "…";
      audioPlayButton.disabled = true;
      audioElement.pause();
      try {
        activeAudioCandidates = audioUrlsFor(index);
        activeAudioCandidateIndex = 0;
        audioDownload.href = activeAudioCandidates[0] || "";
        audioDownload.style.display = activeAudioCandidates.length ? "inline-block" : "none";
        try {
          await playFromAudioCandidate(0);
        } catch (primaryError) {
          const recovered = await tryNextAudioSource();
          if (!recovered) throw primaryError;
        }
      } catch (error) {
        audioSequenceActive = false;
        audioStatus.textContent = "پخش انجام نشد: " + (error && error.message ? error.message : "فایل دریافت نشد یا اتصال به منبع صوت برقرار نیست.");
        audioPlayButton.textContent = "▶ تلاش دوباره";
      } finally {
        audioPlayButton.disabled = false;
      }
    }
    audioPlayButton.addEventListener("click", function() {
      if (!audioElement.paused) {
        audioElement.pause();
        audioSequenceActive = false;
        audioPlayButton.textContent = "▶ ادامه پخش";
        audioStatus.textContent = "پخش مکث شد.";
      } else if (audioElement.src && audioElement.currentTime > 0 && !audioElement.ended) {
        audioElement.play().then(function() {
          audioSequenceActive = true;
          audioPlayButton.textContent = "Ⅱ مکث";
          audioStatus.textContent = "پخش از همان لحظه ادامه یافت.";
        }).catch(function(error) {
          audioStatus.textContent = "ادامه پخش ممکن نشد: " + (error.message || "خطای صوت");
        });
      } else {
        playAudioAt(activeAudioIndex);
      }
    });
    audioStopButton.addEventListener("click", function() {
      audioSequenceActive = false;
      activeAudioCandidates = [];
      audioElement.pause();
      audioElement.removeAttribute("src");
      audioElement.load();
      audioPlayButton.textContent = "▶ پخش";
      audioStatus.textContent = "پخش متوقف شد.";
    });
    audioNextButton.addEventListener("click", function() {
      if (activeAudioIndex + 1 >= arabicAyat.length) {
        audioStatus.textContent = "این آخرین آیه سوره است.";
        return;
      }
      playWholeSurah = false;
      activeAudioIndex += 1;
      ayahSelect.value = String(activeAudioIndex);
      playAudioAt(activeAudioIndex);
    });
    ayahSelect.addEventListener("change", function() {
      playWholeSurah = ayahSelect.value === "full";
      activeAudioIndex = playWholeSurah ? 0 : (Number(ayahSelect.value) || 0);
      audioSequenceActive = false;
      audioElement.pause();
      audioPlayButton.textContent = playWholeSurah ? "▶ پخش کل سوره" : "▶ پخش از این آیه";
      audioStatus.textContent = playWholeSurah
        ? "پخش کل سوره از آیه اول انتخاب شد."
        : "آیه شروع به‌روزرسانی شد.";
      updateAudioDownload();
    });
    reciterSelect.addEventListener("change", function() {
      const wasPlaying = !audioElement.paused;
      audioSequenceActive = false;
      activeAudioCandidates = [];
      audioElement.pause();
      audioPlayButton.textContent = "▶ پخش";
      audioStatus.textContent = "قاری تغییر کرد؛ برای پخش دوباره دکمه را بزنید.";
      updateAudioDownload();
      if (wasPlaying) audioStatus.textContent = "قاری تغییر کرد؛ برای ادامه با قاری جدید دکمه پخش را بزنید.";
    });
    audioElement.addEventListener("ended", function() {
      if (!audioSequenceActive) return;
      if (playWholeSurah && activeAudioIndex + 1 < arabicAyat.length) {
        playAudioAt(activeAudioIndex + 1);
        return;
      }
      audioSequenceActive = false;
      audioPlayButton.textContent = "▶ پخش دوباره";
      if (playWholeSurah) {
        activeAudioIndex = 0;
        ayahSelect.value = "full";
        audioPlayButton.textContent = "▶ پخش دوباره کل سوره";
        audioStatus.textContent = "پخش کامل سوره به پایان رسید؛ برای شنیدن دوباره از ابتدا پخش را بزنید.";
      } else {
        audioPlayButton.textContent = "▶ پخش دوباره آیه";
        audioStatus.textContent = "پخش این آیه به پایان رسید؛ برای تکرار، دکمه پخش را بزنید.";
      }
    });
    audioElement.addEventListener("error", async function() {
      if (!audioSequenceActive) return;
      if (await tryNextAudioSource()) return;
      audioSequenceActive = false;
      audioPlayButton.disabled = false;
      audioPlayButton.textContent = "▶ تلاش دوباره";
      audioStatus.textContent = "فایل صوتی از هیچ‌یک از منابع جایگزین دریافت نشد؛ اتصال اینترنت یا دسترسی به میزبان صوت را بررسی کنید.";
    });
    audioControls.append(audioPlayButton, audioStopButton, audioNextButton, audioDownload);
    const audioAttribution = document.createElement("a");
    audioAttribution.href = "https://everyayah.com/";
    audioAttribution.target = "_blank";
    audioAttribution.rel = "noopener noreferrer";
    audioAttribution.textContent = "منبع فایل‌های آیه‌به‌آیه و آرشیو صوت: EveryAyah / Maqra";
    audioAttribution.style.cssText = "font-size:12px;color:#52705e";
    audioPanel.append(audioTitle, audioCoverage, reciterLabel, reciterSelect, ayahLabel, ayahSelect, audioControls, audioStatus, audioElement, audioAttribution);
    output.appendChild(audioPanel);
    updateAudioDownload();

    const fragment = document.createDocumentFragment();
    arabicAyat.forEach(function(ayah, index) {
      const reference = number + ":" + ayah.numberInSurah;
      const card = document.createElement("article");
      card.className = "reader-verse";

      const top = document.createElement("div");
      top.className = "reader-verse-top";
      const label = document.createElement("span");
      label.textContent = "آیه " + Number(ayah.numberInSurah).toLocaleString("fa-IR");
      const global = document.createElement("span");
      global.textContent = "شماره کل: " + Number(ayah.number).toLocaleString("fa-IR");
      top.append(label, global);

      const arabicText = document.createElement("p");
      arabicText.className = "reader-verse-arabic";
      arabicText.lang = "ar";
      arabicText.dir = "rtl";
      arabicText.textContent = ayah.text;

      const translationList = document.createElement("div");
      translationList.className = "reader-translations";
      translations.forEach(function(item) {
        const line = document.createElement("div");
        line.className = "reader-translation-item";
        const name = document.createElement("strong");
        name.textContent = item.label;
        const text = document.createElement("span");
        const translatedAyah = item.surah && (item.surah.ayahs || [])[index];
        text.textContent = translatedAyah?.text || ("ترجمه این آیه فعلاً در دسترس نیست" + (item.error ? "؛ " + item.error : ""));
        line.append(name, text);
        translationList.appendChild(line);
      });

      const actions = document.createElement("div");
      actions.className = "reader-verse-actions";
      const tafsirButton = document.createElement("button");
      tafsirButton.type = "button";
      tafsirButton.className = "secondary";
      tafsirButton.textContent = "تفاسیر این آیه";
      tafsirButton.addEventListener("click", function() {
        openTafsirComparison(number, ayah.numberInSurah, surahNames[number - 1]);
      });
      const asbabButton = document.createElement("button");
      asbabButton.type = "button";
      asbabButton.className = "secondary";
      asbabButton.textContent = "شأن نزول";
      asbabButton.addEventListener("click", function() { openResearch("asbab", reference); });
      const hadithButton = document.createElement("button");
      hadithButton.type = "button";
      hadithButton.className = "secondary";
      hadithButton.textContent = "روایات";
      hadithButton.addEventListener("click", function() { openResearch("hadith", reference); });
      actions.append(tafsirButton, asbabButton, hadithButton);

      const audioActions = document.createElement("div");
      audioActions.className = "reader-audio-actions";
      const playFromAyah = document.createElement("button");
      playFromAyah.type = "button";
      playFromAyah.className = "secondary";
      playFromAyah.textContent = "▶ پخش از این آیه";
      playFromAyah.addEventListener("click", function() {
        playWholeSurah = false;
        activeAudioIndex = index;
        ayahSelect.value = String(index);
        playAudioAt(index);
        audioPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      audioActions.appendChild(playFromAyah);

      card.append(top, arabicText, translationList, actions, audioActions);
      fragment.appendChild(card);
    });
    output.appendChild(fragment);
    output.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    output.textContent = "دریافت سوره ممکن نشد: " + error.message +
      "؛ اگر این سوره قبلاً دریافت و ذخیره شده باشد، پس از بازیابی ارتباط از نسخه ذخیره‌شده استفاده می‌شود.";
  } finally {
    button.disabled = false;
    button.textContent = "نمایش متن سوره";
  }
}

function initializeSurahReader() {
  const selector = document.getElementById("readerSurah");
  if (!selector || selector.options.length) return;
  surahNames.forEach(function(name, index) {
    const option = document.createElement("option");
    option.value = String(index + 1);
    option.textContent = (index + 1).toLocaleString("fa-IR") + " — " + name;
    selector.appendChild(option);
  });
  selector.value = "1";
}

initializeSurahReader();

/* پخش‌کننده مستقل صوت و ترتیل برای تمام ۱۱۴ سوره */
(function setupQuranAudioLibrary(){
  const surahSelect=document.getElementById("audioSurahSelect");
  const reciterSelect=document.getElementById("audioReciterSelect");
  const player=document.getElementById("audioLibraryPlayer");
  const playButton=document.getElementById("audioLibraryPlay");
  const pauseButton=document.getElementById("audioLibraryPause");
  const stopButton=document.getElementById("audioLibraryStop");
  const status=document.getElementById("audioLibraryStatus");
  if(!surahSelect||!reciterSelect||!player||!playButton||!status)return;
  surahNames.forEach((name,index)=>{
    const option=document.createElement("option");option.value=String(index+1);
    option.textContent=(index+1).toLocaleString("fa-IR")+" — "+name;
    surahSelect.appendChild(option);
  });
  surahSelect.value="1";
  let queue=[],position=0,playing=false,requestToken=0;
  function setStatus(message){status.textContent=message;}
  function fileName(surah,ayah){return String(surah).padStart(3,"0")+String(ayah).padStart(3,"0")+".mp3";}
  function candidates(item){
    const surah=Number(surahSelect.value),ayah=position+1,name=fileName(surah,ayah);
    if(reciterSelect.value==="parhizgar")return [
      "https://huggingface.co/datasets/maqra-project/parhizgar-48kbps/resolve/main/"+name,
      "https://everyayah.com/data/Parhizgar_48kbps/"+name
    ];
    return [
      "https://huggingface.co/datasets/maqra-project/abdul-basit-murattal-192kbps/resolve/main/"+name,
      "https://cdn.islamic.network/quran/audio/192/ar.abdulbasitmurattal/"+Number(item.number)+".mp3",
      "https://everyayah.com/data/Abdul_Basit_Murattal_192kbps/"+name
    ];
  }
  async function playCurrent(token){
    if(token!==requestToken||!playing)return;
    if(position>=queue.length){playing=false;setStatus("تلاوت سوره به پایان رسید.");return;}
    const item=queue[position],urls=candidates(item);
    const reciter=reciterSelect.value==="parhizgar"?"شهریار پرهیزگار":"عبدالباسط عبدالصمد";
    let lastError=null;
    for(let i=0;i<urls.length;i++){
      if(token!==requestToken||!playing)return;
      try{
        player.src=urls[i];player.load();
        await player.play();
        setStatus("در حال پخش سوره "+surahNames[Number(surahSelect.value)-1]+"، آیه "+(position+1).toLocaleString("fa-IR")+" — "+reciter+(i?" (منبع جایگزین)":""));
        return;
      }catch(error){lastError=error;}
    }
    playing=false;
    setStatus("فایل صوتی این آیه دریافت نشد. اتصال اینترنت یا دسترسی به منابع صوت را بررسی کن. "+(lastError?.message||""));
  }
  player.addEventListener("ended",()=>{
    if(!playing)return;
    position++;
    playCurrent(requestToken);
  });
  player.addEventListener("error",()=>{
    if(playing)setStatus("ارتباط با فایل صوتی قطع شد؛ برای تلاش دوباره دکمه پخش را بزن.");
  });
  playButton.addEventListener("click",async()=>{
    const number=Number(surahSelect.value),token=++requestToken;
    if(!Number.isInteger(number)||number<1||number>114)return;
    playButton.disabled=true;playing=false;player.pause();setStatus("در حال آماده‌سازی سوره "+surahNames[number-1]+"…");
    try{
      const data=await fetchSurahWithOfflineFallback(number,"quran-uthmani");
      if(token!==requestToken)return;
      queue=data.ayahs||[];
      if(!queue.length)throw new Error("فهرست آیات این سوره دریافت نشد.");
      position=0;playing=true;await playCurrent(token);
    }catch(error){if(token===requestToken)setStatus("آماده‌سازی پخش ممکن نشد: "+error.message);}
    finally{playButton.disabled=false;}
  });
  pauseButton?.addEventListener("click",()=>{
    if(player.paused){if(queue.length&&position<queue.length){playing=true;player.play().then(()=>setStatus("پخش ادامه یافت.")).catch(e=>setStatus("ادامه پخش ممکن نشد: "+e.message));}}
    else{playing=false;player.pause();setStatus("پخش مکث شد.");}
  });
  stopButton?.addEventListener("click",()=>{
    requestToken++;playing=false;position=0;player.pause();player.removeAttribute("src");player.load();setStatus("پخش متوقف شد.");
  });
  surahSelect.addEventListener("change",()=>{
    requestToken++;playing=false;position=0;queue=[];player.pause();player.removeAttribute("src");player.load();setStatus("سوره "+surahNames[Number(surahSelect.value)-1]+" انتخاب شد؛ برای شروع پخش را بزن.");
  });
  reciterSelect.addEventListener("change",()=>{
    if(playing){requestToken++;playing=false;player.pause();setStatus("قاری تغییر کرد؛ برای پخش با قاری جدید دکمه پخش را بزن.");}
  });
})();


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

function appendReadableTafsirText(target, rawText) {
  const wrapper = document.createElement("div");
  wrapper.className = "tafsir-readable-text";
  String(rawText || "").split(/\n{2,}/).map(part => part.trim()).filter(Boolean).forEach(function(part) {
    const paragraph = document.createElement("p");
    paragraph.textContent = part.replace(/\n/g, " ");
    paragraph.style.cssText = "margin:0 0 12px;line-height:2.25;text-align:justify;overflow-wrap:anywhere";
    wrapper.appendChild(paragraph);
  });
  target.appendChild(wrapper);
}

async function loadTafsirBook(book, surah, target, ayah) {
  const query = "/api/tafsir/surah?book=" + encodeURIComponent(book) +
    "&surah=" + encodeURIComponent(surah) +
    (ayah ? "&ayah=" + encodeURIComponent(ayah) : "");
  const data = await fetchTafsirJsonWithWait(query);
  
  // دفاع سمت کاربر: حتی اگر سرور/کش متن آیات مجاور را برگرداند،
  // در حالت انتخاب آیه فقط همان شماره آیه نمایش داده شود.
  const requestedAyah = ayah ? Number(ayah) : null;
  const versesToRender = requestedAyah
    ? (data.verses || []).filter(item => Number(item.ayah) === requestedAyah)
    : (data.verses || []);
  if (requestedAyah && versesToRender.length === 0) {
    throw new Error("برای همین آیه متن تفسیری ثبت‌شده‌ای در بانک فعلی پیدا نشد؛ متن آیات مجاور نمایش داده نمی‌شود.");
  }
  const heading = document.createElement("div");
  heading.style.cssText = "background:#eef5ed;border:1px solid #dce8dc;border-radius:12px;padding:12px;margin-bottom:14px;line-height:2";
  const author = document.createElement("strong");
  author.textContent = data.author;
  const source = document.createElement("div");
  source.className = "muted";
  source.textContent = "منبع: " + data.source + " | مجوز: " + data.license;
  heading.appendChild(author);
  heading.appendChild(source);
  target.appendChild(heading);
  versesToRender.forEach(function(item) {
    const section = document.createElement("section");
    section.className = "tafsir-verse-card";
    section.style.cssText = "background:#fff;border:1px solid #e5eadf;border-radius:13px;padding:14px;margin:12px 0;line-height:2.2;box-shadow:0 2px 8px #183d2608";
    const title = document.createElement("h4");
    title.style.cssText = "margin:0 0 9px;color:#245d43;border-bottom:1px solid #edf0e8;padding-bottom:7px";
    title.textContent = "شرح آیه " + item.ayah;
    section.appendChild(title);
    appendReadableTafsirText(section, item.text);
    target.appendChild(section);
  });
}

async function openTafsir(book) {
  const input = document.getElementById("tafsirSurah");
  const surah = resolveSurah(input.value);
  const ayahInput = document.getElementById("tafsirAyah");
  const ayahValue = String(ayahInput.value || "").trim()
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const ayah = ayahValue ? Number(ayahValue) : null;
  if (!surah) {
    alert("نام یا شماره سوره را درست وارد کنید؛ مثلاً کوثر یا ۱۰۸.");
    input.focus();
    return;
  }
  if (ayahValue && (!Number.isInteger(ayah) || ayah < 1 || ayah > 286)) {
    alert("شماره آیه باید عددی معتبر بین ۱ تا ۲۸۶ باشد.");
    ayahInput.focus();
    return;
  }
  const books = {
    noor: { title: "تفسیر نور", key: "noor" },
    nemuneh: { title: "تفسیر نمونه", key: "nemuneh" },
    mizan: { title: "تفسیر المیزان", key: "mizan" },
    majma: { title: "تفسیر مجمع‌البیان", key: "majma" }
  };
  const selected = books[book];
  if (!selected) return;
  document.getElementById("tafsirModalTitle").textContent =
    selected.title + " ـ سوره " + surahNames[surah - 1] +
    (ayah ? " ـ آیه " + ayah : " ـ همه آیات");
  document.getElementById("tafsirModalNote").textContent =
    "در حال دریافت متن از بانک داخلی نورالقرآن...";
  const content = document.getElementById("tafsirContent");
  content.replaceChildren();
  document.getElementById("tafsirSourceLink").textContent =
    "منبع داده: Furqan Apps — quran-app-data | مجوز: CC BY-ND 4.0";
  document.getElementById("tafsirModal").style.display = "block";
  document.body.style.overflow = "hidden";
  try {
    if (book === "majma") throw new Error("مجمع‌البیان هنوز در بانک داخلی برنامه موجود نیست؛ برای جلوگیری از نمایش منبع نامطمئن، فعلاً متن آن ارائه نمی‌شود.");
    await loadTafsirBook(selected.key, surah, content, ayah);
    if (book === "mizan" && ayah) {
      const relatedHeading = document.createElement("h3");
      relatedHeading.textContent = "ارجاعات مرتبط در بخش‌های دیگر المیزان";
      relatedHeading.style.cssText = "margin:22px 0 8px;color:#245d43";
      const relatedNote = document.createElement("p");
      relatedNote.textContent = "در حال جست‌وجوی نقل‌های مستقیم این آیه در سراسر متن دیجیتال المیزان...";
      relatedNote.style.cssText = "line-height:2;color:#64736a";
      content.appendChild(relatedHeading);
      content.appendChild(relatedNote);
      try {
        const relatedResponse = await fetch("/api/tafsir/related?book=mizan&reference=" +
          encodeURIComponent(surah + ":" + ayah), { cache: "no-store" });
        const relatedData = await relatedResponse.json();
        if (!relatedResponse.ok) throw new Error(relatedData.error || "جست‌وجوی ارجاعات مرتبط انجام نشد.");
        relatedNote.textContent = relatedData.count
          ? "تعداد " + relatedData.count + " ارجاع لفظیِ قابل‌تطبیق پیدا شد. محل ثبت در بانک دیجیتال مشخص شده است؛ شماره صفحه چاپی در داده فعلی تضمین‌شده نیست."
          : "در بانک دیجیتال فعلی، نقل مستقیمِ قابل‌تطبیقی از عبارت این آیه در مدخل‌های دیگر پیدا نشد. این نتیجه، نبود ارتباط مفهومی یا بحث غیرلفظی را ثابت نمی‌کند.";
        (relatedData.entries || []).forEach(function(entry) {
          const card = document.createElement("section");
          card.className = "tafsir-verse-card";
          card.style.cssText = "background:#f6f8f2;border:1px solid #dfe8d8;border-radius:12px;padding:13px;margin:10px 0;line-height:2";
          const location = document.createElement("strong");
          location.textContent = entry.locationLabel || "محل ثبت در بانک دیجیتال";
          card.appendChild(location);
          const relation = document.createElement("p");
          relation.textContent = entry.relation || "ارجاع لفظی مرتبط";
          relation.style.cssText = "margin:6px 0;color:#52675a";
          card.appendChild(relation);
          appendReadableTafsirText(card, entry.excerpt || "");
          const caution = document.createElement("small");
          caution.textContent = entry.confidence || "نیازمند بازبینی در سیاق منبع";
          caution.style.cssText = "display:block;color:#66736b;line-height:1.9";
          card.appendChild(caution);
          content.appendChild(card);
        });
        if (relatedData.caution) {
          const caution = document.createElement("p");
          caution.textContent = relatedData.caution;
          caution.style.cssText = "font-size:12px;color:#66736b;line-height:2";
          content.appendChild(caution);
        }
      } catch (relatedError) {
        relatedNote.textContent = relatedError.message || "جست‌وجوی ارجاعات مرتبط فعلاً در دسترس نیست.";
      }
    }
    document.getElementById("tafsirModalNote").textContent = ayah
      ? "متن آیه یا بخش‌های نزدیکِ مشخص‌شده در منبع بارگذاری شد؛ دامنه هر بخش در متن آمده است."
      : "متن داخلی تفسیر بارگذاری شد؛ برای مطالعه، در همین پنجره به پایین بروید.";
  } catch (error) {
    document.getElementById("tafsirModalNote").textContent = error.message;
  }
}
function closeTafsir() {
  document.getElementById("tafsirModal").style.display = "none";
  document.getElementById("tafsirContent").replaceChildren();
  document.body.style.overflow = "";
}

async function openTafsirComparison(surah, ayah, surahName) {
  const title = document.getElementById("comparisonTitle");
  const note = document.getElementById("comparisonNote");
  const panels = document.getElementById("comparisonPanels");
  const verseBox = document.getElementById("comparisonVerse");
  if (!panels || !verseBox) throw new Error("بخش نمایش تفاسیر در صفحه پیدا نشد؛ صفحه را به‌روزرسانی کنید.");

  const reference = surah + ":" + ayah;
  title.textContent = "تحلیل تطبیقی تفاسیر — " + surahName + "، آیه " + ayah;
  note.textContent = "در حال بازیابی متن منابع و آماده‌سازی تحلیل شباهت‌ها، تفاوت‌ها و جمع‌بندی...";
  panels.replaceChildren();
  verseBox.replaceChildren();
  document.getElementById("comparisonModal").style.display = "block";
  document.body.style.overflow = "hidden";

  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = "۱) دریافت متن آیه و ترجمه؛ ۲) بازیابی تفاسیر؛ ۳) تحلیل تطبیقی مستند...";
  verseBox.appendChild(loading);
  panels.textContent = "در حال دریافت داده‌ها...";

  try {
    const [arabicResult, translationResult, tafsirResponse] = await Promise.allSettled([
      fetchAyah(reference, "quran-uthmani"),
      fetchAyah(reference, selectedTranslationEdition()),
      fetchTafsirJsonWithWait("/api/tafsir/verse?reference=" + encodeURIComponent(reference))
    ]);

    verseBox.replaceChildren();
    const verseCard = document.createElement("section");
    verseCard.className = "comparison-panel";
    const verseHeading = document.createElement("h4");
    verseHeading.textContent = "متن آیه " + ayah + " سوره " + surahName;
    verseCard.appendChild(verseHeading);
    const arabicLabel = document.createElement("strong");
    arabicLabel.textContent = "متن عربی قرآن";
    verseCard.appendChild(arabicLabel);
    const arabicText = document.createElement("p");
    arabicText.className = "verse-arabic";
    arabicText.dir = "rtl";
    arabicText.lang = "ar";
    arabicText.textContent = arabicResult.status === "fulfilled"
      ? arabicResult.value.text
      : "متن عربی دریافت نشد: " + (arabicResult.reason?.message || "");
    verseCard.appendChild(arabicText);
    const translationLabel = document.createElement("strong");
    translationLabel.textContent = "ترجمه فارسی — " + selectedTranslationLabel();
    verseCard.appendChild(translationLabel);
    const translationText = document.createElement("p");
    translationText.dir = "rtl";
    translationText.lang = "fa";
    translationText.textContent = translationResult.status === "fulfilled"
      ? translationResult.value.text
      : "ترجمه دریافت نشد: " + (translationResult.reason?.message || "");
    verseCard.appendChild(translationText);
    const referenceLabel = document.createElement("p");
    referenceLabel.className = "muted";
    referenceLabel.textContent = "ارجاع دقیق: " + reference;
    verseCard.appendChild(referenceLabel);
    verseBox.appendChild(verseCard);

    if (tafsirResponse.status !== "fulfilled") throw tafsirResponse.reason;
    const data = tafsirResponse.value;
    if (!data || typeof data !== "object") throw new Error("پاسخ بانک تفاسیر معتبر نیست.");

    const sourceNames = [
      { name: "۱. تفسیر نور — محسن قرائتی", key: "تفسیر نور" },
      { name: "۲. تفسیر نمونه — آیت‌الله مکارم شیرازی و همکاران", key: "تفسیر نمونه" },
      { name: "۳. تفسیر المیزان — علامه طباطبایی", key: "المیزان" },
      { name: "مجمع‌البیان — فضل بن حسن طبرسی", key: "مجمع‌البیان" }
    ];
    const availableSources = {};
    sourceNames.forEach(item => {
      const value = data.sources && data.sources[item.key];
      if (typeof value === "string" && value.trim()) availableSources[item.key] = value.trim();
    });

    panels.replaceChildren();
    const analysisPanel = document.createElement("section");
    analysisPanel.className = "comparison-panel";
    analysisPanel.style.gridColumn = "1 / -1";
    const analysisHeading = document.createElement("h4");
    analysisHeading.textContent = "✦ شباهت‌ها، تفاوت‌ها و جمع‌بندی پژوهشی";
    analysisPanel.appendChild(analysisHeading);
    const analysisStatus = document.createElement("p");
    analysisStatus.className = "muted";
    analysisStatus.textContent = "متن منابع بازیابی شد: " +
      (Object.keys(availableSources).join("، ") || "متنی در بانک موجود نیست") +
      "؛ در حال اجرای تحلیل خودکار...";
    analysisPanel.appendChild(analysisStatus);
    const analysisOutput = document.createElement("div");
    analysisOutput.dir = "rtl";
    analysisOutput.className = "tafsir-readable-text";
    analysisOutput.textContent = "در حال تحلیل تطبیقی...";
    analysisPanel.appendChild(analysisOutput);
    const sourceHeading = document.createElement("h4");
    sourceHeading.textContent = "متن منابع اصلیِ بازیابی‌شده";
    sourceHeading.style.gridColumn = "1 / -1";
    panels.appendChild(sourceHeading);
    sourceNames.forEach(item => {
      const panel = document.createElement("section");
      panel.className = "comparison-panel";
      const heading = document.createElement("h4");
      heading.textContent = item.name;
      panel.appendChild(heading);
      if (availableSources[item.key]) {
        appendReadableTafsirText(panel, availableSources[item.key]);
      } else {
        const missing = document.createElement("p");
        missing.className = "muted";
        missing.textContent = "برای این آیه متن قابل‌استنادی از این منبع در بانک داخلی فعلی بازیابی نشد؛ این به معنی نبود تفسیر در کتاب نیست.";
        panel.appendChild(missing);
      }
      panels.appendChild(panel);
    });
    // جمع‌بندی تطبیقی باید بعد از نمایش هر سه تفسیر بیاید.
    panels.appendChild(analysisPanel);

    if (Object.keys(availableSources).length < 2) {
      analysisOutput.textContent =
        "برای مقایسه مستند، متن دست‌کم دو تفسیر لازم است. در حال حاضر فقط " +
        (Object.keys(availableSources).join("، ") || "هیچ متن تفسیری") +
        " بازیابی شد؛ بنابراین برای جلوگیری از ساختن شباهت یا تفاوت، جمع‌بندی تطبیقی ارائه نمی‌شود.";
      analysisStatus.textContent = "تحلیل متوقف شد: شواهد منبعی کافی نیست.";
      return;
    }

    try {
      const response = await fetch("/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verse: reference, sources: availableSources })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "سرویس تحلیل پاسخ نداد.");
      analysisOutput.textContent = result.answer || "پاسخ تحلیلی خالی دریافت شد.";
      analysisStatus.textContent =
        "تحلیل بر پایه " + Object.keys(availableSources).length +
        " متن بازیابی‌شده انجام شد. بخش‌های فاقد متن از مقایسه کنار گذاشته شدند.";
    } catch (error) {
      analysisOutput.textContent =
        "متن منابع در دسترس است، اما سرویس تحلیل هوشمند فعلاً اجرا نشد: " +
        error.message +
        "\n\nبرای حفظ امانت علمی، شباهت‌ها و تفاوت‌ها به‌صورت خودکار حدس زده نمی‌شوند. متن هر منبع در ادامه برای مطالعه موجود است.";
      analysisStatus.textContent = "بازیابی منابع موفق بود؛ تحلیل هوشمند موقتاً در دسترس نیست.";
    }
    note.textContent =
      "ابتدا متن آیه و منابع بازیابی‌شده نمایش داده می‌شوند؛ سپس تحلیل هوشمند، دیدگاه هر منبع، نقاط اشتراک، اختلاف‌ها و جمع‌بندی را فقط بر پایه شواهد موجود ارائه می‌کند.";
  } catch (error) {
    panels.replaceChildren();
    const message = document.createElement("p");
    message.textContent = "خطا در بازیابی و مقایسه تفاسیر: " + error.message;
    panels.appendChild(message);
    note.textContent = "بازیابی منابع کامل نشد.";
  }
}

async function loadTafsirCoverage() {
  const box = document.getElementById("tafsirCoverageReport");
  if (!box) return;
  box.textContent = "در حال بررسی پایگاه داده تفاسیر برای تمام ۶۲۳۶ آیه...";
  try {
    const response = await fetch("/api/tafsir/coverage", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "دریافت گزارش ممکن نشد.");
    box.replaceChildren();
    const intro = document.createElement("p");
    intro.textContent = "دامنه بررسی: " + Number(data.totalVerses).toLocaleString("fa-IR") +
      " آیه در " + Number(data.totalSurahs).toLocaleString("fa-IR") +
      " سوره. معیار: وجود پیوند آیه به متن غیرخالی در پایگاه داده.";
    box.appendChild(intro);
    (data.sources || []).forEach(function(source) {
      const item = document.createElement("div");
      item.style.padding = "10px";
      item.style.margin = "8px 0";
      item.style.border = "1px solid #dce5dc";
      item.style.borderRadius = "10px";
      const names = {mizan:"المیزان",nemuneh:"تفسیر نمونه",noor:"تفسیر نور"};
      const heading = document.createElement("strong");
      heading.textContent = names[source.key] || source.key;
      item.appendChild(heading);
      const detail = document.createElement("p");
      detail.textContent = source.status === "not_ready"
        ? "بانک آماده نیست؛ شمارش قابل اتکا انجام نشد."
        : Number(source.coveredVerses || 0).toLocaleString("fa-IR") + " آیه دارای متن از " +
          Number(source.totalVerses || data.totalVerses).toLocaleString("fa-IR") +
          " (" + Number(source.coveragePercent || 0).toLocaleString("fa-IR") + "٪)؛ " +
          Number(source.missingVerses || 0).toLocaleString("fa-IR") + " آیه بدون متن ثبت‌شده.";
      item.appendChild(detail);
      if (Array.isArray(source.errors) && source.errors.length) {
        const warning = document.createElement("p");
        warning.className = "muted";
        warning.textContent = "هشدار ساختار داده: " + source.errors.join("؛ ");
        item.appendChild(warning);
      }
      box.appendChild(item);
    });
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent = data.methodology || "این گزارش فقط وجود متن را می‌سنجد و جایگزین بررسی علمی منبع نیست.";
    box.appendChild(note);
  } catch (error) {
    box.textContent = "گزارش پوشش تفاسیر دریافت نشد: " + error.message;
  }
}

function searchTafsirReference() {
  const field = document.getElementById("tafsirDirectReference");
  const raw = String(field.value || "").trim();
  const normalizedDigits = raw
    .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const match = normalizedDigits.match(/(?:آیه\s*)?(\d{1,3})\s*(?:از\s*)?(?:سوره\s*)?(.+)|(.+?)\s+آیه\s*(\d{1,3})/i);
  if (!match) {
    alert("نشانی را به شکل «آیه ۸۰ سوره بقره» وارد کنید.");
    field.focus();
    return;
  }
  const ayah = Number(match[1] || match[4]);
  const surahText = String(match[2] || match[3] || "").replace(/^سوره\s*/, "").trim();
  const surah = resolveSurah(surahText);
  if (!surah || !Number.isInteger(ayah) || ayah < 1) {
    alert("نام سوره یا شماره آیه معتبر نیست. نمونه: آیه ۸۰ سوره بقره");
    field.focus();
    return;
  }
  const counts = [7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6];
  if (ayah > counts[surah - 1]) {
    alert("این سوره فقط " + counts[surah - 1] + " آیه دارد.");
    field.focus();
    return;
  }
  openTafsirComparison(surah, ayah, surahNames[surah - 1]);
}

function closeTafsirComparison() {
  document.getElementById("comparisonModal").style.display = "none";
  document.getElementById("comparisonPanels").replaceChildren();
  document.body.style.overflow = "";
}

document.getElementById("tafsirSurah").addEventListener("keydown", function(event) {
  if (event.key === "Enter") openTafsir("noor");
});

function openSmartCompare(reference, surahName) {
  document.getElementById("compareVerse").value =
    reference + " — " + surahName;
  document.getElementById("smartCompareResult").textContent =
    "سامانه ابتدا متن آیه را از بانک‌های آماده‌شده المیزان، نمونه و نور بازیابی می‌کند. اگر متنی در دسترس نباشد، می‌توانید متن منبع را دستی وارد کنید.";
  document.getElementById("smartCompareModal").style.display = "block";
  document.body.style.overflow = "hidden";
}

function closeSmartCompare() {
  document.getElementById("smartCompareModal").style.display = "none";
  document.body.style.overflow = "";
}

async function waitForTafsirBanks() {
  const started = Date.now();
  while (Date.now() - started < 120000) {
    const response = await fetch("/api/tafsir/status", { cache: "no-store" });
    if (!response.ok) throw new Error("وضعیت بانک‌های تفسیر دریافت نشد.");
    const data = await response.json();
    if (!(data.books || []).some(book => book.status === "preparing")) return data;
    document.getElementById("smartCompareResult").textContent =
      "بانک‌های تفسیری هنوز در حال آماده‌سازی‌اند؛ پس از آماده‌شدن متن‌ها، تحلیل خودکار آغاز می‌شود...";
    await new Promise(resolve => setTimeout(resolve, 4000));
  }
  throw new Error("آماده‌سازی بانک‌های تفسیر بیش از دو دقیقه طول کشید.");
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
    await waitForTafsirBanks();
    const response = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verse, sources })
    });
    const data = await response.json();
    if (!response.ok) throw new Error((data.error || "تحلیل انجام نشد.") + (data.details ? "\nجزئیات فنی: " + data.details : ""));
    result.textContent = data.answer || "پاسخی دریافت نشد.";
  } catch (error) {
    result.replaceChildren();
    const warning = document.createElement("p");
    warning.className = "muted";
    warning.textContent = "سرویس تحلیل هوشمند در دسترس نبود: " + error.message +
      "؛ برای اینکه مطالعه متوقف نشود، متن‌های تفسیری موجود را بدون ادعای تحلیل هوشمند نمایش می‌دهیم.";
    result.appendChild(warning);
    const match = verse.match(/(\d{1,3})\s*[:：/]\s*(\d{1,3})/);
    if (match) {
      try {
        const data = await fetchTafsirJsonWithWait("/api/tafsir/verse?reference=" +
          encodeURIComponent(match[1] + ":" + match[2]));
        const names = ["تفسیر نور", "تفسیر نمونه", "المیزان"];
        names.forEach(function(name) {
          const text = data.sources && data.sources[name];
          if (!text) return;
          const panel = document.createElement("section");
          panel.className = "comparison-panel";
          const heading = document.createElement("h4");
          heading.textContent = name;
          panel.appendChild(heading);
          appendReadableTafsirText(panel, text);
          result.appendChild(panel);
        });
        if (!Object.keys(data.sources || {}).length) {
          const empty = document.createElement("p");
          empty.textContent = "برای این آیه متنی از بانک‌های تفسیری آماده‌شده پیدا نشد.";
          result.appendChild(empty);
        }
      } catch (fallbackError) {
        const detail = document.createElement("p");
        detail.textContent = "بازیابی متن منابع نیز ناموفق بود: " + fallbackError.message;
        result.appendChild(detail);
      }
    }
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
        verse: verse,
        sources: Array.from(document.querySelectorAll('input[name="askSource"]:checked')).map(input => input.value)
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error((data.error || "ارتباط با دستیار برقرار نشد.") + (data.details ? "\nجزئیات فنی: " + data.details : ""));
    }

    chat.replaceChildren();
    const answerBox = document.createElement("p");
    answerBox.textContent = data.answer || "پاسخی از دستیار دریافت نشد.";
    chat.appendChild(answerBox);
    if (data.context && data.context.reference) {
      const used = (data.context.tafsirSources || []).join("، ") || "متن تفسیری بازیابی نشد";
      const meta = document.createElement("p");
      meta.className = "muted";
      meta.textContent = "پرونده داخلی آیه " + data.context.reference +
        " — تفاسیر بازیابی‌شده: " + used +
        "؛ گزارش‌های شأن نزول: " + Number(data.context.asbabCount || 0) +
        "؛ نقل‌های روایی: " + Number(data.context.hadithCount || 0) +
        ". نبود رکورد به معنی نبود گزارش در همه منابع نیست.";
      chat.appendChild(meta);
    }
    if (data.sourceTexts && Object.keys(data.sourceTexts).length) {
      Object.entries(data.sourceTexts).forEach(function(entry) {
        const panel = document.createElement("section");
        panel.className = "comparison-panel";
        const heading = document.createElement("h4");
        heading.textContent = entry[0];
        panel.appendChild(heading);
        appendReadableTafsirText(panel, entry[1]);
        chat.appendChild(panel);
      });
    }
    if (Array.isArray(data.sources) && data.sources.length) {
      const heading = document.createElement("h3");
      heading.textContent = "منابع بازیابی‌شده برای این پرسش";
      chat.appendChild(heading);
      data.sources.forEach(function(source) {
        const panel = document.createElement("section");
        panel.className = "source-result";
        const title = document.createElement("h4");
        title.textContent = source.title || "منبع داخلی";
        const body = document.createElement("p");
        body.textContent = source.text || "متن در دسترس نیست.";
        panel.append(title, body);
        if (source.sourceUrl && (source.sourceUrl.startsWith("https://") || source.sourceUrl.startsWith("http://"))) {
          const sourceLink = document.createElement("a");
          sourceLink.href = source.sourceUrl;
          sourceLink.target = "_blank";
          sourceLink.rel = "noopener noreferrer";
          sourceLink.textContent = "مشاهده رکورد در منبع اصلی";
          panel.appendChild(sourceLink);
        }
        if (source.reference) {
          const ref = document.createElement("p");
          ref.className = "muted";
          ref.textContent = "ارجاع ثبت‌شده: " + source.reference;
          panel.appendChild(ref);
        }
        if (source.notice) {
          const note = document.createElement("p");
          note.className = "muted";
          note.textContent = source.notice;
          panel.appendChild(note);
        }
        chat.appendChild(panel);
      });
    }
    if (data.sourceContext) {
      const details = document.createElement("details");
      details.style.cssText = "margin-top:12px;border:1px solid #e1e8dc;border-radius:12px;padding:10px;background:#f8faf5";
      const summary = document.createElement("summary");
      summary.textContent = "نمایش متن زمینه پژوهشی بازیابی‌شده از بانک داخلی";
      summary.style.cursor = "pointer";
      const pre = document.createElement("pre");
      pre.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;line-height:2;font:inherit";
      pre.textContent = data.sourceContext;
      details.append(summary, pre);
      chat.appendChild(details);
    }

  } catch (error) {
    chat.textContent = "خطا: " + error.message;
  } finally {
    button.disabled = false;
    button.textContent = "ارسال پرسش";
  }
}



async function checkAIStatus() {
  const box = document.getElementById("aiStatus");
  const button = document.getElementById("checkAIButton");
  button.disabled = true;
  button.textContent = "در حال بررسی...";
  box.textContent = "در حال بررسی دسترسی سرور به ارائه‌دهنده هوش مصنوعی و اعتبار کلید تنظیم‌شده...";
  try {
    const response = await fetch("/api/ai/status", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) {
      box.textContent = "نتیجه: " + (data.error || "بررسی ناموفق بود.") +
        (data.providerStatus ? "\nکد پاسخ ارائه‌دهنده: " + data.providerStatus : "") +
        (data.model ? "\nمدل تنظیم‌شده: " + data.model : "");
      return;
    }
    box.textContent = "اتصال به سرویس هوش مصنوعی: برقرار\nارائه‌دهنده: " + (data.provider || "تنظیم‌شده") + "\\nکلید و درخواست آزمایشی: تأیید شد\nمدل تنظیم‌شده: " +
      data.model + "\nپاسخ آزمایشی: " + (data.testResponse || "دریافت شد");
  } catch (error) {
    box.textContent = "بررسی اتصال به سرویس هوش مصنوعی ناموفق بود: " + error.message;
  } finally {
    button.disabled = false;
    button.textContent = "بررسی اتصال هوش مصنوعی";
  }
}

let hadithFilterOptionsLoaded = false;
const hadithFilterSelections = { category: new Set(), source: new Set(), imam: new Set() };
const hadithFilterFields = { category: "category", source: "sourceBook", imam: "imam" };
const hadithCategoryLabels = {
  tafsir_narration: "روایت تفسیری",
  asbab_al_nuzul: "شأن نزول",
  fiqh_narration: "روایت فقهی",
  theological_narration: "روایت اعتقادی"
};

function flattenHadithTranslation(value) {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(flattenHadithTranslation).filter(Boolean).join(" ");
  if (typeof value === "object") return Object.values(value).map(flattenHadithTranslation).filter(Boolean).join(" ");
  return String(value);
}

function appendHadithArabicDetails(card, item) {
  const details = document.createElement("details");
  details.style.cssText = "margin-top:10px;border-top:1px solid #e3e9df;padding-top:8px";
  const summary = document.createElement("summary");
  summary.textContent = "مشاهده متن عربی اصلی روایت (اختیاری)";
  summary.style.cssText = "cursor:pointer;font-weight:600";
  details.appendChild(summary);
  const arabic = document.createElement("p");
  arabic.dir = "rtl";
  arabic.lang = "ar";
  arabic.style.cssText = "font-family:serif;line-height:2.2;text-align:justify;white-space:pre-wrap";
  arabic.textContent = item.arabicText || "متن عربی در رکورد منبع ثبت نشده است.";
  details.appendChild(arabic);
  card.appendChild(details);
}

function appendHadithPersianTranslation(card, item) {
  const translations = item.translations && typeof item.translations === "object" ? item.translations : {};
  const machineText = flattenHadithTranslation(translations.fa_ai);
  const sourcePersianText = flattenHadithTranslation(translations.fa);
  const existingText = machineText || sourcePersianText;
  const isMachine = Boolean(machineText || item.machineTranslation?.status === "machine_translation_unreviewed");
  const panel = document.createElement("div");
  panel.className = "verse-translation";
  panel.style.marginTop = "10px";
  const heading = document.createElement("strong");
  heading.textContent = isMachine
    ? "ترجمه فارسی کمکی هوش مصنوعی (بازبینی‌نشده)"
    : existingText ? "ترجمه فارسی ثبت‌شده در داده منبع" : "متن فارسی روایت";
  panel.appendChild(heading);
  const text = document.createElement("p");
  text.dir = "rtl";
  text.lang = "fa";
  text.style.cssText = "line-height:2;text-align:justify;white-space:pre-wrap;margin:8px 0";
  text.textContent = existingText || "برای این روایت هنوز ترجمه فارسی ثبت نشده است. با دکمه زیر می‌توان ترجمه کمکی هوش مصنوعی را درخواست کرد.";
  panel.appendChild(text);
  if (isMachine || item.machineTranslation?.notice) {
    const notice = document.createElement("p");
    notice.className = "muted";
    notice.textContent = item.machineTranslation?.notice ||
      "این ترجمه با هوش مصنوعی تولید شده، ترجمه چاپیِ تأییدشده نیست و به بازبینی علمی نیاز دارد.";
    panel.appendChild(notice);
  }
  card.appendChild(panel);

  if (!existingText || isMachine) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.style.marginTop = "8px";
    button.textContent = existingText ? "بازترجمه روان فارسی" : "دریافت ترجمه فارسی این روایت";
    button.addEventListener("click", async function() {
      button.disabled = true;
      button.textContent = "در حال ترجمه از عربی به فارسی...";
      try {
        const response = await fetch("/api/hadith-library/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookId: item.sourceId, recordId: item.id })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "ترجمه فارسی روایت انجام نشد.");
        const translated = String(data.translation?.text || "").trim();
        if (!translated) throw new Error("ترجمه فارسی خالی دریافت شد.");
        heading.textContent = "ترجمه فارسی کمکی هوش مصنوعی (بازبینی‌نشده)";
        text.textContent = translated;
        const notice = document.createElement("p");
        notice.className = "muted";
        notice.textContent = data.translation.notice ||
          "این ترجمه ماشینی است و پیش از استناد علمی باید بازبینی شود.";
        panel.appendChild(notice);
        button.remove();
      } catch (error) {
        button.disabled = false;
        button.textContent = "تلاش دوباره برای دریافت ترجمه فارسی";
        let errorText = panel.querySelector(".hadith-translation-error");
        if (!errorText) {
          errorText = document.createElement("p");
          errorText.className = "muted hadith-translation-error";
          panel.appendChild(errorText);
        }
        errorText.textContent = error.message;
      }
    });
    panel.appendChild(button);
  }

  appendHadithArabicDetails(card, item);
}
async function loadHadithFilterOptions() {
  const box = document.getElementById("hadithFilters");
  if (!box || hadithFilterOptionsLoaded) return;
  const status = document.getElementById("hadithFilterStatus");
  if (status) status.textContent = "در حال خواندن گزینه‌های موجود در بانک روایات...";
  try {
    const response = await fetch("/data/hadith.json", { cache: "no-store" });
    if (!response.ok) throw new Error("بانک آفلاین روایات دریافت نشد.");
    const bank = await response.json();
    const records = Array.isArray(bank.records) ? bank.records : [];
    let sourceCatalog = { sources: [] };
    try {
      const catalogResponse = await fetch("/data/hadith-sources.json", { cache: "no-store" });
      if (catalogResponse.ok) sourceCatalog = await catalogResponse.json();
    } catch (_) {}
    const groups = [
      ["category", "category", "hadithCategoryChoices"],
      ["source", "sourceBook", "hadithSourceChoices"],
      ["imam", "imam", "hadithImamChoices"]
    ];
    groups.forEach(([kind, field, targetId]) => {
      const target = document.getElementById(targetId);
      if (!target) return;
      target.replaceChildren();
      const primaryBookOptions = [
        ["al-kafi", "الکافی"],
        ["man-la-yahduruhu-al-faqih", "من لا یحضره الفقیه"],
        ["tahdhib-al-ahkam", "تهذیب الأحکام"],
        ["al-istibsar", "الاستبصار"]
      ];
      const values = kind === "source"
        ? primaryBookOptions.map(item => item[0])
        : [...new Set(records.map(item => String(item[field] || "").trim()).filter(Boolean))]
            .sort((a,b) => a.localeCompare(b, "fa"));
      values.forEach(value => {
        const label = document.createElement("label");
        label.style.cssText = "display:flex;align-items:flex-start;gap:8px;padding:5px 2px;line-height:1.9;cursor:pointer";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.value = value;
        input.checked = hadithFilterSelections[kind].has(value);
        input.style.cssText = "margin-top:7px;flex:0 0 auto";
        input.addEventListener("change", () => {
          if (input.checked) hadithFilterSelections[kind].add(value);
          else hadithFilterSelections[kind].delete(value);
          updateHadithFilterSummary();
        });
        const text = document.createElement("span");
        if (kind === "source") {
          const source = primaryBookOptions.find(item => item[0] === value);
          text.textContent = source ? source[1] : value;
        } else {
          text.textContent = kind === "category" ? (hadithCategoryLabels[value] || value) : value;
        }
        label.append(input, text);
        target.appendChild(label);
      });
      const details = target.closest("details");
      if (details) details.querySelector("summary").textContent =
        (kind === "category" ? "دسته‌بندی روایت‌ها" : kind === "source" ? "کتاب و مأخذ" : "امام یا انتساب") +
        " (" + values.length.toLocaleString("fa-IR") + " گزینه)";
    });
    hadithFilterOptionsLoaded = true;
    if (status) status.textContent = "فهرست چهار کتاب از کتابخانه اصلی است؛ دسته‌ها و انتساب‌ها از " +
      records.length.toLocaleString("fa-IR") +
      " رکورد بانک پژوهشی استخراج شده‌اند. فیلترها سمت سرور و روی کل نتایج جست‌وجو اعمال می‌شوند؛ اگر یک کتاب دسته یا انتسابی را در داده خود ثبت نکرده باشد، آن فیلتر نتیجه‌ای از آن کتاب برنمی‌گرداند.";
    updateHadithFilterSummary();
  } catch (error) {
    if (status) status.textContent = "بارگذاری فیلترها ناموفق بود: " + error.message;
  }
}

function updateHadithFilterSummary() {
  const summary = document.getElementById("hadithFilterSelectionSummary");
  if (!summary) return;
  const count = Object.values(hadithFilterSelections).reduce((total, set) => total + set.size, 0);
  summary.textContent = count
    ? count.toLocaleString("fa-IR") + " انتخاب فعال است."
    : "همه روایاتِ مرتبط نمایش داده می‌شوند؛ هیچ فیلتری اعمال نشده است.";
}

function clearHadithFilters() {
  Object.values(hadithFilterSelections).forEach(set => set.clear());
  document.querySelectorAll("#hadithFilters input[type=checkbox]").forEach(input => { input.checked = false; });
  updateHadithFilterSummary();
}

function applyHadithFilters(records) {
  const sourceAliases = {
    "al-kafi": ["الکافی", "الكافي"],
    "man-la-yahduruhu-al-faqih": ["من لا یحضره الفقیه", "من لا يحضره الفقيه"],
    "tahdhib-al-ahkam": ["تهذیب الأحکام", "تهذيب الأحكام"],
    "al-istibsar": ["الاستبصار", "الاستبصار"],
    "prophets-imams": []
  };
  return (records || []).filter(item => Object.entries(hadithFilterFields).every(([kind, field]) => {
    const selected = hadithFilterSelections[kind];
    if (selected.size === 0) return true;
    const value = String(item[field] || "").trim();
    if (kind !== "source") return selected.has(value);
    return [...selected].some(id => {
      if (id === "prophets-imams") return Boolean(item.imam);
      return (sourceAliases[id] || []).some(alias => value.includes(alias));
    });
  }));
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
  const hadithFilters = document.getElementById("hadithFilters");
  if (hadithFilters) {
    hadithFilters.hidden = activeResearchType !== "hadith";
    if (activeResearchType === "hadith") loadHadithFilterOptions();
  }
  document.getElementById("researchResult").textContent =
    activeResearchType === "hadith"
      ? "کتابخانه روایات آفلاین انتخاب شد. می‌توانی نشانی آیه یا یک موضوع را جست‌وجو کنی."
      : "شاخه «" + (labels[activeResearchType] || "پژوهش") + "» انتخاب شد. برای آغاز، دکمه شروع پژوهش را بزنید.";
  document.getElementById("history").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadOfflinePrimaryHadithRecords(reference) {
  const bookIds = ["al-kafi", "man-la-yahduruhu-al-faqih", "tahdhib-al-ahkam", "al-istibsar"];
  const matches = [];
  const ref = String(reference || "").trim();
  function hasReference(record) {
    for (const paths of Object.values(record.relations || {})) {
      for (const item of (Array.isArray(paths) ? paths : [])) {
        const match = String(item).match(/quran[:/](\d{1,3})[:/](\d{1,3})/);
        if (match && Number(match[1]) + ":" + Number(match[2]) === ref) return "پیوند ثبت‌شده در روابط منبع";
      }
    }
    for (const item of (record.relatedQuran || [])) {
      if (String(item.ref || "") === ref) return item.relationship || "پیوند موضوعی";
    }
    return "";
  }
  for (const bookId of bookIds) {
    try {
      const response = await fetch("/api/hadith-library/book/" + bookId, { cache: "no-store" });
      if (!response.ok) continue;
      const bank = await response.json();
      for (const record of (bank.records || [])) {
        const relation = hasReference(record);
        if (!relation) continue;
        const chain = record.narratorChain;
        const chainText = typeof chain === "string" ? chain :
          Array.isArray(chain && chain.parts) ? chain.parts.map(part => part.text || "").filter(Boolean).join("، ") :
          Array.isArray(chain) ? chain.map(part => typeof part === "string" ? part : part.text || "").filter(Boolean).join("، ") : "";
        matches.push({
          id: record.id,
          verse: ref,
          category: "primary_hadith",
          imam: "در داده ساختاریافته مشخص نشده",
          summary: record.arabicText || "متن عربی در داده موجود نیست.",
          sourceBook: record.sourceBook || bank.title || bookId,
          sourceLocator: [record.volume ? "جلد " + record.volume : "", record.chapterTitle || "", record.path || ""].filter(Boolean).join("، "),
          narratorChain: chainText || "در داده دریافت‌شده مشخص نشده",
          chainStatus: "ارزیابی رجالی مستقل انجام نشده است.",
          sourceUrl: record.sourceUrl || "",
          researchNote: "نوع پیوند آیه در داده منبع: " + relation + "؛ پیوند موضوعی به‌تنهایی نقل مستقیم آیه در متن روایت را ثابت نمی‌کند."
        });
      }
    } catch (_) {}
  }
  return matches;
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
      const dbResponse = await fetch("/api/banks/asbab", { cache: "no-store" });
      if (!dbResponse.ok) throw new Error("بانک اطلاعات شأن نزول بارگذاری نشد.");
      const database = await dbResponse.json();
      const surahInput = reference.replace(/^سوره\s*/i, "").split(/[：:]/)[0].trim();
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
      const referenceMatch = reference.match(/[：:]\s*([0-9۰-۹٠-٩]+)(?:\s*[-–]\s*([0-9۰-۹٠-٩]+))?/);
      const toLatin = value => String(value || "").replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
      const requestedAyah = referenceMatch ? Number(toLatin(referenceMatch[1])) : null;
      const requestedEnd = referenceMatch && referenceMatch[2] ? Number(toLatin(referenceMatch[2])) : requestedAyah;
      const allReports = Array.isArray(record.reports) ? record.reports : [];
      const reports = requestedAyah ? allReports.filter(item => {
        return String(item.verse || "").split(";").some(part => {
          const match = part.trim().match(/^(\d+):(\d+)(?:-(\d+))?$/);
          if (!match || Number(match[1]) !== surahNumber) return false;
          const first = Number(match[2]), last = Number(match[3] || match[2]);
          return requestedAyah <= last && requestedEnd >= first;
        });
      }) : allReports;
      if (!reports.length) {
        const status = requestedAyah ? "not_reviewed" : (record.status || "not_reviewed");
        const statusMessage = status === "no_reliable_report_found"
          ? "در منابعی که صریحاً بررسی شده‌اند، گزارش قابل اتکایی برای این محدوده یافت نشده است؛ این نتیجه مطلق درباره همه منابع نیست."
          : status === "not_reviewed"
            ? (requestedAyah ? "این آیه هنوز پرونده بررسی مستقل و منبع‌محور ندارد." : "این سوره هنوز بررسی منبع‌محور نشده است.")
            : "در بانک فعلی گزارشی برای این آیه ثبت نشده است.";
        result.textContent = (requestedAyah ? "شأن نزول آیه " + surahNumber + ":" + requestedAyah : "شأن نزول سوره " + record.name) +
          "\n\nوضعیت پژوهش: " + statusMessage +
          "\n\nتوجه: ثبت‌نشدن گزارش به معنی اثبات نبود شأن نزول نیست. هیچ گزارشی برای پرکردن خلأ ساخته نمی‌شود.";
        return;
      }
      result.textContent = (requestedAyah ? "گزارش‌های ثبت‌شده برای آیه " + surahNumber + ":" + requestedAyah : "گزارش‌های ثبت‌شده برای سوره " + record.name) +
        "\n\n" + reports.map((item, index) =>
          (index + 1) + ") محدوده آیات: " + (item.verse || "در منبع مشخص نشده") +
          "\n\nگزارش: " + item.summary + "\n\nمنبع ثبت‌شده: " + item.source +
          "\n\nارزیابی: " + item.reliability +
          (item.scope ? "\n\nنکته پژوهشی: " + item.scope : "")
        ).join("\n\n--------------------\n\n") +
        "\n\nیادآوری: نقل شدن یک گزارش به‌تنهایی به معنای اعتبار سند آن نیست.";
      return;
    }
    if (activeResearchType === "topic") {
      const surahInput = reference.replace(/^سوره\\s*/i, "").trim();
      const surahNumber = resolveSurah(surahInput);
      if (surahNumber) {
        const response = await fetch("/api/research/surah?number=" + encodeURIComponent(surahNumber) + "&kind=overview", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "نمای کلی پژوهش سوره دریافت نشد.");
        result.replaceChildren();
        const heading = document.createElement("h3");
        heading.textContent = "پرونده پژوهشی سوره " + (data.name || surahNames[surahNumber - 1]);
        result.appendChild(heading);
        const counts = document.createElement("p");
        counts.textContent = "گزارش‌های شأن نزول: " + Number(data.counts?.asbab || 0) +
          " | روایات تفسیری: " + Number(data.counts?.hadith || 0) +
          " | منابع تفسیری دارای متن: " + Number(data.counts?.tafsirSources || 0);
        result.appendChild(counts);

        const addGroup = function(titleText, items, renderItem) {
          const section = document.createElement("section");
          section.className = "comparison-panel";
          const title = document.createElement("h4");
          title.textContent = titleText + " (" + items.length + ")";
          section.appendChild(title);
          if (!items.length) {
            const empty = document.createElement("p");
            empty.textContent = "در بانک داخلی فعلی رکوردی برای این سوره ثبت نشده است.";
            section.appendChild(empty);
          } else {
            items.forEach(function(item, index) {
              const entry = document.createElement("div");
              entry.style.cssText = "padding:10px 0;border-bottom:1px solid #e8eee8";
              const label = document.createElement("strong");
              label.textContent = (index + 1) + ". " + (item.verse || "ارجاع ثبت نشده");
              entry.appendChild(label);
              const summary = document.createElement("p");
              summary.textContent = item.summary || "خلاصه ثبت نشده است.";
              entry.appendChild(summary);
              const source = document.createElement("p");
              source.className = "muted";
              source.textContent = renderItem(item);
              entry.appendChild(source);
              if (item.sourceUrl) {
                const link = document.createElement("a");
                link.href = item.sourceUrl;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = "مشاهده موضع منبع";
                entry.appendChild(link);
              }
              section.appendChild(entry);
            });
          }
          result.appendChild(section);
        };
        addGroup("شأن نزول", (data.asbab && data.asbab.reports) || [], item =>
          "منبع: " + (item.source || "نامشخص") + " | ارزیابی: " + (item.reliability || "ثبت نشده"));
        addGroup("روایات تفسیری", (data.hadith && data.hadith.records) || [], item =>
          "امام/راوی: " + (item.imam || "ثبت نشده") + " | منبع: " + (item.sourceBook || "نامشخص") +
          " | وضعیت سند: " + (item.chainStatus || "بررسی نشده") +
          (item.sourceLocator ? " | نشانی: " + item.sourceLocator : ""));
        const tafsirSection = document.createElement("section");
        tafsirSection.className = "comparison-panel";
        const tafsirTitle = document.createElement("h4");
        tafsirTitle.textContent = "کتابخانه تفاسیر";
        tafsirSection.appendChild(tafsirTitle);
        const tafsirEntries = Object.entries(data.tafsirCounts || {});
        if (!tafsirEntries.length) {
          const empty = document.createElement("p");
          empty.textContent = "در حال حاضر متن تفسیری از بانک‌های فعال برای این سوره بازیابی نشد.";
          tafsirSection.appendChild(empty);
        } else {
          tafsirEntries.forEach(([name, count]) => {
            const line = document.createElement("p");
            line.textContent = name + ": متن " + count + " آیه در بانک داخلی موجود است.";
            tafsirSection.appendChild(line);
          });
        }
        result.appendChild(tafsirSection);
        const note = document.createElement("p");
        note.className = "muted";
        note.textContent = data.caution || "این نمای کلی فقط وضعیت بانک داخلی را نشان می‌دهد و به معنی جامع‌بودن منابع نیست.";
        result.appendChild(note);
        return;
      }
    }
    if (activeResearchType === "hadith") {
      const verseMatch = reference.match(/^\s*([0-9۰-۹٠-٩]+)\s*[:：/]\s*([0-9۰-۹٠-٩]+)\s*$/);
      const toLatin = value => String(value || "").replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
      const params = new URLSearchParams();
      if (verseMatch) params.set("reference", toLatin(verseMatch[1]) + ":" + toLatin(verseMatch[2]));
      else params.set("q", [reference, question].filter(Boolean).join(" "));
      params.set("book", (document.getElementById("primaryHadithBookFilter") || {}).value || "all");
      params.set("limit", "30");
      // فیلترهای انتخاب‌شده همراه هر درخواست به سرور فرستاده می‌شوند تا روی کل بانک اعمال شوند.
      ["category", "source", "imam"].forEach(function(kind) {
        const selected = [...hadithFilterSelections[kind]];
        if (selected.length) params.set(kind, selected.join("|"));
      });
      const response = await fetch("/api/hadith-library/search?" + params.toString(), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "جست‌وجو در کتابخانه حدیثی انجام نشد.");
      const records = data.records || [];
      result.replaceChildren();
      const intro = document.createElement("p");
      const selectedBook = (data.books || []).map(book => book.name).join("، ");
      intro.textContent = "نتایج جست‌وجو در " + (selectedBook || "کتابخانه حدیثی") + ": " +
        Number(data.total || 0).toLocaleString("fa-IR") + " رکورد. " +
        "صفحه " + Number(data.page || 1).toLocaleString("fa-IR") + " از " +
        Number(data.totalPages || 0).toLocaleString("fa-IR");
      result.appendChild(intro);
      records.forEach(function(item, index) {
        const card = document.createElement("section");
        card.className = "comparison-panel";
        const title = document.createElement("h4");
        title.textContent = (index + 1) + ". " + (item.sourceBook || "کتاب حدیثی") +
          (item.volume ? " | جلد " + item.volume : "") +
          (item.localNumber ? " | شماره " + item.localNumber : "");
        card.appendChild(title);
        if (item.chapterTitle || item.chapterPath) {
          const chapter = document.createElement("p");
          chapter.className = "muted";
          chapter.textContent = "باب: " + (item.chapterTitle || item.chapterPath);
          card.appendChild(chapter);
        }
        appendHadithPersianTranslation(card, item);
        const chain = document.createElement("p");
        chain.className = "muted";
        chain.textContent = "سلسله راویان: " + (item.narratorChain || "در داده منبع ثبت نشده");
        card.appendChild(chain);
        const status = document.createElement("p");
        status.className = "muted";
        status.textContent = "وضعیت: متن دیجیتال؛ نیازمند مقابله با چاپ و ارزیابی مستقل سند.";
        card.appendChild(status);
        if (item.sourceUrl) {
          const link = document.createElement("a");
          link.href = item.sourceUrl; link.target = "_blank"; link.rel = "noopener noreferrer";
          link.textContent = "مشاهده منبع دیجیتال";
          card.appendChild(link);
        }
        result.appendChild(card);
      });
      if (!records.length) {
        const empty = document.createElement("p");
        empty.textContent = "در متن دیجیتال دریافت‌شده نتیجه‌ای پیدا نشد. نبود نتیجه، به معنی نبود روایت در همه منابع نیست.";
        result.appendChild(empty);
      }
      const note = document.createElement("p");
      note.className = "muted"; note.textContent = data.note || "";
      result.appendChild(note);
      if (Number(data.totalPages) > Number(data.page)) {
        let currentPage = Number(data.page);
        const next = document.createElement("button");
        next.type = "button"; next.className = "secondary"; next.textContent = "نمایش صفحه بعد";
        next.addEventListener("click", async function() {
          params.set("page", String(currentPage + 1));
          next.disabled = true; next.textContent = "در حال دریافت...";
          try {
            const nextResponse = await fetch("/api/hadith-library/search?" + params.toString(), { cache: "no-store" });
            const nextData = await nextResponse.json();
            if (!nextResponse.ok) throw new Error(nextData.error || "صفحه بعد دریافت نشد.");
            next.remove();
            nextData.records.forEach(function(item, index) {
              const card = document.createElement("section"); card.className = "comparison-panel";
              const title = document.createElement("h4");
              title.textContent = (currentPage * 30 + index + 1) + ". " + item.sourceBook +
                (item.volume ? " | جلد " + item.volume : "") + (item.localNumber ? " | شماره " + item.localNumber : "");
              card.appendChild(title);
              appendHadithPersianTranslation(card, item);
              const chapter = document.createElement("p"); chapter.className = "muted";
              chapter.textContent = "باب: " + (item.chapterTitle || item.chapterPath || "ثبت نشده") +
                " | سلسله راویان: " + (item.narratorChain || "ثبت نشده") +
                " | وضعیت سند: نیازمند بررسی مستقل";
              card.appendChild(chapter); result.insertBefore(card, note);
            });
            currentPage = Number(nextData.page);
            params.set("page", String(currentPage + 1));
            if (Number(nextData.totalPages) > currentPage) {
              next.disabled = false; next.textContent = "نمایش صفحه بعد"; result.insertBefore(next, note);
            }
          } catch (error) {
            next.disabled = false;
            next.textContent = "تلاش دوباره برای صفحه بعد";
            let pageError = result.querySelector(".hadith-page-error");
            if (!pageError) {
              pageError = document.createElement("p");
              pageError.className = "muted hadith-page-error";
              result.insertBefore(pageError, note);
            }
            pageError.textContent = "دریافت صفحه بعد ناموفق بود: " + error.message;
          }
        });
        result.appendChild(next);
      }
      return;
    }
    if (activeResearchType === "scholars") {
      const verseMatch = reference.match(/^\s*([0-9۰-۹٠-٩]+)\s*[:：/]\s*([0-9۰-۹٠-٩]+)\s*$/);
      const surahInput = reference.replace(/^سوره\s*/i, "").trim();
      const surahNumber = verseMatch ? null : resolveSurah(surahInput);
      if (!verseMatch && !surahNumber) {
        result.textContent = "نام سوره یا نشانی آیه را وارد کنید؛ نمونه: بقره، آل‌عمران، ۲:۹۱ یا ۱۰۸.";
        return;
      }

      let data;
      if (surahNumber) {
        const response = await fetch("/api/research/surah?number=" + encodeURIComponent(surahNumber) + "&kind=" + encodeURIComponent(activeResearchType), { cache: "no-store" });
        data = await response.json();
        if (!response.ok) throw new Error(data.error || "پرونده پژوهشی سوره دریافت نشد.");
      } else {
        const latin = value => String(value).replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)).replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
        const verseRef = Number(latin(verseMatch[1])) + ":" + Number(latin(verseMatch[2]));
        const response = await fetch("/api/research/verse?reference=" + encodeURIComponent(verseRef), { cache: "no-store" });
        data = await response.json();
        if (!response.ok) {
          if (activeResearchType === "hadith") {
            const offlineRecords = await loadOfflinePrimaryHadithRecords(verseRef);
            if (offlineRecords.length) {
              data = { reference: verseRef, hadith: { records: offlineRecords } };
            } else {
              throw new Error(data.error || "این آیه در بانک آفلاین ذخیره‌شده روایات، پیوندی ثبت‌شده ندارد.");
            }
          } else {
            throw new Error(data.error || "پرونده پژوهشی آیه دریافت نشد.");
          }
        }
      }

      result.replaceChildren();
      let records = (data.hadith && data.hadith.records) || [];
      if (activeResearchType === "hadith") {
        records = applyHadithFilters(records);
        const intro = document.createElement("p");
        intro.textContent = surahNumber
          ? "روایات ثبت‌شده برای سوره " + (data.name || surahNames[surahNumber - 1]) + " — " + records.length + " نقل در بانک داخلی."
          : "نتیجه جست‌وجوی آیه " + data.reference + " — " + records.length + " نقل ثبت‌شده در بانک داخلی.";
        result.appendChild(intro);
        if (!records.length) {
          const empty = document.createElement("p");
          empty.textContent = "در بانک داخلی فعلی برای این " + (surahNumber ? "سوره" : "آیه") + " روایتی ثبت نشده است. این به معنی نبود روایت در منابع نیست؛ بانک هنوز جامع نیست.";
          result.appendChild(empty);
        }
        records.forEach(function(item, index) {
          const card = document.createElement("section");
          card.className = "comparison-panel";
          const title = document.createElement("h4");
          title.textContent = (index + 1) + ". " + (item.imam || "نقل تفسیری") + " — " + (item.verse || "") + " — " + (item.category === "tafsir_narration" ? "روایت تفسیری" : "روایت");
          card.appendChild(title);
          const summary = document.createElement("p");
          summary.textContent = item.summary || "خلاصه‌ای ثبت نشده است.";
          card.appendChild(summary);
          const meta = document.createElement("p");
          meta.textContent = "منبع: " + (item.sourceBook || "نامشخص") + "؛ " + (item.sourceLocator || ("جلد " + (item.volume || "؟") + "، فصل " + (item.chapter || "؟") + "، روایت " + (item.hadithNumber || "؟"))) +
            "\nراوی/طریق: " + (item.narratorChain || "در متن بازیابی‌شده مشخص نشده") +
            "\nوضعیت بررسی سند: " + (item.chainStatus || "بررسی نشده") +
            "\nیادداشت: " + (item.researchNote || "");
          card.appendChild(meta);
          if (item.sourceUrl) {
            const link = document.createElement("a");
            link.href = item.sourceUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = "مشاهده موضع روایت در نسخه دیجیتال";
            card.appendChild(link);
          }
          result.appendChild(card);
        });
        const caution = document.createElement("p");
        caution.className = "muted";
        caution.textContent = "توجه: این موارد فقط نقل‌های ثبت‌شده در بانک داخلی‌اند؛ نقل در کتاب به‌تنهایی به معنای تصحیح سند یا اثبات شأن نزول تاریخی نیست.";
        result.appendChild(caution);
        return;
      }

      const sources = surahNumber ? (data.tafsir || {}) : ((data.tafsir && data.tafsir.sources) || {});
      const intro = document.createElement("p");
      intro.textContent = surahNumber
        ? "متن‌های بازیابی‌شده از بانک تفاسیر برای سوره " + (data.name || surahNames[surahNumber - 1]) + ". فقط منابعی نمایش داده می‌شوند که متنشان واقعاً در بانک داخلی موجود است."
        : "متن‌های تفسیری بازیابی‌شده برای آیه " + data.reference + ".";
      result.appendChild(intro);
      const tafsirDisplayOrder = ["تفسیر نور", "تفسیر نمونه", "المیزان"];
      const sourceEntries = Object.entries(sources).sort(function(a, b) {
        const ai = tafsirDisplayOrder.indexOf(a[0]);
        const bi = tafsirDisplayOrder.indexOf(b[0]);
        return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
      });
      if (!sourceEntries.length) {
        const empty = document.createElement("p");
        empty.textContent = "برای این " + (surahNumber ? "سوره" : "آیه") + " متنی از بانک‌های داخلی المیزان، نمونه یا نور بازیابی نشد؛ بنابراین دیدگاهی به مفسری نسبت داده نمی‌شود.";
        result.appendChild(empty);
      }
      sourceEntries.forEach(function(entry) {
        const panel = document.createElement("section");
        panel.className = "comparison-panel";
        const heading = document.createElement("h4");
        heading.textContent = entry[0];
        panel.appendChild(heading);
        if (Array.isArray(entry[1])) {
          entry[1].forEach(function(verse) {
            const label = document.createElement("h5");
            label.textContent = "آیه " + verse.ayah;
            panel.appendChild(label);
            appendReadableTafsirText(panel, verse.text);
          });
        } else {
          appendReadableTafsirText(panel, entry[1]);
        }
        result.appendChild(panel);
      });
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
    if (!response.ok) throw new Error((data.error || "پژوهش انجام نشد.") + (data.details ? "\nجزئیات فنی: " + data.details : ""));
    if (activeResearchType === "scholars" && data.sourceTexts) {
      result.replaceChildren();
      const summary = document.createElement("p");
      summary.textContent = data.answer || "متن منابع بازیابی شد.";
      result.appendChild(summary);
      Object.entries(data.sourceTexts).forEach(function(entry) {
        const panel = document.createElement("section");
        panel.className = "comparison-panel";
        const heading = document.createElement("h4");
        heading.textContent = entry[0];
        panel.appendChild(heading);
        appendReadableTafsirText(panel, entry[1]);
        result.appendChild(panel);
      });
      return;
    }
    result.textContent = data.answer || "پاسخ معتبری دریافت نشد.";
  } catch (error) {
    result.textContent = "خطا در اجرای پژوهش: " + error.message;
  } finally {
    button.disabled = false;
    button.textContent = "شروع پژوهش";
  }
}

async function loadResearchCoverage() {
  const box = document.getElementById("researchCoverageSummary");
  if (!box) return;
  try {
    const [response, hadithStatusResponse] = await Promise.all([
      fetch("/api/research/coverage", { cache: "no-store" }),
      fetch("/api/hadith-library/status", { cache: "no-store" }).catch(() => null)
    ]);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "research data unavailable");
    let primaryLibraryText = "کتابخانه چهارگانه حدیث هنوز وضعیت دریافت را اعلام نکرده است.";
    if (hadithStatusResponse && hadithStatusResponse.ok) {
      const library = await hadithStatusResponse.json();
      const names = {
        "al-kafi": "الکافی",
        "man-la-yahduruhu-al-faqih": "من لا یحضره الفقیه",
        "tahdhib-al-ahkam": "تهذیب الأحکام",
        "al-istibsar": "الاستبصار"
      };
      const ready = (library.completedBooks || []).map(id => names[id] || id);
      primaryLibraryText = library.status === "ready"
        ? "چهار کتاب اصلی حدیث آماده‌اند؛ " + Number(library.totalRecords || 0).toLocaleString("fa-IR") + " مدخل دریافت شده است."
        : "وضعیت دریافت چهار کتاب حدیث: " + (library.status === "downloading" ? "در حال دریافت" : "نیازمند ادامه دریافت") +
          "؛ کتاب‌های آماده: " + (ready.join("، ") || "هنوز هیچ‌کدام") +
          (library.currentBook ? "؛ کتاب جاری: " + (names[library.currentBook] || library.currentBook) : "") +
          (library.error ? "؛ خطا: " + library.error : "");
    }
    box.textContent = "دفتر پوشش پژوهش نورالقرآن: " +
      Number(data.totalVerses || 0).toLocaleString("fa-IR") + " آیه در " +
      Number(data.totalSurahs || 114).toLocaleString("fa-IR") + " سوره ثبت شده است. " +
      "شأن نزول: " + Number(data.asbabCoveredVerses || 0).toLocaleString("fa-IR") +
      " آیه دارای پیوند گزارش ثبت‌شده، از مجموع " +
      Number(data.asbabReports || 0).toLocaleString("fa-IR") + " گزارش. " +
      "روایات: " + Number(data.hadithCoveredVerses || 0).toLocaleString("fa-IR") +
      " آیه دارای نقل ثبت‌شده، مجموعاً " +
      Number(data.hadithRecords || 0).toLocaleString("fa-IR") + " نقل. " +
      "این اعداد وضعیت بانک فعلی را نشان می‌دهند، نه تکمیل پژوهش یا تصحیح سند. " +
      primaryLibraryText;
  } catch (error) {
    box.textContent = "دفتر پوشش پژوهش در حال آماده‌سازی است: " + error.message;
  }
}
loadResearchCoverage();

document.addEventListener("click", function(event) {
  const jump = event.target.closest("[data-jump-research]");
  if (!jump) return;
  openResearch(jump.getAttribute("data-jump-research"));
});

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
    "read-surah": function() { loadSurahReader(); },
    "direct-tafsir": function() { searchTafsirReference(); },
    "tafsir-coverage": function() { loadTafsirCoverage(); },
    "tafsir-mizan": function() { openTafsir("mizan"); },
    "tafsir-nemuneh": function() { openTafsir("nemuneh"); },
    "tafsir-noor": function() { openTafsir("noor"); },
    "tafsir-majma": function() { openTafsir("majma"); },
    "close-tafsir": closeTafsir,
    "close-tafsir-comparison": closeTafsirComparison,
    "close-smart-compare": closeSmartCompare,
    "run-comparison": runSmartComparison,
    "run-research": runResearch,
    "clear-hadith-filters": clearHadithFilters,
    "ask-ai": askAI,
    "check-ai": checkAIStatus
  };
  if (handlers[action]) handlers[action]();
});


/* استقرار مجدد برای اطمینان از انتشار فایل اسکریپت نورالقرآن */

/* آزمون اتصال خودکار گیت‌هاب به ساکوکلاد - ۲۲ دسامبر ۲۰۲۶ */


/* مدیریت بسته آفلاین نورالقرآن */
(function setupOfflineCenter() {
  const prepareButton = document.getElementById("prepareOfflineButton");
  const checkButton = document.getElementById("checkOfflineButton");
  const statusBox = document.getElementById("offlineProgress");
  if (!prepareButton || !checkButton || !statusBox) return;

  function setStatus(message) { statusBox.textContent = message; }
  function getWorker() {
    return navigator.serviceWorker && navigator.serviceWorker.controller
      ? navigator.serviceWorker.controller
      : null;
  }

  let preparing = false;
  navigator.serviceWorker?.addEventListener("message", function(event) {
    const data = event.data || {};
    if (data.type === "OFFLINE_PROGRESS") {
      setStatus("ذخیره‌سازی: " + data.completed + " از " + data.total +
        " بخش — " + (data.label || ""));
    } else if (data.type === "OFFLINE_DONE") {
      preparing = false;
      prepareButton.disabled = false;
      setStatus(data.failed && data.failed.length
        ? "ذخیره‌سازی با چند مورد ناموفق پایان یافت. " + data.completed +
          " بخش ذخیره شد؛ موارد ناموفق: " + data.failed.join("، ") +
          ". اتصال را بررسی و دوباره تلاش کن."
        : "بسته آفلاین با موفقیت ذخیره شد. قرآن عربی، ترجمه و بانک‌های پایه روی این دستگاه آماده‌اند.");
    } else if (data.type === "OFFLINE_STATUS") {
      setStatus("وضعیت ذخیره‌سازی: " + data.saved + " از " + data.total +
        " بخش اصلی موجود است. " + (data.saved === data.total
          ? "بسته پایه کامل است."
          : "برای تکمیل، دکمه دانلود محتوای آفلاین را بزن."));
    }
  });

  function askWorker(type) {
    const worker = getWorker();
    if (worker) { worker.postMessage({ type }); return true; }
    navigator.serviceWorker?.ready.then(registration => {
      const active = registration.active || registration.waiting;
      if (active) active.postMessage({ type });
      else setStatus("ذخیره‌سازی آفلاین هنوز فعال نشده؛ صفحه را یک‌بار تازه‌سازی کن.");
    }).catch(() => setStatus("مرورگر امکان فعال‌سازی ذخیره‌سازی آفلاین را نداد."));
    return false;
  }

  prepareButton.addEventListener("click", async function() {
    if (preparing) return;
    if (!("serviceWorker" in navigator)) {
      setStatus("این مرورگر از ذخیره‌سازی آفلاین برنامه پشتیبانی نمی‌کند.");
      return;
    }
    preparing = true;
    prepareButton.disabled = true;
    setStatus("در حال آماده‌سازی ذخیره‌سازی آفلاین؛ لطفاً صفحه را باز نگه دار...");
    try {
      const registration = await navigator.serviceWorker.ready;
      const worker = navigator.serviceWorker.controller || registration.active;
      if (!worker) throw new Error("سرویس آفلاین هنوز فعال نشده است؛ صفحه را تازه‌سازی کن.");
      worker.postMessage({ type: "PREPARE_OFFLINE" });
    } catch (error) {
      preparing = false;
      prepareButton.disabled = false;
      setStatus("آماده‌سازی انجام نشد: " + error.message);
    }
  });

  checkButton.addEventListener("click", function() {
    askWorker("CHECK_OFFLINE");
  });

  if (navigator.serviceWorker?.controller) {
    askWorker("CHECK_OFFLINE");
  } else {
    navigator.serviceWorker?.ready.then(() => askWorker("CHECK_OFFLINE")).catch(() => {});
  }
})();

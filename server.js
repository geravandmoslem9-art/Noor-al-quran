
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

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

    const response = await fetch(
      "https://api.groq.com/openai/v1/responses",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          instructions,
          input
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Groq API error:", data);
      return res.status(502).json({
        error: "ارتباط با سرویس هوش مصنوعی با مشکل مواجه شد."
      });
    }

    const answer = (data.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");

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

    const instructions = `
تو پژوهشگر کمکی نورالقرآن هستی. به فارسی پاسخ بده.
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

    const response = await fetch("https://api.groq.com/openai/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({ model, instructions, input })
    });

    const data = await response.json();
    if (!response.ok) {
      console.error("Groq comparison API error:", data);
      return res.status(502).json({ error: "ارتباط با سرویس تحلیل هوشمند با مشکل مواجه شد." });
    }

    const answer = (data.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");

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

    const response = await fetch("https://api.groq.com/openai/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({ model, instructions, input })
    });
    const data = await response.json();
    if (!response.ok) {
      console.error("Research API error:", data);
      return res.status(502).json({ error: "ارتباط با سرویس پژوهش هوشمند با مشکل مواجه شد." });
    }
    const answer = (data.output || [])
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n");
    if (!answer) return res.status(502).json({ error: "پاسخ معتبری از هوش مصنوعی دریافت نشد." });
    res.json({ answer });
  } catch (error) {
    console.error("Research error:", error);
    res.status(500).json({ error: "خطای داخلی هنگام پژوهش رخ داد." });
  }
});

app.listen(PORT, () => {
  console.log(`Noor Al-Quran server running on port ${PORT}`);
});

// نسخه اصلاح‌شده تحلیل تطبیقی: ورود متن تفاسیر اختیاری است.

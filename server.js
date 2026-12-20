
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
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";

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
      "https://api.openai.com/v1/responses",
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
      console.error("OpenAI API error:", data);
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

app.listen(PORT, () => {
  console.log(`Noor Al-Quran server running on port ${PORT}`);
});

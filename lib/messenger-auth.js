"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function registerMessengerAuth(app, dataRoot) {
  const databasePath = path.join(dataRoot, "messenger.sqlite");
  let dbPromise;

  async function getDb() {
    if (!dbPromise) {
      dbPromise = (async () => {
        await fs.mkdir(dataRoot, { recursive: true });
        const db = new DatabaseSync(databasePath);
        db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
        db.exec(`
          CREATE TABLE IF NOT EXISTS messenger_users (
            id TEXT PRIMARY KEY,
            phone_e164 TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            last_login_at TEXT NOT NULL
          );
        `);
        return db;
      })();
    }
    return dbPromise;
  }

  const sendWindows = new Map();
  const verifyWindows = new Map();
  const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

  function normalizePhone(value) {
    const phone = String(value || "").trim().replace(/[\s().-]/g, "");
    return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
  }

  function allowAttempt(map, key, limit, windowMs) {
    const now = Date.now();
    const recent = (map.get(key) || []).filter(stamp => now - stamp < windowMs);
    if (recent.length >= limit) {
      map.set(key, recent);
      return false;
    }
    recent.push(now);
    map.set(key, recent);
    return true;
  }

  function getClientIp(req) {
    return String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 100);
  }

  function providerConfigured() {
    return Boolean(
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_VERIFY_SERVICE_SID
    );
  }

  async function twilioVerify(phone, code) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const serviceSid = process.env.TWILIO_VERIFY_SERVICE_SID;
    const url = "https://verify.twilio.com/v2/Services/" +
      encodeURIComponent(serviceSid) + (code ? "/VerificationCheck" : "/Verifications");
    const body = new URLSearchParams(code
      ? { To: phone, Code: code }
      : { To: phone, Channel: "sms" });
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(accountSid + ":" + authToken).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json"
      },
      body,
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error("سرویس ارسال یا بررسی پیامک پاسخ معتبر نداد.");
      error.status = response.status === 429 ? 429 : 502;
      error.providerCode = payload.code || null;
      throw error;
    }
    return payload;
  }

  function signToken(userId) {
    const secret = process.env.MESSENGER_TOKEN_SECRET;
    if (!secret || secret.length < 32) {
      throw new Error("MESSENGER_TOKEN_SECRET must be set to a random secret of at least 32 characters.");
    }
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      sub: userId,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
      aud: "noor-messenger"
    })).toString("base64url");
    const unsigned = header + "." + payload;
    const signature = crypto.createHmac("sha256", secret).update(unsigned).digest("base64url");
    return unsigned + "." + signature;
  }

  function readToken(req) {
    const match = String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    const parts = match[1].split(".");
    if (parts.length !== 3) return null;
    const secret = process.env.MESSENGER_TOKEN_SECRET;
    if (!secret || secret.length < 32) return null;
    const unsigned = parts[0] + "." + parts[1];
    const expected = crypto.createHmac("sha256", secret).update(unsigned).digest();
    let actual;
    try { actual = Buffer.from(parts[2], "base64url"); } catch { return null; }
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload.aud !== "noor-messenger" || !payload.sub || payload.exp <= Math.floor(Date.now() / 1000)) return null;
      return payload;
    } catch { return null; }
  }

  app.post("/api/messenger/auth/send-code", async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return res.status(400).json({
      error: "شماره را با کد کشور و به قالب بین‌المللی وارد کنید؛ نمونه: ‎+989121234567"
    });
    if (!providerConfigured()) return res.status(503).json({
      error: "ارسال پیامک هنوز پیکربندی نشده است. سرویس بین‌المللی پیامک باید در تنظیمات امن سرور فعال شود.",
      code: "SMS_PROVIDER_NOT_CONFIGURED"
    });
    const ip = getClientIp(req);
    if (!allowAttempt(sendWindows, "phone:" + phone, 3, 15 * 60 * 1000) ||
        !allowAttempt(sendWindows, "ip:" + ip, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "تعداد درخواست کد زیاد است؛ کمی بعد دوباره تلاش کنید." });
    }
    try {
      const result = await twilioVerify(phone, null);
      return res.json({
        ok: true,
        status: result.status || "pending",
        message: "اگر این شماره از سوی سرویس پیامکی پشتیبانی شود، کد ورود ارسال می‌شود."
      });
    } catch (error) {
      console.error("Messenger OTP send failed:", error.message, error.providerCode || "");
      return res.status(error.status || 502).json({ error: "ارسال کد ورود انجام نشد؛ شماره یا پوشش کشور را بررسی کنید." });
    }
  });

  app.post("/api/messenger/auth/verify-code", async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || "").trim();
    if (!phone || !/^\d{4,10}$/.test(code)) {
      return res.status(400).json({ error: "شماره بین‌المللی یا کد تأیید معتبر نیست." });
    }
    if (!providerConfigured() || !process.env.MESSENGER_TOKEN_SECRET ||
        process.env.MESSENGER_TOKEN_SECRET.length < 32) {
      return res.status(503).json({ error: "تنظیمات امن ورود پیام‌رسان هنوز کامل نشده است." });
    }
    const ip = getClientIp(req);
    if (!allowAttempt(verifyWindows, "phone:" + phone, 8, 15 * 60 * 1000) ||
        !allowAttempt(verifyWindows, "ip:" + ip, 20, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "تعداد تلاش برای تأیید زیاد است؛ کمی بعد دوباره تلاش کنید." });
    }
    try {
      const result = await twilioVerify(phone, code);
      if (result.status !== "approved") {
        return res.status(401).json({ error: "کد واردشده صحیح نیست یا اعتبار آن پایان یافته است." });
      }
      const db = await getDb();
      const now = new Date().toISOString();
      let user = db.prepare("SELECT id, phone_e164 FROM messenger_users WHERE phone_e164 = ?").get(phone);
      if (!user) {
        user = { id: crypto.randomUUID(), phone_e164: phone };
        db.prepare("INSERT INTO messenger_users (id, phone_e164, created_at, last_login_at) VALUES (?, ?, ?, ?)")
          .run(user.id, phone, now, now);
      } else {
        db.prepare("UPDATE messenger_users SET last_login_at = ? WHERE id = ?").run(now, user.id);
      }
      return res.json({
        ok: true,
        token: signToken(user.id),
        user: { id: user.id, phone: user.phone_e164 }
      });
    } catch (error) {
      console.error("Messenger OTP verification failed:", error.message, error.providerCode || "");
      return res.status(error.status || 502).json({ error: "تأیید کد انجام نشد؛ دوباره تلاش کنید." });
    }
  });

  app.get("/api/messenger/auth/me", async (req, res) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: "برای ادامه وارد حساب کاربری شوید." });
    try {
      const db = await getDb();
      const user = db.prepare("SELECT id, phone_e164, created_at FROM messenger_users WHERE id = ?").get(token.sub);
      if (!user) return res.status(401).json({ error: "حساب کاربری پیدا نشد." });
      return res.json({ user: { id: user.id, phone: user.phone_e164, createdAt: user.created_at } });
    } catch (error) {
      console.error("Messenger profile lookup failed:", error.message);
      return res.status(503).json({ error: "دسترسی به حساب کاربری فعلاً ممکن نیست." });
    }
  });

  return { readToken, getDb };
}

module.exports = { registerMessengerAuth };

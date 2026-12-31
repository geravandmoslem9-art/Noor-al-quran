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
            last_login_at TEXT NOT NULL,
            username TEXT,
            username_normalized TEXT,
            display_name TEXT,
            bio TEXT NOT NULL DEFAULT '',
            discoverable INTEGER NOT NULL DEFAULT 1
          );
        `);
        const columns = new Set(db.prepare("PRAGMA table_info(messenger_users)").all().map(row => row.name));
        if (!columns.has("username")) db.exec("ALTER TABLE messenger_users ADD COLUMN username TEXT");
        if (!columns.has("username_normalized")) db.exec("ALTER TABLE messenger_users ADD COLUMN username_normalized TEXT");
        if (!columns.has("display_name")) db.exec("ALTER TABLE messenger_users ADD COLUMN display_name TEXT");
        if (!columns.has("bio")) db.exec("ALTER TABLE messenger_users ADD COLUMN bio TEXT NOT NULL DEFAULT ''");
        if (!columns.has("discoverable")) db.exec("ALTER TABLE messenger_users ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 1");
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_messenger_users_username ON messenger_users(username_normalized) WHERE username_normalized IS NOT NULL");
        return db;
      })();
    }
    return dbPromise;
  }

  const sendWindows = new Map();
  const verifyWindows = new Map();
  const otpChallenges = new Map();
  const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
  const RESERVED_USERNAMES = new Set(["admin","administrator","support","moderator","official","root","system","api","nooralquran"]);
  function normalizeUsername(value) {
    const username = String(value || "").trim().replace(/^@/, "").toLowerCase();
    return /^[a-z0-9_.]{3,24}$/.test(username) && !RESERVED_USERNAMES.has(username) ? username : null;
  }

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
      process.env.KAVENEGAR_API_KEY &&
      process.env.KAVENEGAR_OTP_TEMPLATE
    );
  }

  async function sendKavenegarCode(phone, code) {
    if (!phone.startsWith("+98")) {
      const error = new Error("فعلاً ورود پیامکی کاوه‌نگار فقط برای شماره‌های ایران فعال است.");
      error.status = 400;
      throw error;
    }
    const apiKey = process.env.KAVENEGAR_API_KEY;
    const template = process.env.KAVENEGAR_OTP_TEMPLATE;
    const endpoint = "https://api.kavenegar.com/v1/" +
      encodeURIComponent(apiKey) + "/verify/lookup.json";
    const params = new URLSearchParams({
      // Kavenegar Verify Lookup expects Iranian mobile numbers in local format (09...).
      // Keep E.164 (+98...) internally, but convert only for the provider request.
      receptor: phone.replace(/^\+98/, "0"),
      token: code,
      template,
      type: "sms"
    });
    const response = await fetch(endpoint + "?" + params.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || Number(payload?.return?.status) !== 200) {
      const error = new Error("کاوه‌نگار ارسال کد را تأیید نکرد.");
      error.status = response.status === 429 ? 429 : 502;
      error.providerCode = payload?.return?.status || null;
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
    if (!phone.startsWith("+98")) return res.status(400).json({
      error: "درگاه فعلی کاوه‌نگار برای شماره‌های ایران تنظیم شده است؛ شماره باید با ‎+98 شروع شود.",
      code: "SMS_COUNTRY_NOT_SUPPORTED"
    });
    if (!providerConfigured()) return res.status(503).json({
      error: "ارسال پیامک هنوز پیکربندی نشده است. کلید API و الگوی کاوه‌نگار باید در تنظیمات امن سرور ثبت شوند.",
      code: "SMS_PROVIDER_NOT_CONFIGURED"
    });
    const ip = getClientIp(req);
    if (!allowAttempt(sendWindows, "phone:" + phone, 3, 15 * 60 * 1000) ||
        !allowAttempt(sendWindows, "ip:" + ip, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "تعداد درخواست کد زیاد است؛ کمی بعد دوباره تلاش کنید." });
    }
    try {
      const code = String(crypto.randomInt(100000, 1000000));
      const digest = crypto.createHash("sha256").update(phone + ":" + code).digest("hex");
      await sendKavenegarCode(phone, code);
      otpChallenges.set(phone, {
        digest,
        expiresAt: Date.now() + 5 * 60 * 1000,
        attempts: 0
      });
      return res.json({
        ok: true,
        status: "pending",
        message: "درخواست ارسال کد به کاوه‌نگار تحویل داده شد."
      });
    } catch (error) {
      console.error("Messenger OTP send failed:", error.message, error.providerCode || "");
      return res.status(error.status || 502).json({ error: "ارسال کد ورود انجام نشد؛ شماره یا پوشش کشور را بررسی کنید." });
    }
  });

  app.post("/api/messenger/auth/verify-code", async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || "").trim();
    if (!phone || !phone.startsWith("+98") || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: "شماره ایران یا کد شش‌رقمی معتبر نیست." });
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
      const challenge = otpChallenges.get(phone);
      if (!challenge || challenge.expiresAt < Date.now()) {
        otpChallenges.delete(phone);
        return res.status(401).json({ error: "کد تأیید منقضی شده است؛ دوباره کد بگیرید." });
      }
      if (challenge.attempts >= 5) {
        otpChallenges.delete(phone);
        return res.status(429).json({ error: "تعداد تلاش مجاز تمام شده است؛ دوباره کد بگیرید." });
      }
      challenge.attempts += 1;
      const actual = crypto.createHash("sha256").update(phone + ":" + code).digest();
      const expected = Buffer.from(challenge.digest, "hex");
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        if (challenge.attempts >= 5) otpChallenges.delete(phone);
        return res.status(401).json({ error: "کد واردشده صحیح نیست." });
      }
      otpChallenges.delete(phone);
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
      const user = db.prepare("SELECT id, phone_e164, created_at, username, display_name, bio, discoverable FROM messenger_users WHERE id = ?").get(token.sub);
      if (!user) return res.status(401).json({ error: "حساب کاربری پیدا نشد." });
      return res.json({ user: { id: user.id, phone: user.phone_e164, username: user.username, displayName: user.display_name, bio: user.bio, discoverable: Boolean(user.discoverable), createdAt: user.created_at } });
    } catch (error) {
      console.error("Messenger profile lookup failed:", error.message);
      return res.status(503).json({ error: "دسترسی به حساب کاربری فعلاً ممکن نیست." });
    }
  });


  app.patch("/api/messenger/profile", async (req, res) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: "برای ویرایش پروفایل ابتدا وارد شوید." });
    const username = normalizeUsername(req.body?.username);
    const displayName = String(req.body?.displayName || "").trim().slice(0, 50);
    const bio = String(req.body?.bio || "").trim().slice(0, 160);
    const discoverable = req.body?.discoverable === undefined ? true : Boolean(req.body.discoverable);
    if (!username) return res.status(400).json({ error: "نام کاربری باید ۳ تا ۲۴ نویسه انگلیسی، عدد، نقطه یا زیرخط باشد و رزرو نشده باشد." });
    if (!displayName) return res.status(400).json({ error: "نام نمایشی را وارد کنید." });
    try {
      const db = await getDb();
      const conflict = db.prepare("SELECT id FROM messenger_users WHERE username_normalized=? AND id<>?").get(username, token.sub);
      if (conflict) return res.status(409).json({ error: "این نام کاربری قبلاً انتخاب شده است." });
      db.prepare("UPDATE messenger_users SET username=?,username_normalized=?,display_name=?,bio=?,discoverable=? WHERE id=?")
        .run(username, username, displayName, bio, discoverable ? 1 : 0, token.sub);
      const user = db.prepare("SELECT id,username,display_name,bio,discoverable FROM messenger_users WHERE id=?").get(token.sub);
      if (!user) return res.status(404).json({ error: "حساب کاربری پیدا نشد." });
      return res.json({ ok: true, user: { id: user.id, username: user.username, displayName: user.display_name, bio: user.bio, discoverable: Boolean(user.discoverable) } });
    } catch (error) {
      console.error("Messenger profile update failed:", error.message);
      return res.status(500).json({ error: "ذخیره پروفایل انجام نشد." });
    }
  });

  app.get("/api/messenger/users/search", async (req, res) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: "برای جست‌وجوی کاربران ابتدا وارد شوید." });
    const query = normalizeUsername(req.query?.q);
    if (!query || query.length < 3) return res.status(400).json({ error: "برای جست‌وجو حداقل سه نویسه معتبر از نام کاربری وارد کنید." });
    try {
      const db = await getDb();
      const users = db.prepare("SELECT id,username,display_name,bio FROM messenger_users WHERE discoverable=1 AND username_normalized LIKE ? AND id<>? ORDER BY username_normalized LIMIT 20")
        .all("%" + query + "%", token.sub);
      return res.json({ users: users.filter(user => user.username).map(user => ({ id: user.id, username: user.username, displayName: user.display_name || user.username, bio: user.bio || "" })), note: "شماره تلفن کاربران در جست‌وجو نمایش داده نمی‌شود." });
    } catch (error) {
      console.error("Messenger username search failed:", error.message);
      return res.status(500).json({ error: "جست‌وجوی کاربران انجام نشد." });
    }
  });

  return { readToken, getDb };
}

module.exports = { registerMessengerAuth };

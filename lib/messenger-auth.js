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
            phone_e164 TEXT UNIQUE,
            email TEXT,
            email_verified_at TEXT,
            created_at TEXT NOT NULL,
            last_login_at TEXT NOT NULL,
            username TEXT,
            display_name TEXT,
            bio TEXT NOT NULL DEFAULT '',
            avatar_url TEXT,
            last_seen_at TEXT,
            last_seen_visibility TEXT NOT NULL DEFAULT 'friends'
          );
        `);
        // Preserve existing IDs and profiles while making phone an optional identity.
        let columns = new Set(db.prepare("PRAGMA table_info(messenger_users)").all().map(row => row.name));
        for (const [name, definition] of [["email", "TEXT"], ["email_verified_at", "TEXT"], ["username", "TEXT"], ["display_name", "TEXT"], ["bio", "TEXT NOT NULL DEFAULT ''"], ["avatar_url", "TEXT"], ["last_seen_at", "TEXT"], ["last_seen_visibility", "TEXT NOT NULL DEFAULT 'friends'"]]) {
          if (!columns.has(name)) db.exec("ALTER TABLE messenger_users ADD COLUMN " + name + " " + definition);
        }
        columns = new Set(db.prepare("PRAGMA table_info(messenger_users)").all().map(row => row.name));
        const phoneColumn = db.prepare("PRAGMA table_info(messenger_users)").all().find(row => row.name === "phone_e164");
        if (phoneColumn && Number(phoneColumn.notnull) === 1) {
          db.exec("BEGIN IMMEDIATE");
          try {
            db.exec("CREATE TABLE messenger_users_identity_migration (id TEXT PRIMARY KEY, phone_e164 TEXT UNIQUE, email TEXT, email_verified_at TEXT, created_at TEXT NOT NULL, last_login_at TEXT NOT NULL, username TEXT, display_name TEXT, bio TEXT NOT NULL DEFAULT '', avatar_url TEXT, last_seen_at TEXT, last_seen_visibility TEXT NOT NULL DEFAULT 'friends')");
            const fields = ["id","phone_e164","email","email_verified_at","created_at","last_login_at","username","display_name","bio","avatar_url","last_seen_at","last_seen_visibility"];
            const select = fields.map(name => columns.has(name) ? name : (name === "bio" ? "''" : name === "last_seen_visibility" ? "'friends'" : "NULL")).join(",");
            db.exec("INSERT INTO messenger_users_identity_migration (" + fields.join(",") + ") SELECT " + select + " FROM messenger_users");
            db.exec("DROP TABLE messenger_users");
            db.exec("ALTER TABLE messenger_users_identity_migration RENAME TO messenger_users");
            db.exec("COMMIT");
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        }
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_messenger_users_username ON messenger_users(username COLLATE NOCASE) WHERE username IS NOT NULL");
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_messenger_users_email ON messenger_users(email COLLATE NOCASE) WHERE email IS NOT NULL");
        return db;
      })();
    }
    return dbPromise;
  }

  function publicAvatarUrl(value) { return value ? "/api/messenger/avatar/" + encodeURIComponent(value) : null; }

  function normalizeUsername(value) {
    const username = String(value || "").trim().replace(/^@/, "").toLowerCase();
    return /^[a-z][a-z0-9_.]{2,23}$/.test(username) ? username : null;
  }

  app.patch("/api/messenger/profile", async (req, res) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: "برای ویرایش پروفایل وارد حساب شوید." });
    const username = normalizeUsername(req.body?.username);
    const displayName = String(req.body?.displayName || "").trim().replace(/\s+/g, " ").slice(0, 60);
    const bio = String(req.body?.bio || "").trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 240);
    if (!username) return res.status(400).json({ error: "نام کاربری باید ۳ تا ۲۴ نویسه و با حرف انگلیسی شروع شود؛ فقط حروف، عدد، نقطه و زیرخط مجاز است." });
    if (displayName.length < 2) return res.status(400).json({ error: "نام نمایشی باید حداقل ۲ نویسه باشد." });
    try {
      const db = await getDb();
      const existing = db.prepare("SELECT id FROM messenger_users WHERE username=? COLLATE NOCASE AND id<>?").get(username, token.sub);
      if (existing) return res.status(409).json({ error: "این نام کاربری قبلاً انتخاب شده است." });
      db.prepare("UPDATE messenger_users SET username=?,display_name=?,bio=? WHERE id=?").run(username, displayName, bio, token.sub);
      const profile = db.prepare("SELECT id,username,display_name AS displayName,bio,avatar_url AS avatarUrl,created_at AS createdAt FROM messenger_users WHERE id=?").get(token.sub);
      return res.json({ ok: true, profile: { ...profile, avatarUrl: publicAvatarUrl(profile.avatarUrl) } });
    } catch (error) {
      if (String(error.message).includes("UNIQUE")) return res.status(409).json({ error: "این نام کاربری قبلاً انتخاب شده است." });
      console.error("Update messenger profile failed:", error.message);
      return res.status(503).json({ error: "ذخیره پروفایل انجام نشد." });
    }
  });

  app.get("/api/messenger/users/search", async (req, res) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: "برای جست‌وجوی کاربران وارد حساب شوید." });
    const username = normalizeUsername(req.query.username);
    if (!username) return res.status(400).json({ error: "نام کاربری کامل و معتبر را وارد کنید." });
    try {
      const db = await getDb();
      const user = db.prepare("SELECT id,username,display_name AS displayName,bio,avatar_url AS avatarUrl FROM messenger_users WHERE username=? COLLATE NOCASE AND id<>?").get(username, token.sub);
      return res.json({ user: user ? { ...user, avatarUrl: publicAvatarUrl(user.avatarUrl) } : null });
    } catch (error) {
      console.error("Search messenger user failed:", error.message);
      return res.status(503).json({ error: "جست‌وجوی کاربر انجام نشد." });
    }
  });

  const sendWindows = new Map();
  const verifyWindows = new Map();
  const otpChallenges = new Map();
  const emailChallenges = new Map();
  let emailTransporter = null;
  const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

  function normalizeEmail(value) {
    const email = String(value || "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return email;
  }

  function emailProviderConfigured() {
    return Boolean(process.env.SMTP_HOST && process.env.SMTP_PORT &&
      process.env.SMTP_USER && process.env.SMTP_PASS);
  }

  function getEmailTransporter() {
    if (!emailProviderConfigured()) return null;
    if (!emailTransporter) {
      const nodemailer = require("nodemailer");
      emailTransporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT),
        secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true",
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
      });
    }
    return emailTransporter;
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

  app.get("/api/messenger/auth/methods", (req, res) => res.json({
    email: emailProviderConfigured(), sms: providerConfigured(),
    google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    apple: Boolean(process.env.APPLE_CLIENT_ID && process.env.APPLE_TEAM_ID && process.env.APPLE_KEY_ID && process.env.APPLE_PRIVATE_KEY),
    passkey: false
  }));

  app.post("/api/messenger/auth/send-email-code", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: "نشانی ایمیل معتبر وارد کنید." });
    if (!emailProviderConfigured()) return res.status(503).json({ error: "سرویس ایمیل هنوز روی سرور پیکربندی نشده است.", code: "EMAIL_PROVIDER_NOT_CONFIGURED" });
    const ip = getClientIp(req);
    if (!allowAttempt(sendWindows, "email:" + email, 3, 15 * 60 * 1000) || !allowAttempt(sendWindows, "ip:" + ip, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "تعداد درخواست کد زیاد است؛ کمی بعد دوباره تلاش کنید." });
    }
    try {
      const db = await getDb();
      const existing = db.prepare("SELECT id FROM messenger_users WHERE email=? COLLATE NOCASE").get(email);
      const token = readToken(req);
      if (existing && token && existing.id !== token.sub) return res.status(409).json({ error: "این ایمیل به حساب دیگری متصل است." });
      const code = String(crypto.randomInt(100000, 1000000));
      const digest = crypto.createHash("sha256").update(email + ":" + code).digest("hex");
      await getEmailTransporter().sendMail({
        from: process.env.MESSENGER_EMAIL_FROM || process.env.SMTP_USER, to: email,
        subject: "کد ورود پیام‌رسان نور",
        text: "کد یک‌بارمصرف ورود شما: " + code + "\nاین کد تا ۵ دقیقه معتبر است. آن را در اختیار کسی قرار ندهید.",
        html: "<div dir=\"rtl\" style=\"font-family:Tahoma,Arial,sans-serif;line-height:2\"><h2>پیام‌رسان نور</h2><p>کد یک‌بارمصرف ورود شما:</p><strong style=\"font-size:28px;letter-spacing:6px\">" + code + "</strong><p>این کد تا ۵ دقیقه معتبر است. آن را در اختیار کسی قرار ندهید.</p></div>"
      });
      emailChallenges.set(email, { digest, expiresAt: Date.now() + 5 * 60 * 1000, attempts: 0 });
      return res.json({ ok: true, status: "pending", message: "کد تأیید به ایمیل شما ارسال شد." });
    } catch (error) {
      console.error("Messenger email OTP send failed:", error.message);
      return res.status(502).json({ error: "ارسال ایمیل تأیید انجام نشد؛ تنظیمات سرویس ایمیل را بررسی کنید." });
    }
  });

  app.post("/api/messenger/auth/verify-email-code", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || "").trim();
    if (!email || !/^\d{6}$/.test(code)) return res.status(400).json({ error: "ایمیل یا کد شش‌رقمی معتبر نیست." });
    if (!process.env.MESSENGER_TOKEN_SECRET || process.env.MESSENGER_TOKEN_SECRET.length < 32) return res.status(503).json({ error: "تنظیم کلید امن نشست پیام‌رسان روی سرور کامل نیست." });
    const ip = getClientIp(req);
    if (!allowAttempt(verifyWindows, "email:" + email, 8, 15 * 60 * 1000) || !allowAttempt(verifyWindows, "ip:" + ip, 20, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "تعداد تلاش برای تأیید زیاد است؛ کمی بعد دوباره تلاش کنید." });
    }
    try {
      const challenge = emailChallenges.get(email);
      if (!challenge || challenge.expiresAt < Date.now()) {
        emailChallenges.delete(email);
        return res.status(401).json({ error: "کد تأیید منقضی شده است؛ دوباره کد بگیرید." });
      }
      if (challenge.attempts >= 5) {
        emailChallenges.delete(email);
        return res.status(429).json({ error: "تعداد تلاش مجاز تمام شده است؛ دوباره کد بگیرید." });
      }
      challenge.attempts += 1;
      const actual = crypto.createHash("sha256").update(email + ":" + code).digest();
      const expected = Buffer.from(challenge.digest, "hex");
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        if (challenge.attempts >= 5) emailChallenges.delete(email);
        return res.status(401).json({ error: "کد واردشده صحیح نیست." });
      }
      emailChallenges.delete(email);
      const db = await getDb(), now = new Date().toISOString(), token = readToken(req);
      let user = db.prepare("SELECT id,phone_e164,email FROM messenger_users WHERE email=? COLLATE NOCASE").get(email);
      if (token) {
        if (user && user.id !== token.sub) return res.status(409).json({ error: "این ایمیل به حساب دیگری متصل است." });
        if (!user) {
          db.prepare("UPDATE messenger_users SET email=?,email_verified_at=?,last_login_at=? WHERE id=?").run(email, now, now, token.sub);
          user = db.prepare("SELECT id,phone_e164,email FROM messenger_users WHERE id=?").get(token.sub);
        } else db.prepare("UPDATE messenger_users SET email_verified_at=?,last_login_at=? WHERE id=?").run(now, now, token.sub);
      } else if (!user) {
        const id = crypto.randomUUID();
        db.prepare("INSERT INTO messenger_users (id,phone_e164,email,email_verified_at,created_at,last_login_at) VALUES (?,NULL,?,?,?,?)").run(id, email, now, now, now);
        user = { id, phone_e164: null, email };
      } else {
        db.prepare("UPDATE messenger_users SET email_verified_at=COALESCE(email_verified_at,?),last_login_at=? WHERE id=?").run(now, now, user.id);
      }
      return res.json({ ok: true, token: signToken(user.id), user: { id: user.id, email: user.email || email, phone: user.phone_e164 || null } });
    } catch (error) {
      console.error("Messenger email OTP verification failed:", error.message);
      return res.status(503).json({ error: "تأیید ایمیل انجام نشد؛ دوباره تلاش کنید." });
    }
  });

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
      const user = db.prepare("SELECT id, phone_e164, email, email_verified_at, created_at, username, display_name, bio, avatar_url FROM messenger_users WHERE id = ?").get(token.sub);
      if (!user) return res.status(401).json({ error: "حساب کاربری پیدا نشد." });
      return res.json({ user: { id: user.id, phone: user.phone_e164 || null, email: user.email || null, emailVerified: Boolean(user.email_verified_at), createdAt: user.created_at, username: user.username || null, displayName: user.display_name || null, bio: user.bio || "", avatarUrl: publicAvatarUrl(user.avatar_url) } });
    } catch (error) {
      console.error("Messenger profile lookup failed:", error.message);
      return res.status(503).json({ error: "دسترسی به حساب کاربری فعلاً ممکن نیست." });
    }
  });

  return { readToken, getDb };
}

module.exports = { registerMessengerAuth };

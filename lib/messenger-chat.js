"use strict";

const path = require("node:path");
const express = require("express");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function registerMessengerChat(app, dataRoot, auth) {
  const dbPath = path.join(dataRoot, "messenger.sqlite");
  let dbPromise;

  async function getDb() {
    if (!dbPromise) {
      dbPromise = (async () => {
        await fs.mkdir(dataRoot, { recursive: true });
        const db = new DatabaseSync(dbPath);
        db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_conversations (id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('private','group')), title TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, pair_key TEXT UNIQUE)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_members (conversation_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', joined_at TEXT NOT NULL, PRIMARY KEY(conversation_id,user_id), FOREIGN KEY(conversation_id) REFERENCES messenger_conversations(id) ON DELETE CASCADE)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_members_user ON messenger_members(user_id, joined_at DESC)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_stories (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_stories_expiry ON messenger_stories(expires_at)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(conversation_id) REFERENCES messenger_conversations(id) ON DELETE CASCADE)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_messages_page ON messenger_messages(conversation_id, created_at DESC, id DESC)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_attachments (id TEXT PRIMARY KEY, message_id TEXT NOT NULL UNIQUE, conversation_id TEXT NOT NULL, uploader_id TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(message_id) REFERENCES messenger_messages(id) ON DELETE CASCADE, FOREIGN KEY(conversation_id) REFERENCES messenger_conversations(id) ON DELETE CASCADE)");
        return db;
      })();
    }
    return dbPromise;
  }

  async function currentUser(req) {
    const token = auth?.readToken(req);
    if (!token) return null;
    const db = await getDb();
    return db.prepare("SELECT id, phone_e164 FROM messenger_users WHERE id=?").get(token.sub) || null;
  }

  function fail(res, status, error) {
    return res.status(status).json({ error });
  }

  async function requireUser(req, res) {
    try {
      const user = await currentUser(req);
      if (!user) {
        fail(res, 401, "برای استفاده از پیام‌رسان ابتدا با شماره تأییدشده وارد شوید.");
        return null;
      }
      return user;
    } catch (error) {
      console.error("Messenger session lookup failed:", error.message);
      fail(res, 503, "سرویس حساب کاربری موقتاً در دسترس نیست.");
      return null;
    }
  }

  async function isMember(db, conversationId, userId) {
    return Boolean(db.prepare("SELECT 1 FROM messenger_members WHERE conversation_id=? AND user_id=?").get(conversationId, userId));
  }


  app.post("/api/messenger/stories", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = String(req.body?.text || "").trim();
    if (!body || body.length > 500) return fail(res, 400, "متن استوری باید بین ۱ تا ۵۰۰ نویسه باشد.");
    try {
      const db = await getDb();
      const now = new Date();
      db.prepare("DELETE FROM messenger_stories WHERE expires_at<=?").run(now.toISOString());
      const id = crypto.randomUUID();
      const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
      db.prepare("INSERT INTO messenger_stories (id,user_id,body,created_at,expires_at) VALUES (?,?,?,?,?)")
        .run(id, user.id, body, now.toISOString(), expiresAt);
      return res.status(201).json({ ok: true, story: { id, text: body, createdAt: now.toISOString(), expiresAt } });
    } catch (error) {
      console.error("Create messenger story failed:", error.message);
      return fail(res, 500, "ثبت استوری انجام نشد.");
    }
  });

  app.get("/api/messenger/stories", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const now = new Date().toISOString();
      db.prepare("DELETE FROM messenger_stories WHERE expires_at<=?").run(now);
      const stories = db.prepare("SELECT s.id,s.user_id,s.body,s.created_at,s.expires_at,u.phone_e164 FROM messenger_stories s JOIN messenger_users u ON u.id=s.user_id WHERE s.expires_at>? ORDER BY s.created_at DESC LIMIT 100").all(now);
      return res.json({ stories });
    } catch (error) {
      console.error("List messenger stories failed:", error.message);
      return fail(res, 500, "دریافت استوری‌ها انجام نشد.");
    }
  });

  app.get("/api/messenger/groups/:id/members", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const group = db.prepare("SELECT id,type FROM messenger_conversations WHERE id=? AND type='group'").get(req.params.id);
      if (!group || !(await isMember(db, group.id, user.id))) return fail(res, 404, "گروه پیدا نشد یا عضو آن نیستید.");
      const members = db.prepare("SELECT u.id,u.phone_e164,m.role,m.joined_at FROM messenger_members m JOIN messenger_users u ON u.id=m.user_id WHERE m.conversation_id=? ORDER BY CASE m.role WHEN 'admin' THEN 0 ELSE 1 END,m.joined_at").all(group.id);
      return res.json({ members });
    } catch (error) {
      console.error("List group members failed:", error.message);
      return fail(res, 500, "دریافت اعضای گروه انجام نشد.");
    }
  });

  app.delete("/api/messenger/groups/:id/members/:memberId", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const group = db.prepare("SELECT id,created_by FROM messenger_conversations WHERE id=? AND type='group'").get(req.params.id);
      if (!group) return fail(res, 404, "گروه پیدا نشد.");
      const actor = db.prepare("SELECT role FROM messenger_members WHERE conversation_id=? AND user_id=?").get(group.id, user.id);
      if (!actor || actor.role !== "admin") return fail(res, 403, "فقط مدیر گروه می‌تواند اعضا را حذف کند.");
      if (req.params.memberId === group.created_by) return fail(res, 409, "سازنده گروه را نمی‌توان حذف کرد.");
      db.prepare("DELETE FROM messenger_members WHERE conversation_id=? AND user_id=?").run(group.id, req.params.memberId);
      return res.json({ ok: true });
    } catch (error) {
      console.error("Remove group member failed:", error.message);
      return fail(res, 500, "حذف عضو انجام نشد.");
    }
  });

  app.post("/api/messenger/conversations/private", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const phone = String(req.body?.phone || "").trim().replace(/[ ()-]/g, "");
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return fail(res, 400, "شماره مخاطب باید با کد کشور و قالب بین‌المللی وارد شود.");
    try {
      const db = await getDb();
      const target = db.prepare("SELECT id, phone_e164 FROM messenger_users WHERE phone_e164=?").get(phone);
      if (!target) return fail(res, 404, "این شماره هنوز در پیام‌رسان نورالقرآن حسابی ندارد.");
      if (target.id === user.id) return fail(res, 400, "نمی‌توانید با حساب خودتان گفت‌وگوی خصوصی بسازید.");
      const pairKey = [user.id, target.id].sort().join(":");
      let conversation = db.prepare("SELECT id FROM messenger_conversations WHERE pair_key=?").get(pairKey);
      if (!conversation) {
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        db.exec("BEGIN IMMEDIATE");
        try {
          db.prepare("INSERT OR IGNORE INTO messenger_conversations (id,type,title,created_by,created_at,pair_key) VALUES (?,'private',NULL,?,?,?)")
            .run(id, user.id, now, pairKey);
          conversation = db.prepare("SELECT id FROM messenger_conversations WHERE pair_key=?").get(pairKey);
          db.prepare("INSERT OR IGNORE INTO messenger_members (conversation_id,user_id,role,joined_at) VALUES (?,?, 'member', ?)")
            .run(conversation.id, user.id, now);
          db.prepare("INSERT OR IGNORE INTO messenger_members (conversation_id,user_id,role,joined_at) VALUES (?,?, 'member', ?)")
            .run(conversation.id, target.id, now);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      return res.json({ ok: true, conversationId: conversation.id, type: "private" });
    } catch (error) {
      console.error("Create private conversation failed:", error.message);
      return fail(res, 500, "ساخت گفت‌وگوی خصوصی انجام نشد.");
    }
  });

  app.post("/api/messenger/groups", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const title = String(req.body?.title || "").trim();
    if (title.length < 2 || title.length > 80) return fail(res, 400, "نام گروه باید بین ۲ تا ۸۰ نویسه باشد.");
    try {
      const db = await getDb();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("INSERT INTO messenger_conversations (id,type,title,created_by,created_at) VALUES (?,'group',?,?,?)")
          .run(id, title, user.id, now);
        db.prepare("INSERT INTO messenger_members (conversation_id,user_id,role,joined_at) VALUES (?,?, 'admin', ?)")
          .run(id, user.id, now);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return res.status(201).json({ ok: true, conversationId: id, title, memberLimit: 1000 });
    } catch (error) {
      console.error("Create messenger group failed:", error.message);
      return fail(res, 500, "ساخت گروه انجام نشد.");
    }
  });

  app.post("/api/messenger/groups/:id/members", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const phone = String(req.body?.phone || "").trim().replace(/[ ()-]/g, "");
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return fail(res, 400, "شماره عضو باید در قالب بین‌المللی باشد.");
    try {
      const db = await getDb();
      const group = db.prepare("SELECT id,type FROM messenger_conversations WHERE id=?").get(req.params.id);
      if (!group || group.type !== "group") return fail(res, 404, "گروه پیدا نشد.");
      const actor = db.prepare("SELECT role FROM messenger_members WHERE conversation_id=? AND user_id=?").get(group.id, user.id);
      if (!actor || actor.role !== "admin") return fail(res, 403, "فقط مدیر گروه می‌تواند عضو اضافه کند.");
      const target = db.prepare("SELECT id FROM messenger_users WHERE phone_e164=?").get(phone);
      if (!target) return fail(res, 404, "این شماره هنوز حساب تأییدشده نورالقرآن ندارد.");
      const now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        const count = db.prepare("SELECT COUNT(*) AS count FROM messenger_members WHERE conversation_id=?").get(group.id).count;
        if (count >= 1000) {
          db.exec("ROLLBACK");
          return fail(res, 409, "ظرفیت گروه به ۱۰۰۰ عضو رسیده است.");
        }
        db.prepare("INSERT OR IGNORE INTO messenger_members (conversation_id,user_id,role,joined_at) VALUES (?,?, 'member', ?)")
          .run(group.id, target.id, now);
        db.exec("COMMIT");
      } catch (error) {
        try { db.exec("ROLLBACK"); } catch {}
        throw error;
      }
      return res.json({ ok: true, added: true });
    } catch (error) {
      console.error("Add messenger group member failed:", error.message);
      return fail(res, 500, "افزودن عضو انجام نشد.");
    }
  });

  app.get("/api/messenger/conversations", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const rows = db.prepare("SELECT c.id,c.type,c.title,c.created_at, (SELECT COUNT(*) FROM messenger_members m2 WHERE m2.conversation_id=c.id) AS member_count, (SELECT body FROM messenger_messages msg WHERE msg.conversation_id=c.id ORDER BY msg.created_at DESC,msg.id DESC LIMIT 1) AS last_message, (SELECT created_at FROM messenger_messages msg WHERE msg.conversation_id=c.id ORDER BY msg.created_at DESC,msg.id DESC LIMIT 1) AS last_message_at FROM messenger_members mine JOIN messenger_conversations c ON c.id=mine.conversation_id WHERE mine.user_id=? ORDER BY COALESCE(last_message_at,c.created_at) DESC LIMIT 100")
        .all(user.id);
      return res.json({ conversations: rows });
    } catch (error) {
      console.error("List messenger conversations failed:", error.message);
      return fail(res, 500, "دریافت فهرست گفتگوها انجام نشد.");
    }
  });


  const uploadRoot = path.join(dataRoot, "messenger-uploads");
  const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024;
  const allowedTypes = new Map([
    [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".png", "image/png"],
    [".webp", "image/webp"], [".gif", "image/gif"],
    [".mp4", "video/mp4"], [".webm", "video/webm"], [".mov", "video/quicktime"],
    [".pdf", "application/pdf"], [".m4a", "audio/mp4"], [".mp3", "audio/mpeg"],
    [".wav", "audio/wav"], [".ogg", "audio/ogg"], [".weba", "audio/webm"]
  ]);
  function safeFileName(value) {
    const name = path.basename(String(value || "file").replace(/[\r\n"]/g, "_")).slice(0, 120);
    return name || "file";
  }
  function matchesFileSignature(buffer, ext) {
    if (ext === ".jpg" || ext === ".jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (ext === ".png") return buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if (ext === ".gif") return buffer.subarray(0, 6).toString("ascii").match(/^GIF8[79]a$/);
    if (ext === ".webp") return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
    if (ext === ".pdf") return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    if (ext === ".mp4" || ext === ".mov") return buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp";
    if (ext === ".webm" || ext === ".weba") return buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
    if (ext === ".m4a") return buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp";
    if (ext === ".wav") return buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE";
    if (ext === ".mp3") return buffer.length >= 3 && (buffer.toString("ascii", 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0));
    if (ext === ".ogg") return buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "OggS";
    return false;
  }

  app.post("/api/messenger/conversations/:id/attachments", express.raw({ type: "application/octet-stream", limit: MAX_ATTACHMENT_BYTES }), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const buffer = req.body;
    if (!Buffer.isBuffer(buffer) || buffer.length < 1) return fail(res, 400, "فایل دریافت نشد.");
    if (buffer.length > MAX_ATTACHMENT_BYTES) return fail(res, 413, "حداکثر حجم هر فایل ۳۰ مگابایت است.");
    const originalName = safeFileName(decodeURIComponent(String(req.headers["x-file-name"] || "file")));
    const ext = path.extname(originalName).toLowerCase();
    const mimeType = allowedTypes.get(ext);
    if (!mimeType || String(req.headers["x-file-type"] || "").toLowerCase() !== mimeType) {
      return fail(res, 415, "فقط عکس، ویدئو و PDF با قالب‌های پشتیبانی‌شده مجاز است.");
    }
    if (!matchesFileSignature(buffer, ext)) return fail(res, 415, "محتوای فایل با پسوند اعلام‌شده مطابقت ندارد.");
    try {
      const db = await getDb();
      if (!(await isMember(db, req.params.id, user.id))) return fail(res, 403, "به این گفت‌وگو دسترسی ندارید.");
      await fs.mkdir(uploadRoot, { recursive: true });
      const id = crypto.randomUUID();
      const messageId = crypto.randomUUID();
      const storedName = id + ext;
      const createdAt = new Date().toISOString();
      const destination = path.join(uploadRoot, storedName);
      await fs.writeFile(destination, buffer, { flag: "wx", mode: 0o600 });
      try {
        db.exec("BEGIN IMMEDIATE");
        db.prepare("INSERT INTO messenger_messages (id,conversation_id,sender_id,body,created_at) VALUES (?,?,?,?,?)")
          .run(messageId, req.params.id, user.id, "[[attachment:" + id + "]]", createdAt);
        db.prepare("INSERT INTO messenger_attachments (id,message_id,conversation_id,uploader_id,stored_name,original_name,mime_type,size_bytes,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .run(id, messageId, req.params.id, user.id, storedName, originalName, mimeType, buffer.length, createdAt);
        db.exec("COMMIT");
      } catch (error) {
        try { db.exec("ROLLBACK"); } catch {}
        await fs.unlink(destination).catch(() => {});
        throw error;
      }
      return res.status(201).json({ ok: true, attachment: { id, messageId, name: originalName, mimeType, size: buffer.length, url: "/api/messenger/attachments/" + id } });
    } catch (error) {
      console.error("Messenger attachment upload failed:", error.message);
      return fail(res, 500, "ذخیره فایل انجام نشد.");
    }
  });

  app.get("/api/messenger/attachments/:id", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const file = db.prepare("SELECT a.* FROM messenger_attachments a JOIN messenger_members m ON m.conversation_id=a.conversation_id AND m.user_id=? WHERE a.id=?").get(user.id, req.params.id);
      if (!file) return fail(res, 404, "فایل پیدا نشد یا دسترسی ندارید.");
      const diskPath = path.join(uploadRoot, file.stored_name);
      if (!diskPath.startsWith(uploadRoot + path.sep)) return fail(res, 400, "مسیر فایل معتبر نیست.");
      await fs.access(diskPath);
      res.set({
        "Content-Type": file.mime_type,
        "Content-Length": String(file.size_bytes),
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.original_name),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store"
      });
      return res.sendFile(diskPath);
    } catch (error) {
      if (error.code === "ENOENT") return fail(res, 404, "فایل روی سرور پیدا نشد.");
      console.error("Messenger attachment download failed:", error.message);
      return fail(res, 500, "دریافت فایل انجام نشد.");
    }
  });

  app.get("/api/messenger/conversations/:id/messages", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50));
    const before = String(req.query.before || "");
    try {
      const db = await getDb();
      if (!(await isMember(db, req.params.id, user.id))) return fail(res, 403, "به این گفت‌وگو دسترسی ندارید.");
      const rows = before
        ? db.prepare("SELECT msg.id,msg.sender_id,msg.body,msg.created_at,a.id AS attachment_id,a.original_name AS attachment_name,a.mime_type AS attachment_mime,a.size_bytes AS attachment_size FROM messenger_messages msg LEFT JOIN messenger_attachments a ON a.message_id=msg.id WHERE msg.conversation_id=? AND msg.created_at<? ORDER BY msg.created_at DESC,msg.id DESC LIMIT ?").all(req.params.id, before, limit)
        : db.prepare("SELECT msg.id,msg.sender_id,msg.body,msg.created_at,a.id AS attachment_id,a.original_name AS attachment_name,a.mime_type AS attachment_mime,a.size_bytes AS attachment_size FROM messenger_messages msg LEFT JOIN messenger_attachments a ON a.message_id=msg.id WHERE msg.conversation_id=? ORDER BY msg.created_at DESC,msg.id DESC LIMIT ?").all(req.params.id, limit);
      return res.json({ messages: rows.reverse() });
    } catch (error) {
      console.error("Read messenger messages failed:", error.message);
      return fail(res, 500, "دریافت پیام‌ها انجام نشد.");
    }
  });

  app.post("/api/messenger/conversations/:id/messages", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = String(req.body?.text || "").trim();
    if (!body || body.length > 4000) return fail(res, 400, "متن پیام نباید خالی یا بیشتر از ۴۰۰۰ نویسه باشد.");
    try {
      const db = await getDb();
      if (!(await isMember(db, req.params.id, user.id))) return fail(res, 403, "به این گفت‌وگو دسترسی ندارید.");
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare("INSERT INTO messenger_messages (id,conversation_id,sender_id,body,created_at) VALUES (?,?,?,?,?)")
        .run(id, req.params.id, user.id, body, createdAt);
      return res.status(201).json({ ok: true, message: { id, conversationId: req.params.id, senderId: user.id, text: body, createdAt } });
    } catch (error) {
      console.error("Send messenger message failed:", error.message);
      return fail(res, 500, "ارسال پیام انجام نشد.");
    }
  });
}

module.exports = { registerMessengerChat };

"use strict";

const path = require("node:path");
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
        db.exec("CREATE TABLE IF NOT EXISTS messenger_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(conversation_id) REFERENCES messenger_conversations(id) ON DELETE CASCADE)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_messages_page ON messenger_messages(conversation_id, created_at DESC, id DESC)");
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

  app.get("/api/messenger/conversations/:id/messages", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 50));
    const before = String(req.query.before || "");
    try {
      const db = await getDb();
      if (!(await isMember(db, req.params.id, user.id))) return fail(res, 403, "به این گفت‌وگو دسترسی ندارید.");
      const rows = before
        ? db.prepare("SELECT id,sender_id,body,created_at FROM messenger_messages WHERE conversation_id=? AND created_at<? ORDER BY created_at DESC,id DESC LIMIT ?").all(req.params.id, before, limit)
        : db.prepare("SELECT id,sender_id,body,created_at FROM messenger_messages WHERE conversation_id=? ORDER BY created_at DESC,id DESC LIMIT ?").all(req.params.id, limit);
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

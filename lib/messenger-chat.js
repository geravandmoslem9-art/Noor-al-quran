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
        db.exec("CREATE TABLE IF NOT EXISTS messenger_blocks (blocker_id TEXT NOT NULL, blocked_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(blocker_id,blocked_id))");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_friend_requests (id TEXT PRIMARY KEY, sender_id TEXT NOT NULL, receiver_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(sender_id,receiver_id), CHECK(sender_id<>receiver_id))");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_friend_requests_receiver ON messenger_friend_requests(receiver_id,status,created_at DESC)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_friend_requests_sender ON messenger_friend_requests(sender_id,status,created_at DESC)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_blocks_blocked ON messenger_blocks(blocked_id,blocker_id)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_stories (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, expires_at TEXT NOT NULL, media_name TEXT, media_type TEXT, media_size INTEGER)");
        const storyColumns = new Set(db.prepare("PRAGMA table_info(messenger_stories)").all().map(column => column.name));
        if (!storyColumns.has("media_name")) db.exec("ALTER TABLE messenger_stories ADD COLUMN media_name TEXT");
        if (!storyColumns.has("media_type")) db.exec("ALTER TABLE messenger_stories ADD COLUMN media_type TEXT");
        if (!storyColumns.has("media_size")) db.exec("ALTER TABLE messenger_stories ADD COLUMN media_size INTEGER");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_stories_expiry ON messenger_stories(expires_at)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(conversation_id) REFERENCES messenger_conversations(id) ON DELETE CASCADE)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_messages_page ON messenger_messages(conversation_id, created_at DESC, id DESC)");
        const userColumns = new Set(db.prepare("PRAGMA table_info(messenger_users)").all().map(column => column.name));
        if (!userColumns.has("last_seen_at")) db.exec("ALTER TABLE messenger_users ADD COLUMN last_seen_at TEXT");
        if (!userColumns.has("last_seen_visibility")) db.exec("ALTER TABLE messenger_users ADD COLUMN last_seen_visibility TEXT NOT NULL DEFAULT 'friends'");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_message_receipts (message_id TEXT NOT NULL, user_id TEXT NOT NULL, delivered_at TEXT, read_at TEXT, PRIMARY KEY(message_id,user_id), FOREIGN KEY(message_id) REFERENCES messenger_messages(id) ON DELETE CASCADE)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_receipts_user ON messenger_message_receipts(user_id,delivered_at,read_at)");

        db.exec("CREATE TABLE IF NOT EXISTS messenger_attachments (id TEXT PRIMARY KEY, message_id TEXT NOT NULL UNIQUE, conversation_id TEXT NOT NULL, uploader_id TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL, FOREIGN KEY(message_id) REFERENCES messenger_messages(id) ON DELETE CASCADE, FOREIGN KEY(conversation_id) REFERENCES messenger_conversations(id) ON DELETE CASCADE)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_calls (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, initiator_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ringing', created_at TEXT NOT NULL, ended_at TEXT)");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_call_participants (call_id TEXT NOT NULL, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ringing', joined_at TEXT, PRIMARY KEY(call_id,user_id))");
        db.exec("CREATE TABLE IF NOT EXISTS messenger_call_events (id TEXT PRIMARY KEY, call_id TEXT NOT NULL, recipient_id TEXT NOT NULL, sender_id TEXT NOT NULL, event_type TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_messenger_call_events_recipient ON messenger_call_events(recipient_id,created_at)");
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
  function privatePeer(db, conversationId, userId) {
    return db.prepare("SELECT user_id FROM messenger_members WHERE conversation_id=? AND user_id<>? LIMIT 1").get(conversationId,userId)?.user_id || "";
  }
  function isBlockedPair(db, userId, peerId) {
    if (!peerId) return false;
    return Boolean(db.prepare("SELECT 1 FROM messenger_blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(userId,peerId,peerId,userId));
  }
  function canInteractInConversation(db, conversationId, userId) {
    const conversation=db.prepare("SELECT type FROM messenger_conversations WHERE id=?").get(conversationId);
    if (!conversation || conversation.type!=="private") return true;
    return !isBlockedPair(db,userId,privatePeer(db,conversationId,userId));
  }


  function createLiveKitToken({apiKey,apiSecret,identity,room,name}) {
    const now=Math.floor(Date.now()/1000);
    const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
    const header=encode({alg:"HS256",typ:"JWT"});
    const payload=encode({iss:apiKey,sub:identity,name,nbf:now-5,iat:now,exp:now+3600,video:{roomJoin:true,room,canPublish:true,canSubscribe:true,canPublishData:true}});
    const unsigned=header+"."+payload;
    return unsigned+"."+crypto.createHmac("sha256",apiSecret).update(unsigned).digest("base64url");
  }
  function liveKitConfig() {
    const url=String(process.env.LIVEKIT_URL||"").trim();
    const apiKey=String(process.env.LIVEKIT_API_KEY||"").trim();
    const apiSecret=String(process.env.LIVEKIT_API_SECRET||"").trim();
    if(!url||!apiKey||!apiSecret||!/^wss?:\/\//i.test(url))return null;
    return {url,apiKey,apiSecret};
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
      const stories = db.prepare("SELECT s.id,s.user_id,s.body,s.created_at,s.expires_at,s.media_type,s.media_size,u.phone_e164 FROM messenger_stories s JOIN messenger_users u ON u.id=s.user_id WHERE s.expires_at>? ORDER BY s.created_at DESC LIMIT 100").all(now);
      return res.json({ stories: stories.map(story => ({ ...story, media_url: story.media_type ? "/api/messenger/stories/" + story.id + "/media" : null })) });
    } catch (error) {
      console.error("List messenger stories failed:", error.message);
      return fail(res, 500, "دریافت استوری‌ها انجام نشد.");
    }
  });

  app.get("/api/messenger/stories/:id/media", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const story = db.prepare("SELECT media_name,media_type,media_size FROM messenger_stories WHERE id=? AND expires_at>?").get(req.params.id, new Date().toISOString());
      if (!story || !story.media_name) return fail(res, 404, "رسانه استوری پیدا نشد یا منقضی شده است.");
      const diskPath = path.join(uploadRoot, story.media_name);
      if (!diskPath.startsWith(uploadRoot + path.sep)) return fail(res, 400, "مسیر رسانه معتبر نیست.");
      await fs.access(diskPath);
      res.set({ "Content-Type": story.media_type, "Content-Length": String(story.media_size), "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
      return res.sendFile(diskPath);
    } catch (error) {
      if (error.code === "ENOENT") return fail(res, 404, "فایل استوری روی سرور پیدا نشد.");
      console.error("Read messenger story media failed:", error.message);
      return fail(res, 500, "نمایش رسانه استوری انجام نشد.");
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


  app.post("/api/messenger/calls", async (req,res)=>{
    const user=await requireUser(req,res); if(!user)return;
    const conversationId=String(req.body?.conversationId||"");
    const kind=req.body?.kind==="video"?"video":req.body?.kind==="audio"?"audio":"";
    if(!conversationId||!kind)return fail(res,400,"گفتگو و نوع تماس معتبر نیست.");
    try{
      const db=await getDb();
      const conversation=db.prepare("SELECT id,type FROM messenger_conversations WHERE id=?").get(conversationId);
      if(!conversation||conversation.type!=="private"||!(await isMember(db,conversationId,user.id)))return fail(res,403,"فعلاً تماس فقط در گفت‌وگوی خصوصی اعضا امکان‌پذیر است.");
      if (!canInteractInConversation(db,conversationId,user.id)) return fail(res,403,"تماس به دلیل مسدودسازی امکان‌پذیر نیست.");
      const active=db.prepare("SELECT id FROM messenger_calls WHERE conversation_id=? AND status IN ('ringing','active') AND created_at>?").get(conversationId,new Date(Date.now()-7200000).toISOString());
      if(active)return fail(res,409,"برای این گفتگو تماس فعالی وجود دارد.");
      const peer=db.prepare("SELECT user_id FROM messenger_members WHERE conversation_id=? AND user_id<>? LIMIT 1").get(conversationId,user.id);
      if(!peer)return fail(res,409,"کاربر دیگری در این گفتگو وجود ندارد.");
      const id=crypto.randomUUID(),now=new Date().toISOString();
      db.prepare("INSERT INTO messenger_calls (id,conversation_id,initiator_id,kind,status,created_at) VALUES (?,?,?,?, 'ringing',?)").run(id,conversationId,user.id,kind,now);
      db.prepare("INSERT INTO messenger_call_participants (call_id,user_id,status) VALUES (?, ?, 'ringing'), (?, ?, 'ringing')").run(id,user.id,id,peer.user_id);
      db.prepare("INSERT INTO messenger_call_events (id,call_id,recipient_id,sender_id,event_type,payload,created_at) VALUES (?,?,?,?,?,?,?)").run(crypto.randomUUID(),id,peer.user_id,user.id,"ring",JSON.stringify({kind,conversationId,caller:user.phone_e164}),now);
      return res.status(201).json({ok:true,call:{id,kind,conversationId,peerUserId:peer.user_id,status:"ringing"}});
    }catch(error){console.error("Start messenger call failed:",error.message);return fail(res,500,"شروع تماس انجام نشد.");}
  });


  app.post("/api/messenger/groups/:id/calls",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const kind=req.body?.kind==="video"?"video":req.body?.kind==="audio"?"audio":"";
    if(!kind)return fail(res,400,"نوع تماس گروهی معتبر نیست.");
    if(!liveKitConfig())return fail(res,503,"زیرساخت تماس گروهی هنوز پیکربندی نشده است؛ اتصال LiveKit لازم است.");
    try{
      const db=await getDb();
      const group=db.prepare("SELECT id FROM messenger_conversations WHERE id=? AND type='group'").get(req.params.id);
      if(!group||!(await isMember(db,group.id,user.id)))return fail(res,403,"فقط اعضای گروه می‌توانند تماس گروهی شروع کنند.");
      const members=db.prepare("SELECT user_id FROM messenger_members WHERE conversation_id=?").all(group.id);
      if(members.length<2)return fail(res,409,"برای تماس گروهی حداقل دو عضو لازم است.");
      if(members.length>1000)return fail(res,409,"تعداد اعضای گروه از سقف ۱۰۰۰ نفر بیشتر است.");
      const active=db.prepare("SELECT id FROM messenger_calls WHERE conversation_id=? AND kind LIKE 'group-%' AND status IN ('ringing','active') AND created_at>?").get(group.id,new Date(Date.now()-7200000).toISOString());
      if(active)return res.status(409).json({error:"برای این گروه تماس فعالی وجود دارد.",callId:active.id});
      const id=crypto.randomUUID(),now=new Date().toISOString();
      db.prepare("INSERT INTO messenger_calls (id,conversation_id,initiator_id,kind,status,created_at) VALUES (?,?,?,?, 'active',?)").run(id,group.id,user.id,"group-"+kind,now);
      const add=db.prepare("INSERT INTO messenger_call_participants (call_id,user_id,status,joined_at) VALUES (?,?,?,?)");
      for(const member of members)add.run(id,member.user_id,member.user_id===user.id?"joined":"invited",member.user_id===user.id?now:null);
      return res.status(201).json({ok:true,call:{id,conversationId:group.id,kind,room:"noor-"+id,status:"active",participantCount:members.length}});
    }catch(error){console.error("Start group call failed:",error.message);return fail(res,500,"شروع تماس گروهی انجام نشد.");}
  });
  app.get("/api/messenger/groups/:id/calls/active",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{
      const db=await getDb();
      if(!(await isMember(db,req.params.id,user.id)))return fail(res,403,"شما عضو این گروه نیستید.");
      const call=db.prepare("SELECT id,kind,status,created_at FROM messenger_calls WHERE conversation_id=? AND kind LIKE 'group-%' AND status IN ('ringing','active') AND created_at>? ORDER BY created_at DESC LIMIT 1").get(req.params.id,new Date(Date.now()-7200000).toISOString());
      if(!call)return res.json({active:false});
      const counts=db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='joined' THEN 1 ELSE 0 END) AS joined FROM messenger_call_participants WHERE call_id=?").get(call.id);
      const mine=db.prepare("SELECT status FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(call.id,user.id);
      return res.json({active:true,call:{...call,kind:call.kind.replace("group-",""),participantCount:counts.total,joinedCount:counts.joined||0,myStatus:mine?.status||"invited"}});
    }catch(error){console.error("Read active group call failed:",error.message);return fail(res,500,"بررسی تماس گروهی انجام نشد.");}
  });
  app.post("/api/messenger/group-calls/:id/token",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const config=liveKitConfig();if(!config)return fail(res,503,"زیرساخت LiveKit هنوز تنظیم نشده است.");
    try{
      const db=await getDb();
      const call=db.prepare("SELECT id,conversation_id,kind,status FROM messenger_calls WHERE id=? AND kind LIKE 'group-%'").get(req.params.id);
      if(!call||call.status==="ended")return fail(res,404,"تماس گروهی فعال پیدا نشد.");
      if(!(await isMember(db,call.conversation_id,user.id)))return fail(res,403,"فقط اعضای گروه می‌توانند وارد تماس شوند.");
      const participant=db.prepare("SELECT status FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(call.id,user.id);
      if(!participant)return fail(res,403,"دسترسی شما به این تماس ثبت نشده است.");
      const now=new Date().toISOString();
      db.prepare("UPDATE messenger_call_participants SET status='joined',joined_at=COALESCE(joined_at,?) WHERE call_id=? AND user_id=?").run(now,call.id,user.id);
      db.prepare("UPDATE messenger_calls SET status='active' WHERE id=?").run(call.id);
      const room="noor-"+call.id;
      const token=createLiveKitToken({apiKey:config.apiKey,apiSecret:config.apiSecret,identity:user.id,room,name:"کاربر نورالقرآن"});
      return res.json({serverUrl:config.url,token,room,kind:call.kind.replace("group-","")});
    }catch(error){console.error("Create group call token failed:",error.message);return fail(res,500,"ورود امن به تماس گروهی انجام نشد.");}
  });
  app.post("/api/messenger/group-calls/:id/leave",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{
      const db=await getDb();
      const participant=db.prepare("SELECT status FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(req.params.id,user.id);
      if(!participant)return fail(res,403,"شما عضو این تماس نیستید.");
      db.prepare("UPDATE messenger_call_participants SET status='left' WHERE call_id=? AND user_id=?").run(req.params.id,user.id);
      const remaining=db.prepare("SELECT COUNT(*) AS count FROM messenger_call_participants WHERE call_id=? AND status='joined'").get(req.params.id).count;
      if(!remaining)db.prepare("UPDATE messenger_calls SET status='ended',ended_at=? WHERE id=?").run(new Date().toISOString(),req.params.id);
      return res.json({ok:true,remaining});
    }catch(error){console.error("Leave group call failed:",error.message);return fail(res,500,"خروج از تماس گروهی انجام نشد.");}
  });
  app.post("/api/messenger/group-calls/:id/end",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{
      const db=await getDb();
      const call=db.prepare("SELECT id,conversation_id,initiator_id FROM messenger_calls WHERE id=? AND kind LIKE 'group-%'").get(req.params.id);
      if(!call)return fail(res,404,"تماس گروهی پیدا نشد.");
      const member=db.prepare("SELECT role FROM messenger_members WHERE conversation_id=? AND user_id=?").get(call.conversation_id,user.id);
      if(!member||!(call.initiator_id===user.id||member.role==="admin"))return fail(res,403,"فقط آغازکننده تماس یا مدیر گروه می‌تواند تماس را برای همه پایان دهد.");
      const now=new Date().toISOString();
      db.prepare("UPDATE messenger_calls SET status='ended',ended_at=? WHERE id=?").run(now,call.id);
      db.prepare("UPDATE messenger_call_participants SET status='left' WHERE call_id=? AND status IN ('joined','invited')").run(call.id);
      return res.json({ok:true});
    }catch(error){console.error("End group call failed:",error.message);return fail(res,500,"پایان تماس گروهی انجام نشد.");}
  });

  app.get("/api/messenger/calls/history",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{
      const db=await getDb();
      const limit=Math.min(100,Math.max(1,Number.parseInt(req.query.limit,10)||30));
      const rows=db.prepare(`SELECT c.id,c.conversation_id,c.kind,c.status,c.created_at,c.ended_at,c.initiator_id,
        other.phone_e164 AS peer_phone,
        CASE WHEN c.initiator_id=? THEN 'outgoing' ELSE 'incoming' END AS direction,
        mine.status AS my_status
        FROM messenger_calls c
        JOIN messenger_call_participants mine ON mine.call_id=c.id AND mine.user_id=?
        JOIN messenger_call_participants theirs ON theirs.call_id=c.id AND theirs.user_id<>?
        JOIN messenger_users other ON other.id=theirs.user_id
        ORDER BY c.created_at DESC LIMIT ?`).all(user.id,user.id,user.id,limit);
      return res.json({calls:rows});
    }catch(error){console.error("Read call history failed:",error.message);return fail(res,500,"دریافت تاریخچه تماس انجام نشد.");}
  });

  app.get("/api/messenger/calls/ice-config",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const iceServers=[
      {urls:["stun:stun.l.google.com:19302","stun:stun1.l.google.com:19302"]}
    ];
    const urls=String(process.env.MESSENGER_TURN_URLS||"").split(",").map(value=>value.trim()).filter(Boolean);
    const username=String(process.env.MESSENGER_TURN_USERNAME||"").trim();
    const credential=String(process.env.MESSENGER_TURN_CREDENTIAL||"").trim();
    if(urls.length&&username&&credential)iceServers.push({urls,username,credential});
    return res.json({iceServers,turnConfigured:iceServers.length>1});
  });

  app.get("/api/messenger/calls/incoming",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{const db=await getDb();const since=String(req.query.since||new Date(Date.now()-60000).toISOString());
      const events=db.prepare("SELECT e.id,e.call_id,e.sender_id,e.payload,e.created_at,c.kind,c.conversation_id FROM messenger_call_events e JOIN messenger_calls c ON c.id=e.call_id WHERE e.recipient_id=? AND e.event_type='ring' AND e.created_at>? AND c.status='ringing' ORDER BY e.created_at LIMIT 20").all(user.id,since);
      return res.json({events:events.map(e=>({...e,payload:JSON.parse(e.payload)}))});
    }catch(error){console.error("Read incoming calls failed:",error.message);return fail(res,500,"بررسی تماس‌های ورودی انجام نشد.");}
  });

  app.get("/api/messenger/calls/:id/events",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{const db=await getDb();const participant=db.prepare("SELECT status FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(req.params.id,user.id);
      if(!participant)return fail(res,403,"شما در این تماس حضور ندارید.");
      const since=String(req.query.since||new Date(Date.now()-30000).toISOString());
      const events=db.prepare("SELECT id,sender_id,event_type,payload,created_at FROM messenger_call_events WHERE call_id=? AND recipient_id=? AND created_at>? ORDER BY created_at LIMIT 100").all(req.params.id,user.id,since);
      const call=db.prepare("SELECT status,kind,initiator_id FROM messenger_calls WHERE id=?").get(req.params.id);
      return res.json({events:events.map(e=>({...e,payload:JSON.parse(e.payload)})),call});
    }catch(error){console.error("Poll call events failed:",error.message);return fail(res,500,"دریافت وضعیت تماس انجام نشد.");}
  });

  app.post("/api/messenger/calls/:id/signal",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const toUserId=String(req.body?.toUserId||""),type=String(req.body?.type||"");
    const allowed=["accept","reject","offer","answer","ice-candidate","end"],payload=req.body?.payload??{};
    if(!toUserId||!allowed.includes(type)||JSON.stringify(payload).length>64000)return fail(res,400,"پیام سیگنالینگ معتبر نیست.");
    try{const db=await getDb();const sender=db.prepare("SELECT status FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(req.params.id,user.id);
      const recipient=db.prepare("SELECT status FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(req.params.id,toUserId);
      const call=db.prepare("SELECT status FROM messenger_calls WHERE id=?").get(req.params.id);
      if(!sender||!recipient||!call)return fail(res,403,"دسترسی به این تماس مجاز نیست.");
      if(call.status==="ended")return fail(res,410,"این تماس پایان یافته است.");
      const now=new Date().toISOString();
      db.prepare("INSERT INTO messenger_call_events (id,call_id,recipient_id,sender_id,event_type,payload,created_at) VALUES (?,?,?,?,?,?,?)").run(crypto.randomUUID(),req.params.id,toUserId,user.id,type,JSON.stringify(payload),now);
      if(type==="accept"){db.prepare("UPDATE messenger_call_participants SET status='joined',joined_at=? WHERE call_id=? AND user_id=?").run(now,req.params.id,user.id);db.prepare("UPDATE messenger_calls SET status='active' WHERE id=?").run(req.params.id);}
      if(type==="reject"||type==="end"){db.prepare("UPDATE messenger_call_participants SET status=? WHERE call_id=? AND user_id=?").run(type==="reject"?"rejected":"left",req.params.id,user.id);db.prepare("UPDATE messenger_calls SET status='ended',ended_at=? WHERE id=?").run(now,req.params.id);}
      return res.json({ok:true});
    }catch(error){console.error("Send call signal failed:",error.message);return fail(res,500,"ارسال سیگنال تماس انجام نشد.");}
  });

  app.post("/api/messenger/calls/:id/end",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{const db=await getDb();const participant=db.prepare("SELECT 1 FROM messenger_call_participants WHERE call_id=? AND user_id=?").get(req.params.id,user.id);if(!participant)return fail(res,403,"شما در این تماس حضور ندارید.");
      const call=db.prepare("SELECT status FROM messenger_calls WHERE id=?").get(req.params.id);if(!call)return fail(res,404,"تماس پیدا نشد.");
      if(call.status!=="ended"){const now=new Date().toISOString();db.prepare("UPDATE messenger_calls SET status='ended',ended_at=? WHERE id=?").run(now,req.params.id);
        db.prepare("UPDATE messenger_call_participants SET status='left' WHERE call_id=? AND user_id=?").run(req.params.id,user.id);
        db.prepare("INSERT INTO messenger_call_events (id,call_id,recipient_id,sender_id,event_type,payload,created_at) SELECT ?,call_id,user_id,?,'end','{}',? FROM messenger_call_participants WHERE call_id=? AND user_id<>?").run(crypto.randomUUID(),user.id,now,req.params.id,user.id);}
      return res.json({ok:true});
    }catch(error){console.error("End call failed:",error.message);return fail(res,500,"پایان تماس انجام نشد.");}
  });



  app.get("/api/messenger/blocks", async (req,res)=>{
    const user=await requireUser(req,res); if(!user)return;
    try{
      const db=await getDb();
      const users=db.prepare("SELECT b.blocked_id AS user_id,u.phone_e164,b.created_at FROM messenger_blocks b JOIN messenger_users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.created_at DESC").all(user.id);
      return res.json({users});
    }catch(error){console.error("List blocked users failed:",error.message);return fail(res,500,"دریافت فهرست مسدودشده‌ها انجام نشد.");}
  });
  app.post("/api/messenger/blocks/:userId", async (req,res)=>{
    const user=await requireUser(req,res); if(!user)return;
    const targetId=String(req.params.userId||"");
    if(!targetId||targetId===user.id)return fail(res,400,"کاربر انتخاب‌شده معتبر نیست.");
    try{
      const db=await getDb();
      const target=db.prepare("SELECT id FROM messenger_users WHERE id=?").get(targetId);
      if(!target)return fail(res,404,"کاربر پیدا نشد.");
      db.prepare("INSERT OR IGNORE INTO messenger_blocks (blocker_id,blocked_id,created_at) VALUES (?,?,?)").run(user.id,targetId,new Date().toISOString());
      const now=new Date().toISOString();
      db.prepare("UPDATE messenger_calls SET status='ended',ended_at=? WHERE conversation_id IN (SELECT mine.conversation_id FROM messenger_members mine JOIN messenger_members peer ON peer.conversation_id=mine.conversation_id WHERE mine.user_id=? AND peer.user_id=?) AND status IN ('ringing','active')").run(now,user.id,targetId);
      return res.json({ok:true,blocked:true});
    }catch(error){console.error("Block messenger user failed:",error.message);return fail(res,500,"مسدودسازی کاربر انجام نشد.");}
  });
  app.delete("/api/messenger/blocks/:userId", async (req,res)=>{
    const user=await requireUser(req,res); if(!user)return;
    try{
      const db=await getDb();
      const result=db.prepare("DELETE FROM messenger_blocks WHERE blocker_id=? AND blocked_id=?").run(user.id,String(req.params.userId||""));
      return res.json({ok:true,unblocked:result.changes>0});
    }catch(error){console.error("Unblock messenger user failed:",error.message);return fail(res,500,"لغو مسدودی انجام نشد.");}
  });


  // Friend requests are private to the two participants; usernames are used instead of phone numbers.
  app.get("/api/messenger/friends",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{
      const db=await getDb();
      const friends=db.prepare("SELECT u.id,u.username,u.display_name AS displayName,u.avatar_url AS avatarName,r.updated_at AS since FROM messenger_friend_requests r JOIN messenger_users u ON u.id=CASE WHEN r.sender_id=? THEN r.receiver_id ELSE r.sender_id END WHERE (r.sender_id=? OR r.receiver_id=?) AND r.status='accepted' ORDER BY r.updated_at DESC").all(user.id,user.id,user.id);
      const incoming=db.prepare("SELECT r.id,r.created_at AS createdAt,u.id AS userId,u.username,u.display_name AS displayName,u.bio,u.avatar_url AS avatarName FROM messenger_friend_requests r JOIN messenger_users u ON u.id=r.sender_id WHERE r.receiver_id=? AND r.status='pending' ORDER BY r.created_at DESC").all(user.id);
      const outgoing=db.prepare("SELECT r.id,r.created_at AS createdAt,u.id AS userId,u.username,u.display_name AS displayName,u.avatar_url AS avatarName FROM messenger_friend_requests r JOIN messenger_users u ON u.id=r.receiver_id WHERE r.sender_id=? AND r.status='pending' ORDER BY r.created_at DESC").all(user.id);
      const shape=row=>({...row,avatarUrl:row.avatarName?"/api/messenger/avatar/"+encodeURIComponent(row.avatarName):null,avatarName:undefined});
      return res.json({friends:friends.map(shape),incoming:incoming.map(shape),outgoing:outgoing.map(shape)});
    }catch(error){console.error("List messenger friends failed:",error.message);return fail(res,500,"دریافت فهرست دوستان انجام نشد.");}
  });
  app.post("/api/messenger/friend-requests",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const username=String(req.body?.username||"").trim().replace(/^@/,"").toLowerCase();
    if(!/^[a-z][a-z0-9_.]{2,23}$/.test(username))return fail(res,400,"نام کاربری معتبر وارد کنید.");
    try{
      const db=await getDb(),target=db.prepare("SELECT id FROM messenger_users WHERE username=? COLLATE NOCASE").get(username);
      if(!target)return fail(res,404,"کاربری با این نام کاربری پیدا نشد.");
      if(target.id===user.id)return fail(res,400,"نمی‌توانید برای خودتان درخواست دوستی بفرستید.");
      if(isBlockedPair(db,user.id,target.id))return fail(res,403,"به دلیل تنظیمات مسدودسازی امکان ارسال درخواست نیست.");
      const reverse=db.prepare("SELECT id,status FROM messenger_friend_requests WHERE sender_id=? AND receiver_id=?").get(target.id,user.id);
      if(reverse?.status==="accepted")return res.json({ok:true,status:"friends",message:"این کاربر از قبل در فهرست دوستان شماست."});
      if(reverse?.status==="pending")return res.json({ok:true,status:"incoming",requestId:reverse.id,message:"این کاربر قبلاً برای شما درخواست فرستاده است؛ آن را در درخواست‌های دریافتی بررسی کنید."});
      const existing=db.prepare("SELECT id,status FROM messenger_friend_requests WHERE sender_id=? AND receiver_id=?").get(user.id,target.id);
      if(existing?.status==="accepted")return res.json({ok:true,status:"friends",message:"این کاربر از قبل در فهرست دوستان شماست."});
      const now=new Date().toISOString();
      if(existing?.status==="pending")return res.json({ok:true,status:"pending",requestId:existing.id,message:"درخواست قبلاً ارسال شده و منتظر پاسخ است."});
      if(existing)db.prepare("UPDATE messenger_friend_requests SET status='pending',created_at=?,updated_at=? WHERE id=?").run(now,now,existing.id);
      else db.prepare("INSERT INTO messenger_friend_requests(id,sender_id,receiver_id,status,created_at,updated_at) VALUES(?,?,?,'pending',?,?)").run(crypto.randomUUID(),user.id,target.id,now,now);
      const row=db.prepare("SELECT id FROM messenger_friend_requests WHERE sender_id=? AND receiver_id=?").get(user.id,target.id);
      return res.status(201).json({ok:true,status:"pending",requestId:row.id,message:"درخواست دوستی ارسال شد."});
    }catch(error){console.error("Create messenger friend request failed:",error.message);return fail(res,500,"ارسال درخواست دوستی انجام نشد.");}
  });
  app.patch("/api/messenger/friend-requests/:id",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const action=String(req.body?.action||"");
    if(!["accept","reject"].includes(action))return fail(res,400,"عملیات درخواست معتبر نیست.");
    try{
      const db=await getDb(),row=db.prepare("SELECT id,sender_id,receiver_id,status FROM messenger_friend_requests WHERE id=? AND receiver_id=?").get(String(req.params.id),user.id);
      if(!row)return fail(res,404,"درخواست دریافتی پیدا نشد.");
      if(row.status!=="pending")return fail(res,409,"این درخواست قبلاً تعیین تکلیف شده است.");
      const now=new Date().toISOString();
      db.prepare("UPDATE messenger_friend_requests SET status=?,updated_at=? WHERE id=? AND status='pending'").run(action==="accept"?"accepted":"rejected",now,row.id);
      return res.json({ok:true,status:action==="accept"?"accepted":"rejected"});
    }catch(error){console.error("Update messenger friend request failed:",error.message);return fail(res,500,"ثبت پاسخ درخواست انجام نشد.");}
  });
  app.delete("/api/messenger/friends/:userId",async(req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    const peer=String(req.params.userId||"");
    try{
      const db=await getDb();
      const result=db.prepare("UPDATE messenger_friend_requests SET status='rejected',updated_at=? WHERE status='accepted' AND ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?))").run(new Date().toISOString(),user.id,peer,peer,user.id);
      return res.json({ok:true,removed:result.changes>0});
    }catch(error){console.error("Remove messenger friend failed:",error.message);return fail(res,500,"حذف دوست انجام نشد.");}
  });

  // Match only contacts explicitly selected by the signed-in user; never expose the global user directory.
  app.post("/api/messenger/contacts/match", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const input = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    if (!input.length || input.length > 100) return fail(res, 400, "حداکثر ۱۰۰ مخاطب انتخاب‌شده را هم‌زمان بررسی کنید.");
    const normalizePhone = value => {
      let phone = String(value || "").replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
        .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/[\s().-]/g, "");
      if (phone.startsWith("00")) phone = "+" + phone.slice(2);
      return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : "";
    };
    const normalizeEmail = value => {
      const email = String(value || "").trim().toLowerCase();
      return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
    };
    try {
      const db = await getDb();
      const byPhone = db.prepare("SELECT id FROM messenger_users WHERE phone_e164=?");
      const byEmail = db.prepare("SELECT id FROM messenger_users WHERE email=? COLLATE NOCASE AND email_verified_at IS NOT NULL");
      const seen = new Set(), matches = new Map();
      for (const item of input) {
        const name = String(item?.name || "").slice(0, 80);
        const phone = normalizePhone(item?.phone), email = normalizeEmail(item?.email);
        let account = null, matchType = "";
        if (phone && !seen.has("p:"+phone)) {
          seen.add("p:"+phone);
          if (phone !== user.phone_e164) account = byPhone.get(phone);
          if (account) matchType = "phone";
        }
        if (!account && email && !seen.has("e:"+email)) {
          seen.add("e:"+email);
          if (!user.email || email !== String(user.email).toLowerCase()) account = byEmail.get(email);
          if (account) matchType = "email";
        }
        if (account && account.id !== user.id && !matches.has(account.id))
          matches.set(account.id, { userId: account.id, displayName: name, matchType });
      }
      return res.json({ matches: [...matches.values()], checked: seen.size, note: "فقط مخاطبینی بررسی شدند که خودتان انتخاب کردید؛ ایمیل فقط در صورت تأیید حساب نور تطبیق داده می‌شود." });
    } catch (error) {
      console.error("Match messenger contacts failed:", error.message);
      return fail(res, 500, "بررسی مخاطبین انجام نشد.");
    }
  });

  app.post("/api/messenger/conversations/private", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const phone = String(req.body?.phone || "").trim().replace(/[ ()-]/g, "");
    const username = String(req.body?.username || "").trim().replace(/^@/, "").toLowerCase();
    const targetUserId = String(req.body?.userId || "").trim();
    if (!targetUserId && !/^\+[1-9]\d{7,14}$/.test(phone) && !/^[a-z][a-z0-9_.]{2,23}$/.test(username)) {
      return fail(res, 400, "شناسه عضو، نام کاربری معتبر یا شماره با کد کشور را وارد کنید.");
    }
    try {
      const db = await getDb();
      const target = targetUserId
        ? db.prepare("SELECT id, phone_e164 FROM messenger_users WHERE id=?").get(targetUserId)
        : username
          ? db.prepare("SELECT id, phone_e164 FROM messenger_users WHERE username=? COLLATE NOCASE").get(username)
          : db.prepare("SELECT id, phone_e164 FROM messenger_users WHERE phone_e164=?").get(phone);
      if (!target) return fail(res, 404, "این عضو در پیام‌رسان نور پیدا نشد.");
      if (target.id === user.id) return fail(res, 400, "نمی‌توانید با حساب خودتان گفت‌وگوی خصوصی بسازید.");
      if (isBlockedPair(db,user.id,target.id)) return fail(res,403,"گفت‌وگو با این کاربر به دلیل تنظیمات مسدودسازی امکان‌پذیر نیست.");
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


  app.post("/api/messenger/presence/heartbeat", async (req,res)=>{
    const user=await requireUser(req,res); if(!user)return;
    try{const db=await getDb(),now=new Date().toISOString();db.prepare("UPDATE messenger_users SET last_seen_at=? WHERE id=?").run(now,user.id);return res.json({ok:true,lastSeenAt:now});}
    catch(error){console.error("Messenger presence heartbeat failed:",error.message);return fail(res,500,"به‌روزرسانی وضعیت حضور انجام نشد.");}
  });
  app.get("/api/messenger/presence/settings", async (req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{const db=await getDb();const row=db.prepare("SELECT last_seen_visibility FROM messenger_users WHERE id=?").get(user.id);return res.json({visibility:row?.last_seen_visibility||"friends"});}
    catch(error){console.error("Read presence settings failed:",error.message);return fail(res,500,"دریافت تنظیمات حضور انجام نشد.");}
  });
  app.patch("/api/messenger/presence/settings", async (req,res)=>{
    const user=await requireUser(req,res);if(!user)return;const visibility=String(req.body?.visibility||"");
    if(!["everyone","friends","nobody"].includes(visibility))return fail(res,400,"گزینه حریم خصوصی معتبر نیست.");
    try{const db=await getDb();db.prepare("UPDATE messenger_users SET last_seen_visibility=? WHERE id=?").run(visibility,user.id);return res.json({ok:true,visibility});}
    catch(error){console.error("Update presence settings failed:",error.message);return fail(res,500,"ذخیره تنظیمات حضور انجام نشد.");}
  });
  app.post("/api/messenger/conversations/:id/read", async (req,res)=>{
    const user=await requireUser(req,res);if(!user)return;
    try{const db=await getDb();if(!(await isMember(db,req.params.id,user.id)))return fail(res,403,"به این گفت‌وگو دسترسی ندارید.");
      const now=new Date().toISOString();db.prepare("UPDATE messenger_message_receipts SET read_at=COALESCE(read_at,?),delivered_at=COALESCE(delivered_at,?) WHERE user_id=? AND message_id IN (SELECT id FROM messenger_messages WHERE conversation_id=? AND sender_id<>?)").run(now,now,user.id,req.params.id,user.id);
      return res.json({ok:true,readAt:now});
    }catch(error){console.error("Mark messenger messages read failed:",error.message);return fail(res,500,"ثبت وضعیت خواندن پیام‌ها انجام نشد.");}
  });

  app.get("/api/messenger/conversations", async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const db = await getDb();
      const rows = db.prepare("SELECT c.id,c.type,c.title,c.created_at, (SELECT COUNT(*) FROM messenger_members m2 WHERE m2.conversation_id=c.id) AS member_count, (SELECT body FROM messenger_messages msg WHERE msg.conversation_id=c.id ORDER BY msg.created_at DESC,msg.id DESC LIMIT 1) AS last_message, (SELECT created_at FROM messenger_messages msg WHERE msg.conversation_id=c.id ORDER BY msg.created_at DESC,msg.id DESC LIMIT 1) AS last_message_at, (SELECT u.id FROM messenger_members peer JOIN messenger_users u ON u.id=peer.user_id WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1) AS peer_user_id, (SELECT u.display_name FROM messenger_members peer JOIN messenger_users u ON u.id=peer.user_id WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1) AS peer_display_name, (SELECT u.username FROM messenger_members peer JOIN messenger_users u ON u.id=peer.user_id WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1) AS peer_username,
        (SELECT u.last_seen_at FROM messenger_members peer JOIN messenger_users u ON u.id=peer.user_id WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1) AS peer_last_seen_at,
        (SELECT u.last_seen_visibility FROM messenger_members peer JOIN messenger_users u ON u.id=peer.user_id WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1) AS peer_last_seen_visibility, (SELECT COUNT(*) FROM messenger_blocks b WHERE (b.blocker_id=mine.user_id AND b.blocked_id=(SELECT peer.user_id FROM messenger_members peer WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1)) OR (b.blocker_id=(SELECT peer.user_id FROM messenger_members peer WHERE peer.conversation_id=c.id AND peer.user_id<>mine.user_id LIMIT 1) AND b.blocked_id=mine.user_id)) AS blocked_either_way FROM messenger_members mine JOIN messenger_conversations c ON c.id=mine.conversation_id WHERE mine.user_id=? ORDER BY COALESCE(last_message_at,c.created_at) DESC LIMIT 100")
        .all(user.id);
      const friendCheck=db.prepare("SELECT 1 FROM messenger_friend_requests WHERE status='accepted' AND ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?))");
      const conversations=rows.map(row=>{const isFriend=row.peer_user_id?Boolean(friendCheck.get(user.id,row.peer_user_id,row.peer_user_id,user.id)):false;
        const visible=row.peer_last_seen_visibility==="everyone"||(row.peer_last_seen_visibility==="friends"&&isFriend);
        const online=visible&&row.peer_last_seen_at&&Date.now()-Date.parse(row.peer_last_seen_at)<90000;
        return {...row,peer_last_seen_at:visible?row.peer_last_seen_at:null,peer_online:Boolean(online)};
      });
      return res.json({ conversations });
    } catch (error) {
      console.error("List messenger conversations failed:", error.message);
      return fail(res, 500, "دریافت فهرست گفتگوها انجام نشد.");
    }
  });


  const uploadRoot = path.join(dataRoot, "messenger-uploads");

  const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
  app.post("/api/messenger/profile/avatar", express.raw({ type: "application/octet-stream", limit: MAX_AVATAR_BYTES }), async (req,res)=>{
    const user=await requireUser(req,res); if(!user)return;
    const buffer=req.body;
    if(!Buffer.isBuffer(buffer)||buffer.length<1)return fail(res,400,"فایل تصویر دریافت نشد.");
    if(buffer.length>MAX_AVATAR_BYTES)return fail(res,413,"حجم تصویر پروفایل حداکثر ۵ مگابایت است.");
    let originalName;
    try{originalName=safeFileName(decodeURIComponent(String(req.headers["x-file-name"]||"avatar")));}catch{return fail(res,400,"نام فایل معتبر نیست.");}
    const ext=path.extname(originalName).toLowerCase();
    const mimeType=allowedTypes.get(ext);
    if(![".jpg",".jpeg",".png",".webp"].includes(ext)||!mimeType||String(req.headers["x-file-type"]||"").toLowerCase()!==mimeType||!matchesFileSignature(buffer,ext))return fail(res,415,"فقط تصویر معتبر JPG، PNG یا WebP پذیرفته می‌شود.");
    try{
      const db=await getDb(),id=crypto.randomUUID(),storedName="avatar-"+id+ext;
      await fs.mkdir(uploadRoot,{recursive:true});
      const destination=path.join(uploadRoot,storedName);
      await fs.writeFile(destination,buffer,{flag:"wx",mode:0o600});
      const old=db.prepare("SELECT avatar_url FROM messenger_users WHERE id=?").get(user.id)?.avatar_url;
      try{db.prepare("UPDATE messenger_users SET avatar_url=? WHERE id=?").run(storedName,user.id);}
      catch(error){await fs.unlink(destination).catch(()=>{});throw error;}
      if(old&&/^avatar-[a-f0-9-]+\\.(jpg|jpeg|png|webp)$/.test(old))await fs.unlink(path.join(uploadRoot,old)).catch(()=>{});
      return res.json({ok:true,avatarUrl:"/api/messenger/avatar/"+encodeURIComponent(storedName)});
    }catch(error){console.error("Save messenger avatar failed:",error.message);return fail(res,500,"ذخیره تصویر پروفایل انجام نشد.");}
  });
  app.get("/api/messenger/avatar/:name",async(req,res)=>{
    try{
      const name=String(req.params.name||"");
      if(!/^avatar-[a-f0-9-]+\\.(jpg|jpeg|png|webp)$/.test(name))return fail(res,404,"تصویر پیدا نشد.");
      const db=await getDb(),owner=db.prepare("SELECT id FROM messenger_users WHERE avatar_url=?").get(name);
      if(!owner)return fail(res,404,"تصویر پیدا نشد.");
      const diskPath=path.join(uploadRoot,name);await fs.access(diskPath);
      res.set({"Content-Type":allowedTypes.get(path.extname(name).toLowerCase()),"X-Content-Type-Options":"nosniff","Cache-Control":"public, max-age=3600"});
      return res.sendFile(diskPath);
    }catch(error){if(error.code==="ENOENT")return fail(res,404,"تصویر پیدا نشد.");console.error("Read messenger avatar failed:",error.message);return fail(res,500,"نمایش تصویر انجام نشد.");}
  });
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

  app.post("/api/messenger/stories/media", express.raw({ type: "application/octet-stream", limit: MAX_ATTACHMENT_BYTES }), async (req, res) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const buffer = req.body;
    if (!Buffer.isBuffer(buffer) || buffer.length < 1) return fail(res, 400, "فایل استوری دریافت نشد.");
    let originalName;
    try { originalName = safeFileName(decodeURIComponent(String(req.headers["x-file-name"] || "story"))); }
    catch { return fail(res, 400, "نام فایل معتبر نیست."); }
    const ext = path.extname(originalName).toLowerCase();
    const mimeType = allowedTypes.get(ext);
    if (!mimeType || (!mimeType.startsWith("image/") && !mimeType.startsWith("video/")) || String(req.headers["x-file-type"] || "").toLowerCase() !== mimeType) return fail(res, 415, "استوری فقط می‌تواند عکس یا ویدئوی معتبر باشد.");
    if (!matchesFileSignature(buffer, ext)) return fail(res, 415, "محتوای فایل با پسوند اعلام‌شده مطابقت ندارد.");
    let body = String(req.headers["x-story-text"] || "").trim();
    try { body = decodeURIComponent(body).slice(0, 500); } catch { return fail(res, 400, "متن استوری معتبر نیست."); }
    try {
      const db = await getDb(), now = new Date(), createdAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + 86400000).toISOString(), id = crypto.randomUUID();
      const storedName = "story-" + id + ext;
      await fs.mkdir(uploadRoot, { recursive: true });
      const destination = path.join(uploadRoot, storedName);
      await fs.writeFile(destination, buffer, { flag: "wx", mode: 0o600 });
      try {
        db.prepare("INSERT INTO messenger_stories (id,user_id,body,created_at,expires_at,media_name,media_type,media_size) VALUES (?,?,?,?,?,?,?,?)").run(id,user.id,body,createdAt,expiresAt,storedName,mimeType,buffer.length);
      } catch (error) { await fs.unlink(destination).catch(() => {}); throw error; }
      return res.status(201).json({ ok: true, story: { id, text: body, mediaType: mimeType, createdAt, expiresAt } });
    } catch (error) {
      console.error("Create messenger media story failed:", error.message);
      return fail(res, 500, "ثبت استوری رسانه‌ای انجام نشد.");
    }
  });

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
      if (!canInteractInConversation(db,req.params.id,user.id)) return fail(res,403,"ارسال فایل به دلیل مسدودسازی امکان‌پذیر نیست.");
      if (!canInteractInConversation(db,req.params.id,user.id)) return fail(res,403,"این گفت‌وگو به دلیل مسدودسازی در دسترس نیست.");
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
        const attachmentRecipients=db.prepare("SELECT user_id FROM messenger_members WHERE conversation_id=? AND user_id<>?").all(req.params.id,user.id);
        const addAttachmentReceipt=db.prepare("INSERT OR IGNORE INTO messenger_message_receipts(message_id,user_id) VALUES(?,?)");
        for(const recipient of attachmentRecipients)addAttachmentReceipt.run(messageId,recipient.user_id);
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
      if (file && !canInteractInConversation(db,file.conversation_id,user.id)) return fail(res,403,"دسترسی به فایل به دلیل مسدودسازی امکان‌پذیر نیست.");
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
      if (!canInteractInConversation(db,req.params.id,user.id)) return fail(res,403,"این گفت‌وگو به دلیل مسدودسازی در دسترس نیست.");
      const rows = before
        ? db.prepare("SELECT msg.id,msg.sender_id,msg.body,msg.created_at,a.id AS attachment_id,a.original_name AS attachment_name,a.mime_type AS attachment_mime,a.size_bytes AS attachment_size,(SELECT COUNT(*) FROM messenger_message_receipts r WHERE r.message_id=msg.id AND r.delivered_at IS NOT NULL) AS delivered_count,(SELECT COUNT(*) FROM messenger_message_receipts r WHERE r.message_id=msg.id AND r.read_at IS NOT NULL) AS read_count,(SELECT COUNT(*) FROM messenger_message_receipts r WHERE r.message_id=msg.id) AS recipient_count FROM messenger_messages msg LEFT JOIN messenger_attachments a ON a.message_id=msg.id WHERE msg.conversation_id=? AND msg.created_at<? ORDER BY msg.created_at DESC,msg.id DESC LIMIT ?").all(req.params.id, before, limit)
        : db.prepare("SELECT msg.id,msg.sender_id,msg.body,msg.created_at,a.id AS attachment_id,a.original_name AS attachment_name,a.mime_type AS attachment_mime,a.size_bytes AS attachment_size,(SELECT COUNT(*) FROM messenger_message_receipts r WHERE r.message_id=msg.id AND r.delivered_at IS NOT NULL) AS delivered_count,(SELECT COUNT(*) FROM messenger_message_receipts r WHERE r.message_id=msg.id AND r.read_at IS NOT NULL) AS read_count,(SELECT COUNT(*) FROM messenger_message_receipts r WHERE r.message_id=msg.id) AS recipient_count FROM messenger_messages msg LEFT JOIN messenger_attachments a ON a.message_id=msg.id WHERE msg.conversation_id=? ORDER BY msg.created_at DESC,msg.id DESC LIMIT ?").all(req.params.id, limit);
      const now=new Date().toISOString(),markDelivered=db.prepare("UPDATE messenger_message_receipts SET delivered_at=COALESCE(delivered_at,?) WHERE user_id=? AND message_id=?");
      for(const row of rows)if(row.sender_id!==user.id)markDelivered.run(now,user.id,row.id);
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
      if (!canInteractInConversation(db,req.params.id,user.id)) return fail(res,403,"ارسال پیام به دلیل مسدودسازی امکان‌پذیر نیست.");
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare("INSERT INTO messenger_messages (id,conversation_id,sender_id,body,created_at) VALUES (?,?,?,?,?)")
        .run(id, req.params.id, user.id, body, createdAt);
      const recipients=db.prepare("SELECT user_id FROM messenger_members WHERE conversation_id=? AND user_id<>?").all(req.params.id,user.id);
      const addReceipt=db.prepare("INSERT OR IGNORE INTO messenger_message_receipts(message_id,user_id) VALUES(?,?)");
      for(const recipient of recipients)addReceipt.run(id,recipient.user_id);
      return res.status(201).json({ ok: true, message: { id, conversationId: req.params.id, senderId: user.id, text: body, createdAt } });
    } catch (error) {
      console.error("Send messenger message failed:", error.message);
      return fail(res, 500, "ارسال پیام انجام نشد.");
    }
  });
}

module.exports = { registerMessengerChat };

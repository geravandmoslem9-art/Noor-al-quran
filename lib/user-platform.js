"use strict";
const crypto=require("node:crypto");
const fs=require("node:fs/promises");
const path=require("node:path");
const TTL=5*60*1000, SESSION_TTL=30*24*60*60*1000;
const phoneNorm=v=>{const s=String(v||"").replace(/[\s().-]/g,"");return /^\+[1-9]\d{7,14}$/.test(s)?s:null};
const RESERVED=new Set(["admin","administrator","support","moderator","official","root","system","api","nooralquran"]);
const userNorm=v=>{const s=String(v||"").trim().replace(/^@/,"").toLowerCase();return /^[a-z0-9_.]{3,24}$/.test(s)&&!RESERVED.has(s)?s:null};
const hash=v=>crypto.createHash("sha256").update(String(v)).digest("hex");
const mac=(k,v)=>crypto.createHmac("sha256",k).update(String(v)).digest("hex");
const equal=(a,b)=>{if(!/^[a-f0-9]{64}$/i.test(String(a||""))||!/^[a-f0-9]{64}$/i.test(String(b||"")))return false;return crypto.timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"))};
const cookies=h=>Object.fromEntries(String(h||"").split(";").map(x=>x.trim().split("=")).filter(x=>x.length>=2));
const pub=u=>({id:u.id,username:u.username,displayName:u.display_name,bio:u.bio||"",discoverable:!!u.discoverable,createdAt:u.created_at});

async function initializeUserPlatform(app,{dataRoot=process.env.DATA_DIR||"/data",secret=process.env.AUTH_SECRET}={}){
 await fs.mkdir(dataRoot,{recursive:true});
 const secretPath=path.join(dataRoot,"noor-auth-secret");
 if(!secret){try{secret=await fs.readFile(secretPath,"utf8")}catch(e){if(e.code!=="ENOENT")throw e;secret=crypto.randomBytes(48).toString("base64url");try{await fs.writeFile(secretPath,secret,{mode:0o600,flag:"wx"})}catch(w){if(w.code!=="EEXIST")throw w;secret=await fs.readFile(secretPath,"utf8")}}}
 if(String(secret).length<32)throw Error("AUTH_SECRET must be at least 32 characters");
 const {DatabaseSync}=require("node:sqlite");
 const db=new DatabaseSync(path.join(dataRoot,"noor-users.sqlite"));
 db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");
 db.exec("CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,phone_e164 TEXT NOT NULL UNIQUE,phone_verified_at TEXT NOT NULL,username TEXT NOT NULL UNIQUE,username_normalized TEXT NOT NULL UNIQUE,display_name TEXT NOT NULL,bio TEXT NOT NULL DEFAULT '',discoverable INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)");
 db.exec("CREATE TABLE IF NOT EXISTS otp_challenges(id TEXT PRIMARY KEY,phone_e164 TEXT NOT NULL,phone_hash TEXT NOT NULL,ip_hash TEXT NOT NULL,code_hash TEXT NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,verified_at INTEGER,registration_hash TEXT,consumed_at INTEGER,created_at INTEGER NOT NULL)");
 db.exec("CREATE INDEX IF NOT EXISTS otp_phone_idx ON otp_challenges(phone_hash,created_at DESC)");
 db.exec("CREATE INDEX IF NOT EXISTS otp_ip_idx ON otp_challenges(ip_hash,created_at DESC)");
 db.exec("CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,expires_at INTEGER NOT NULL,revoked_at INTEGER,created_at TEXT NOT NULL)");
 db.exec("CREATE TABLE IF NOT EXISTS push_subscriptions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,endpoint TEXT NOT NULL UNIQUE,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)");
 db.exec("CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id,updated_at DESC)");

 db.exec(`
  CREATE TABLE IF NOT EXISTS stories(
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   text TEXT NOT NULL DEFAULT '',image_data TEXT,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS stories_expiry_idx ON stories(expires_at,created_at DESC);
  CREATE TABLE IF NOT EXISTS story_views(
   story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
   viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   viewed_at INTEGER NOT NULL,PRIMARY KEY(story_id,viewer_id)
  );
  CREATE TABLE IF NOT EXISTS blocks(
   blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   created_at INTEGER NOT NULL,PRIMARY KEY(blocker_id,blocked_id),CHECK(blocker_id<>blocked_id)
  );
  CREATE TABLE IF NOT EXISTS user_reports(
   id TEXT PRIMARY KEY,reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   reason TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS message_requests(
   id TEXT PRIMARY KEY,sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   initial_text TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',
   created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,CHECK(sender_id<>receiver_id)
  );
  CREATE INDEX IF NOT EXISTS message_requests_inbox_idx ON message_requests(receiver_id,status,created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending_message_request_idx ON message_requests(sender_id,receiver_id) WHERE status='pending';
  CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS conversation_members(
   conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   last_read_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(conversation_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS messages(
   id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
   sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   body TEXT NOT NULL,created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(conversation_id,created_at DESC);
  CREATE TABLE IF NOT EXISTS calls(
   id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
   caller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   callee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   kind TEXT NOT NULL CHECK(kind IN ('audio','video')),
   status TEXT NOT NULL CHECK(status IN ('ringing','active','rejected','missed','ended')),
   created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS calls_callee_status_idx ON calls(callee_id,status,created_at DESC);
  CREATE INDEX IF NOT EXISTS calls_participants_idx ON calls(caller_id,callee_id,status,expires_at);
  CREATE TABLE IF NOT EXISTS call_signals(
   id INTEGER PRIMARY KEY AUTOINCREMENT,call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
   sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   kind TEXT NOT NULL CHECK(kind IN ('offer','answer','candidate')),
   payload TEXT NOT NULL,created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS call_signals_poll_idx ON call_signals(call_id,id);
 `);

 // Backward-compatible conversation metadata for group messaging.
 const conversationColumns=new Set(db.prepare("PRAGMA table_info(conversations)").all().map(x=>x.name));
 if(!conversationColumns.has("is_group"))db.exec("ALTER TABLE conversations ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0");
 if(!conversationColumns.has("title"))db.exec("ALTER TABLE conversations ADD COLUMN title TEXT");
 if(!conversationColumns.has("created_by"))db.exec("ALTER TABLE conversations ADD COLUMN created_by TEXT REFERENCES users(id)");
 // Backward-compatible media columns for existing message databases.
 const messageColumns=new Set(db.prepare("PRAGMA table_info(messages)").all().map(x=>x.name));
 if(!messageColumns.has("media_data"))db.exec("ALTER TABLE messages ADD COLUMN media_data TEXT");
 if(!messageColumns.has("media_type"))db.exec("ALTER TABLE messages ADD COLUMN media_type TEXT");
 const p={
  latest:db.prepare("SELECT * FROM otp_challenges WHERE phone_hash=? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1"),
  latestAny:db.prepare("SELECT * FROM otp_challenges WHERE phone_hash=? ORDER BY created_at DESC LIMIT 1"),
  counts:db.prepare("SELECT COUNT(*) n FROM otp_challenges WHERE phone_hash=? AND created_at>?"),
  ipCounts:db.prepare("SELECT COUNT(*) n FROM otp_challenges WHERE ip_hash=? AND created_at>?"),
  insertOtp:db.prepare("INSERT INTO otp_challenges(id,phone_e164,phone_hash,ip_hash,code_hash,expires_at,created_at) VALUES(?,?,?,?,?,?,?)"),
  updateOtp:db.prepare("UPDATE otp_challenges SET attempts=?,verified_at=?,registration_hash=?,consumed_at=? WHERE id=?"),
  userPhone:db.prepare("SELECT * FROM users WHERE phone_e164=?"),
  username:db.prepare("SELECT id FROM users WHERE username_normalized=?"),
  insertUser:db.prepare("INSERT INTO users(id,phone_e164,phone_verified_at,username,username_normalized,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)"),
  userId:db.prepare("SELECT * FROM users WHERE id=?"),
  session:db.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)"),
  findSession:db.prepare("SELECT s.*,u.id uid,u.username,u.display_name,u.bio,u.discoverable,u.created_at user_created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?"),
  updateUser:db.prepare("UPDATE users SET display_name=?,bio=?,discoverable=?,updated_at=? WHERE id=?"),
  search:db.prepare("SELECT id,username,display_name,bio,discoverable,created_at FROM users WHERE discoverable=1 AND username_normalized LIKE ? ORDER BY username_normalized LIMIT 20")
 };
 const iso=()=>new Date().toISOString(), phoneHash=x=>mac(secret,"phone:"+x), ipHash=x=>mac(secret,"ip:"+x);
 const ip=req=>String(req.ip||req.socket?.remoteAddress||"unknown").slice(0,100);
 const getToken=req=>{const a=String(req.headers.authorization||"");if(/^Bearer\s/i.test(a))return a.replace(/^Bearer\s/i,"").trim();const c=cookies(req.headers.cookie);return decodeURIComponent(c.noor_session||"")};
 const setCookie=(res,t,max=Math.floor(SESSION_TTL/1000))=>res.setHeader("Set-Cookie","noor_session="+encodeURIComponent(t)+"; Path=/; HttpOnly; SameSite=Lax; Max-Age="+max+(process.env.NODE_ENV==="production"?"; Secure":""));
 const auth=(req,res,next)=>{const t=getToken(req);if(!t||t.length>200)return res.status(401).json({error:"برای ادامه وارد حساب نورالقرآن شوید."});const u=p.findSession.get(hash(t),Date.now());if(!u)return res.status(401).json({error:"نشست معتبر نیست؛ دوباره وارد شوید."});req.noorUser={id:u.uid,username:u.username,display_name:u.display_name,bio:u.bio,discoverable:u.discoverable,created_at:u.user_created_at};req.noorTokenHash=hash(t);next()};
 async function deliver(phone,code){
  const url=process.env.SMS_GATEWAY_URL,token=process.env.SMS_GATEWAY_TOKEN;
  if(!url||!token)throw Error("SMS provider is not configured");
  const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({to:phone,message:"کد ورود نورالقرآن: "+code+" (اعتبار ۵ دقیقه)"}),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error("SMS gateway HTTP "+r.status);
 }
 function createSession(u,res){const token=crypto.randomBytes(32).toString("base64url"),id=crypto.randomUUID();p.session.run(id,u.id,hash(token),Date.now()+SESSION_TTL,iso());setCookie(res,token);return{token,user:pub(u)}}
 app.post("/api/auth/otp/request",async(req,res)=>{
  const phone=phoneNorm(req.body?.phone);if(!phone)return res.status(400).json({error:"شماره را با کد کشور وارد کنید؛ نمونه: +358401234567."});
  const now=Date.now(),ph=phoneHash(phone),ih=ipHash(ip(req)),last=p.latestAny.get(ph);
  db.prepare("DELETE FROM otp_challenges WHERE created_at<?").run(now-24*60*60*1000);
  db.prepare("DELETE FROM sessions WHERE expires_at<? OR revoked_at IS NOT NULL").run(now);
  if(last&&now-last.created_at<60000)return res.status(429).json({error:"برای ارسال دوباره کد ۶۰ ثانیه صبر کنید."});
  if(p.counts.get(ph,now-900000).n>=3||p.ipCounts.get(ih,now-900000).n>=8)return res.status(429).json({error:"تعداد درخواست کد بیش از حد مجاز است؛ بعداً تلاش کنید."});
  const code=String(crypto.randomInt(0,1000000)).padStart(6,"0");
  try{await deliver(phone,code)}catch(e){console.error("OTP delivery:",e.message);return res.status(503).json({error:"ارسال پیامک برای این کشور هنوز پیکربندی نشده است؛ کدی ارسال نشد."})}
  p.insertOtp.run(crypto.randomUUID(),phone,ph,ih,mac(secret,"otp:"+phone+":"+code),now+TTL,now);
  res.json({ok:true,expiresInSeconds:300,resendAfterSeconds:60,message:"اگر مسیر پیامک این کشور فعال باشد، کد ارسال شده است."});
 });
 app.post("/api/auth/otp/verify",(req,res)=>{
  const phone=phoneNorm(req.body?.phone),code=String(req.body?.code||"").trim();if(!phone||!/^\d{6}$/.test(code))return res.status(400).json({error:"شماره یا کد شش‌رقمی معتبر نیست."});
  const c=p.latest.get(phoneHash(phone)),now=Date.now();if(!c||c.expires_at<now||c.attempts>=5||c.consumed_at||c.verified_at)return res.status(400).json({error:"کد معتبر نیست یا منقضی شده است؛ کد تازه بگیرید."});
  if(!equal(c.code_hash,mac(secret,"otp:"+phone+":"+code))){p.updateOtp.run(c.attempts+1,null,null,null,c.id);return res.status(400).json({error:"کد واردشده صحیح نیست."})}
  const u=p.userPhone.get(phone);if(u){p.updateOtp.run(c.attempts+1,now,null,now,c.id);return res.json({ok:true,...createSession(u,res)})}
  const ticket=crypto.randomBytes(32).toString("base64url");p.updateOtp.run(c.attempts+1,now,hash(ticket),null,c.id);
  res.json({ok:true,needsProfile:true,registrationToken:ticket,message:"شماره تأیید شد؛ نام کاربری خود را انتخاب کنید."});
 });
 app.post("/api/auth/register",(req,res)=>{
  const ticket=String(req.body?.registrationToken||""),username=userNorm(req.body?.username),display=String(req.body?.displayName||"").trim().slice(0,50);
  if(ticket.length<32||!username||!display)return res.status(400).json({error:"نام کاربری باید ۳ تا ۲۴ نویسه انگلیسی، عدد، نقطه یا زیرخط باشد و نام نمایشی نیز لازم است."});
  const c=db.prepare("SELECT * FROM otp_challenges WHERE registration_hash=? AND verified_at IS NOT NULL AND consumed_at IS NULL ORDER BY verified_at DESC LIMIT 1").get(hash(ticket));
  if(!c||c.expires_at<Date.now()||p.userPhone.get(c.phone_e164))return res.status(400).json({error:"تأیید شماره منقضی شده است؛ دوباره کد بگیرید."});
  if(p.username.get(username))return res.status(409).json({error:"این نام کاربری قبلاً انتخاب شده است."});
  const id=crypto.randomUUID(),t=iso();p.insertUser.run(id,c.phone_e164,t,username,username,display,t,t);p.updateOtp.run(c.attempts,c.verified_at,null,Date.now(),c.id);
  res.status(201).json({ok:true,...createSession(p.userId.get(id),res)});
 });
 app.get("/api/account/me",auth,(req,res)=>res.json({user:pub(req.noorUser)}));
 app.patch("/api/account/me",auth,(req,res)=>{
  const display=String(req.body?.displayName??req.noorUser.display_name).trim().slice(0,50),bio=String(req.body?.bio??req.noorUser.bio).trim().slice(0,160),discover=req.body?.discoverable===undefined?!!req.noorUser.discoverable:!!req.body.discoverable;
  if(!display)return res.status(400).json({error:"نام نمایشی نمی‌تواند خالی باشد."});
  p.updateUser.run(display,bio,discover?1:0,iso(),req.noorUser.id);res.json({user:pub(p.userId.get(req.noorUser.id))});
 });
 app.get("/api/users/search",auth,(req,res)=>{
  const q=userNorm(req.query.q);if(!q||q.length<3)return res.status(400).json({error:"حداقل سه نویسه از نام کاربری را جست‌وجو کنید."});
  const users=p.search.all(q+"%").filter(u=>u.id!==req.noorUser.id).map(pub);res.json({users,count:users.length,note:"شماره تلفن کاربران خصوصی است و جست‌وجو نمی‌شود."});
 });
 app.post("/api/auth/logout",auth,(req,res)=>{db.prepare("UPDATE sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").run(iso(),req.noorTokenHash);setCookie(res,"",0);res.json({ok:true})});

 const blocked=(a,b)=>!!db.prepare("SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(a,b,b,a);
 const userByName=name=>db.prepare("SELECT * FROM users WHERE username_normalized=? AND discoverable=1").get(userNorm(name));
 const conversationFor=(a,b)=>db.prepare("SELECT c.id FROM conversations c JOIN conversation_members m1 ON m1.conversation_id=c.id AND m1.user_id=? JOIN conversation_members m2 ON m2.conversation_id=c.id AND m2.user_id=? LIMIT 1").get(a,b);
 const routeError=(res,error,label)=>{console.error(label,error.message);return res.status(500).json({error:"انجام درخواست ممکن نشد؛ دوباره تلاش کنید."})};
 let pushConfigPromise=null;
 async function getPushConfig(){
  if(!pushConfigPromise)pushConfigPromise=(async()=>{
   const webpush=require("web-push"),file=path.join(dataRoot,"noor-vapid-keys.json");
   let keys;
   try{keys=JSON.parse(await fs.readFile(file,"utf8"))}
   catch(error){
    if(error.code!=="ENOENT")throw error;
    keys=webpush.generateVAPIDKeys();
    try{await fs.writeFile(file,JSON.stringify(keys),{mode:0o600,flag:"wx"})}
    catch(writeError){if(writeError.code!=="EEXIST")throw writeError;keys=JSON.parse(await fs.readFile(file,"utf8"))}
   }
   if(!keys.publicKey||!keys.privateKey)throw Error("VAPID key file is invalid");
   webpush.setVapidDetails(process.env.NOOR_VAPID_SUBJECT||"https://noor-al-quran.sakooapps.ir",keys.publicKey,keys.privateKey);
   return{webpush,publicKey:keys.publicKey};
  })();
  return pushConfigPromise;
 }
 async function sendPush(userId,payload){
  const subscriptions=db.prepare("SELECT endpoint,p256dh,auth FROM push_subscriptions WHERE user_id=?").all(userId);
  if(!subscriptions.length)return;
  try{
   const config=await getPushConfig();
   await Promise.all(subscriptions.map(async sub=>{
    try{await config.webpush.sendNotification({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}},JSON.stringify(payload),{TTL:90,urgency:"high"})}
    catch(error){
     if(error.statusCode===404||error.statusCode===410)db.prepare("DELETE FROM push_subscriptions WHERE endpoint=?").run(sub.endpoint);
     else console.error("Web Push delivery failed:",error.statusCode||error.message);
    }
   }));
  }catch(error){console.error("Web Push is unavailable:",error.message)}
 }
 app.get("/api/push/public-key",async(req,res)=>{
  try{const config=await getPushConfig();res.setHeader("Cache-Control","public, max-age=3600");res.json({publicKey:config.publicKey})}
  catch(error){console.error("Web Push configuration:",error.message);res.status(503).json({error:"سرویس اعلان هنوز روی سرور آماده نیست."})}
 });
 app.get("/api/push/status",auth,(req,res)=>{
  const count=db.prepare("SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?").get(req.noorUser.id).n;
  res.setHeader("Cache-Control","no-store");res.json({enabled:count>0,devices:count});
 });
 app.post("/api/push/subscriptions",auth,(req,res)=>{
  const sub=req.body?.subscription,endpoint=String(sub?.endpoint||"");
  let parsed;
  try{parsed=new URL(endpoint)}catch{return res.status(400).json({error:"نشانی اشتراک اعلان معتبر نیست."})}
  const p256dh=String(sub?.keys?.p256dh||""),authKey=String(sub?.keys?.auth||"");
  if(parsed.protocol!=="https:"||endpoint.length>2048||!p256dh||p256dh.length>256||!/^[-_A-Za-z0-9]+$/.test(p256dh)||!authKey||authKey.length>128||!/^[-_A-Za-z0-9]+$/.test(authKey))
   return res.status(400).json({error:"اطلاعات اشتراک اعلان معتبر نیست."});
  const now=Date.now();
  db.prepare("INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=excluded.updated_at").run(crypto.randomUUID(),req.noorUser.id,endpoint,p256dh,authKey,now,now);
  res.status(201).json({ok:true});
 });
 app.delete("/api/push/subscriptions",auth,(req,res)=>{
  const endpoint=String(req.body?.endpoint||"");
  if(!endpoint||endpoint.length>2048)return res.status(400).json({error:"اشتراک اعلان مشخص نشده است."});
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint=? AND user_id=?").run(endpoint,req.noorUser.id);
  res.json({ok:true});
 });

 app.post("/api/stories",auth,(req,res)=>{
  try{
   const text=String(req.body?.text||"").trim(),image=typeof req.body?.imageData==="string"?req.body.imageData:null;
   if(text.length>500)return res.status(400).json({error:"متن استوری حداکثر ۵۰۰ نویسه است."});
   if(!text&&!image)return res.status(400).json({error:"متن یا تصویر استوری را وارد کنید."});
   if(image){
    const match=image.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if(!match||image.length>700000)return res.status(400).json({error:"تصویر معتبر نیست یا حجم آن زیاد است؛ تصویر را کوچک‌تر کنید."});
    const bytes=Buffer.from(match[2],"base64");
    const valid=match[1]==="png"?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      :match[1]==="jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255
      :bytes.subarray(0,4).toString()==="RIFF"&&bytes.subarray(8,12).toString()==="WEBP";
    if(!valid)return res.status(400).json({error:"محتوای فایل با نوع تصویر اعلام‌شده سازگار نیست."});
   }
   const now=Date.now();
   db.prepare("DELETE FROM stories WHERE expires_at<=?").run(now);
   const count=db.prepare("SELECT COUNT(*) n FROM stories WHERE user_id=? AND expires_at>?").get(req.noorUser.id,now).n;
   if(count>=10)return res.status(429).json({error:"حداکثر ۱۰ استوری فعال می‌توانید داشته باشید."});
   const id=crypto.randomUUID();db.prepare("INSERT INTO stories(id,user_id,text,image_data,created_at,expires_at) VALUES(?,?,?,?,?,?)").run(id,req.noorUser.id,text,image,now,now+24*60*60*1000);
   res.status(201).json({ok:true,story:{id,text,imageData:image,createdAt:now,expiresAt:now+24*60*60*1000}});
  }catch(e){return routeError(res,e,"Create story")}
 });
 app.get("/api/stories",auth,(req,res)=>{
  try{
   const now=Date.now();db.prepare("DELETE FROM stories WHERE expires_at<=?").run(now);
   const rows=db.prepare("SELECT s.id,s.user_id,s.text,s.image_data,s.created_at,s.expires_at,u.username,u.display_name,(SELECT COUNT(*) FROM story_views v WHERE v.story_id=s.id) view_count,EXISTS(SELECT 1 FROM story_views v WHERE v.story_id=s.id AND v.viewer_id=?) viewed FROM stories s JOIN users u ON u.id=s.user_id WHERE s.expires_at>? AND (s.user_id=? OR u.discoverable=1) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=s.user_id) OR (b.blocker_id=s.user_id AND b.blocked_id=?)) ORDER BY s.created_at DESC LIMIT 100").all(req.noorUser.id,now,req.noorUser.id,req.noorUser.id,req.noorUser.id);
   res.json({stories:rows.map(x=>({id:x.id,userId:x.user_id,username:x.username,displayName:x.display_name,text:x.text,imageData:x.image_data,createdAt:x.created_at,expiresAt:x.expires_at,viewCount:x.view_count,viewed:!!x.viewed,isMine:x.user_id===req.noorUser.id}))});
  }catch(e){return routeError(res,e,"List stories")}
 });
 app.post("/api/stories/:id/view",auth,(req,res)=>{
  const story=db.prepare("SELECT * FROM stories WHERE id=? AND expires_at>?").get(req.params.id,Date.now());
  if(!story)return res.status(404).json({error:"استوری پیدا نشد یا منقضی شده است."});
  if(story.user_id!==req.noorUser.id&&blocked(req.noorUser.id,story.user_id))return res.status(404).json({error:"استوری در دسترس نیست."});
  if(story.user_id!==req.noorUser.id)db.prepare("INSERT INTO story_views(story_id,viewer_id,viewed_at) VALUES(?,?,?) ON CONFLICT(story_id,viewer_id) DO UPDATE SET viewed_at=excluded.viewed_at").run(story.id,req.noorUser.id,Date.now());
  res.json({ok:true});
 });
 app.delete("/api/stories/:id",auth,(req,res)=>{
  const result=db.prepare("DELETE FROM stories WHERE id=? AND user_id=?").run(req.params.id,req.noorUser.id);
  if(!result.changes)return res.status(404).json({error:"استوری پیدا نشد."});
  res.json({ok:true});
 });

 app.post("/api/messages/requests",auth,(req,res)=>{
  try{
   const target=userByName(req.body?.username),body=String(req.body?.text||"").trim();
   if(!target)return res.status(404).json({error:"کاربر قابل دسترسی پیدا نشد."});
   if(target.id===req.noorUser.id)return res.status(400).json({error:"نمی‌توانید به خودتان پیام بدهید."});
   if(!body||body.length>1000)return res.status(400).json({error:"متن درخواست باید بین ۱ تا ۱۰۰۰ نویسه باشد."});
   if(blocked(req.noorUser.id,target.id))return res.status(403).json({error:"ارتباط با این کاربر امکان‌پذیر نیست."});
   if(conversationFor(req.noorUser.id,target.id))return res.status(409).json({error:"گفتگو با این کاربر از قبل وجود دارد."});
   const pending=db.prepare("SELECT id FROM message_requests WHERE sender_id=? AND receiver_id=? AND status='pending'").get(req.noorUser.id,target.id);
   if(pending)return res.status(409).json({error:"درخواست گفتگوی قبلی هنوز بررسی نشده است."});
   const sent=db.prepare("SELECT COUNT(*) n FROM message_requests WHERE sender_id=? AND created_at>?").get(req.noorUser.id,Date.now()-24*60*60*1000).n;
   if(sent>=10)return res.status(429).json({error:"سقف روزانه درخواست گفتگو تکمیل شده است."});
   const id=crypto.randomUUID(),now=Date.now();
   db.prepare("INSERT INTO message_requests(id,sender_id,receiver_id,initial_text,status,created_at,updated_at) VALUES(?,?,?,?,'pending',?,?)").run(id,req.noorUser.id,target.id,body,now,now);
   void sendPush(target.id,{title:"پیام‌رسان نورالقرآن",body:"درخواست گفتگوی جدید دارید.",url:"/messenger.html",tag:"noor-message-request"});
   res.status(201).json({ok:true,request:{id,username:target.username,displayName:target.display_name,text:body,createdAt:now}});
  }catch(e){return routeError(res,e,"Create message request")}
 });
 app.get("/api/messages/requests",auth,(req,res)=>{
  const box=req.query.box==="outgoing"?"outgoing":"incoming",field=box==="incoming"?"receiver_id":"sender_id",other=box==="incoming"?"sender_id":"receiver_id";
  const rows=db.prepare("SELECT r.id,r.initial_text,r.status,r.created_at,u.username,u.display_name FROM message_requests r JOIN users u ON u.id=r."+other+" WHERE r."+field+"=? AND r.status='pending' ORDER BY r.created_at DESC LIMIT 50").all(req.noorUser.id);
  res.json({requests:rows.map(x=>({id:x.id,text:x.initial_text,status:x.status,createdAt:x.created_at,username:x.username,displayName:x.display_name}))});
 });
 app.post("/api/messages/requests/:id/decision",auth,(req,res)=>{
  try{
   const decision=req.body?.decision;
   if(!["accept","reject"].includes(decision))return res.status(400).json({error:"تصمیم معتبر نیست."});
   const r=db.prepare("SELECT * FROM message_requests WHERE id=? AND receiver_id=? AND status='pending'").get(req.params.id,req.noorUser.id);
   if(!r)return res.status(404).json({error:"درخواست گفتگو پیدا نشد."});
   if(blocked(req.noorUser.id,r.sender_id))return res.status(403).json({error:"این ارتباط مسدود شده است."});
   if(decision==="reject"){db.prepare("UPDATE message_requests SET status='rejected',updated_at=? WHERE id=?").run(Date.now(),r.id);return res.json({ok:true})}
   const conversationId=crypto.randomUUID(),now=Date.now();
   db.prepare("INSERT INTO conversations(id,created_at) VALUES(?,?)").run(conversationId,now);
   db.prepare("INSERT INTO conversation_members(conversation_id,user_id,last_read_at) VALUES(?,?,?)").run(conversationId,r.sender_id,0);
   db.prepare("INSERT INTO conversation_members(conversation_id,user_id,last_read_at) VALUES(?,?,?)").run(conversationId,r.receiver_id,now);
   db.prepare("INSERT INTO messages(id,conversation_id,sender_id,body,created_at) VALUES(?,?,?,?,?)").run(crypto.randomUUID(),conversationId,r.sender_id,r.initial_text,r.created_at);
   db.prepare("UPDATE message_requests SET status='accepted',updated_at=? WHERE id=?").run(now,r.id);
   res.json({ok:true,conversationId});
  }catch(e){return routeError(res,e,"Decide message request")}
 });
 app.get("/api/calls/ice-config",auth,(req,res)=>{
  const iceServers=[{urls:"stun:stun.l.google.com:19302"}];
  const turnUrl=String(process.env.NOOR_TURN_URL||"").trim(),turnUser=String(process.env.NOOR_TURN_USERNAME||"").trim(),turnCredential=String(process.env.NOOR_TURN_CREDENTIAL||"");
  if(turnUrl&&turnUser&&turnCredential)iceServers.push({urls:turnUrl,username:turnUser,credential:turnCredential});
  res.setHeader("Cache-Control","no-store");res.json({iceServers,turnConfigured:iceServers.length>1});
 });
 app.post("/api/conversations/:id/calls",auth,(req,res)=>{
  try{
   const kind=req.body?.kind;
   if(!["audio","video"].includes(kind))return res.status(400).json({error:"نوع تماس باید صوتی یا تصویری باشد."});
   const conversation=db.prepare("SELECT id,is_group FROM conversations WHERE id=?").get(req.params.id);
   if(!conversation||conversation.is_group)return res.status(400).json({error:"تماس فعلاً فقط در گفتگوی خصوصی دونفره فعال است."});
   const members=db.prepare("SELECT user_id FROM conversation_members WHERE conversation_id=?").all(conversation.id);
   if(members.length!==2||!members.some(x=>x.user_id===req.noorUser.id))return res.status(404).json({error:"گفتگو پیدا نشد."});
   const peer=members.find(x=>x.user_id!==req.noorUser.id)?.user_id;
   if(!peer||blocked(req.noorUser.id,peer))return res.status(403).json({error:"تماس با این کاربر امکان‌پذیر نیست."});
   const now=Date.now();
   db.prepare("UPDATE calls SET status='missed',updated_at=? WHERE status='ringing' AND expires_at<=?").run(now,now);
   const busy=db.prepare("SELECT id FROM calls WHERE status IN ('ringing','active') AND expires_at>? AND (caller_id IN (?,?) OR callee_id IN (?,?)) LIMIT 1").get(now,req.noorUser.id,peer,req.noorUser.id,peer);
   if(busy)return res.status(409).json({error:"یکی از کاربران در تماس دیگری است یا تماس قبلی هنوز بسته نشده است."});
   const id=crypto.randomUUID();
   db.prepare("INSERT INTO calls(id,conversation_id,caller_id,callee_id,kind,status,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,'ringing',?,?,?)").run(id,conversation.id,req.noorUser.id,peer,kind,now,now,now+60000);
   void sendPush(peer,{title:"تماس ورودی نورالقرآن",body:kind==="video"?"تماس تصویری ورودی دارید.":"تماس صوتی ورودی دارید.",url:"/messenger.html",tag:"noor-call-"+id});
   res.status(201).json({ok:true,call:{id,kind,status:"ringing",expiresAt:now+60000}});
  }catch(e){return routeError(res,e,"Start call")}
 });
 app.get("/api/calls/incoming",auth,(req,res)=>{
  const now=Date.now();
  db.prepare("UPDATE calls SET status='missed',updated_at=? WHERE callee_id=? AND status='ringing' AND expires_at<=?").run(now,req.noorUser.id,now);
  const rows=db.prepare("SELECT c.id,c.kind,c.created_at,u.username,u.display_name FROM calls c JOIN users u ON u.id=c.caller_id WHERE c.callee_id=? AND c.status='ringing' AND c.expires_at>? ORDER BY c.created_at DESC LIMIT 10").all(req.noorUser.id,now);
  res.json({calls:rows.map(x=>({id:x.id,kind:x.kind,createdAt:x.created_at,username:x.username,displayName:x.display_name}))});
 });
 app.get("/api/calls/:id",auth,(req,res)=>{
  const call=db.prepare("SELECT * FROM calls WHERE id=? AND (caller_id=? OR callee_id=?)").get(req.params.id,req.noorUser.id,req.noorUser.id);
  if(!call)return res.status(404).json({error:"تماس پیدا نشد."});
  if(call.status==="ringing"&&call.expires_at<=Date.now()){db.prepare("UPDATE calls SET status='missed',updated_at=? WHERE id=? AND status='ringing'").run(Date.now(),call.id);call.status="missed"}
  res.json({call:{id:call.id,kind:call.kind,status:call.status,callerId:call.caller_id,calleeId:call.callee_id,expiresAt:call.expires_at}});
 });
 app.post("/api/calls/:id/answer",auth,(req,res)=>{
  const call=db.prepare("SELECT * FROM calls WHERE id=?").get(req.params.id);
  if(!call||call.callee_id!==req.noorUser.id)return res.status(404).json({error:"تماس پیدا نشد."});
  if(call.status!=="ringing"||call.expires_at<=Date.now())return res.status(409).json({error:"مهلت پاسخ به تماس تمام شده است."});
  const decision=req.body?.decision;
  if(!["accept","reject"].includes(decision))return res.status(400).json({error:"پاسخ تماس نامعتبر است."});
  const now=Date.now(),next=decision==="accept"?"active":"rejected";
  db.prepare("UPDATE calls SET status=?,updated_at=?,expires_at=? WHERE id=? AND status='ringing'").run(next,now,decision==="accept"?now+3*60*60*1000:now,call.id);
  res.json({ok:true,status:next});
 });
 app.post("/api/calls/:id/signals",auth,(req,res)=>{
  const call=db.prepare("SELECT * FROM calls WHERE id=? AND (caller_id=? OR callee_id=?)").get(req.params.id,req.noorUser.id,req.noorUser.id);
  if(!call)return res.status(404).json({error:"تماس پیدا نشد."});
  if(!["ringing","active"].includes(call.status)||call.expires_at<=Date.now())return res.status(409).json({error:"تماس فعال نیست."});
  const kind=req.body?.kind,payload=req.body?.payload;
  if(!["offer","answer","candidate"].includes(kind)||!payload||typeof payload!=="object"||Array.isArray(payload)||JSON.stringify(payload).length>20000)return res.status(400).json({error:"داده سیگنال تماس نامعتبر است."});
  if(kind==="offer"&&call.caller_id!==req.noorUser.id)return res.status(403).json({error:"فقط تماس‌گیرنده می‌تواند پیشنهاد اتصال بفرستد."});
  if(kind==="answer"&&(call.callee_id!==req.noorUser.id||call.status!=="active"))return res.status(403).json({error:"پاسخ اتصال مجاز نیست."});
  if(kind==="candidate"&&call.status!=="active"&&call.caller_id!==req.noorUser.id)return res.status(403).json({error:"نامزد اتصال هنوز مجاز نیست."});
  const result=db.prepare("INSERT INTO call_signals(call_id,sender_id,kind,payload,created_at) VALUES(?,?,?,?,?)").run(call.id,req.noorUser.id,kind,JSON.stringify(payload),Date.now());
  res.status(201).json({ok:true,signalId:Number(result.lastInsertRowid)});
 });
 app.get("/api/calls/:id/signals",auth,(req,res)=>{
  const call=db.prepare("SELECT id FROM calls WHERE id=? AND (caller_id=? OR callee_id=?)").get(req.params.id,req.noorUser.id,req.noorUser.id);
  if(!call)return res.status(404).json({error:"تماس پیدا نشد."});
  const after=Math.max(0,Math.min(Number(req.query.after)||0,Number.MAX_SAFE_INTEGER));
  const rows=db.prepare("SELECT id,kind,payload,created_at FROM call_signals WHERE call_id=? AND sender_id<>? AND id>? ORDER BY id LIMIT 100").all(call.id,req.noorUser.id,after);
  res.json({signals:rows.map(x=>({id:x.id,kind:x.kind,payload:JSON.parse(x.payload),createdAt:x.created_at}))});
 });
 app.post("/api/calls/:id/end",auth,(req,res)=>{
  const call=db.prepare("SELECT id,status FROM calls WHERE id=? AND (caller_id=? OR callee_id=?)").get(req.params.id,req.noorUser.id,req.noorUser.id);
  if(!call)return res.status(404).json({error:"تماس پیدا نشد."});
  if(["ringing","active"].includes(call.status))db.prepare("UPDATE calls SET status='ended',updated_at=?,expires_at=? WHERE id=?").run(Date.now(),Date.now(),call.id);
  res.json({ok:true,status:"ended"});
 });
 app.post("/api/groups",auth,(req,res)=>{
  try{
   const title=String(req.body?.title||"").trim().slice(0,60),names=Array.isArray(req.body?.usernames)?req.body.usernames:[];
   if(!title)return res.status(400).json({error:"نام گروه را وارد کنید."});
   if(names.length<2||names.length>999)return res.status(400).json({error:"گروه باید دست‌کم دو عضو دیگر و حداکثر ۹۹۹ عضو دعوت‌شده داشته باشد."});
   const users=[],seen=new Set([req.noorUser.id]);
   for(const raw of names){const name=userNorm(raw),target=name?userByName(name):null;if(!target)return res.status(404).json({error:"یکی از نام‌های کاربری پیدا نشد یا قابل دعوت نیست: "+String(raw).slice(0,24)});if(seen.has(target.id))continue;if(blocked(req.noorUser.id,target.id))return res.status(403).json({error:"به دلیل تنظیمات مسدودسازی، دعوت یکی از کاربران ممکن نیست."});seen.add(target.id);users.push(target)}
   if(users.length<2)return res.status(400).json({error:"برای ساخت گروه حداقل دو عضو دیگر لازم است."});
   const id=crypto.randomUUID(),now=Date.now();
   db.exec("BEGIN IMMEDIATE");
   try{db.prepare("INSERT INTO conversations(id,created_at,is_group,title,created_by) VALUES(?,?,1,?,?)").run(id,now,title,req.noorUser.id);const add=db.prepare("INSERT INTO conversation_members(conversation_id,user_id,last_read_at) VALUES(?,?,?)");add.run(id,req.noorUser.id,now);for(const member of users)add.run(id,member.id,0);db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}
   res.status(201).json({ok:true,conversation:{id,title,isGroup:true,memberCount:users.length+1}});
  }catch(e){return routeError(res,e,"Create group")}
 });
 app.post("/api/conversations/:id/members",auth,(req,res)=>{
  try{
   const group=db.prepare("SELECT id,created_by,is_group FROM conversations WHERE id=?").get(req.params.id);
   if(!group||!group.is_group)return res.status(404).json({error:"گروه پیدا نشد."});
   if(!db.prepare("SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?").get(group.id,req.noorUser.id))return res.status(404).json({error:"گروه پیدا نشد."});
   if(group.created_by!==req.noorUser.id)return res.status(403).json({error:"فقط سازنده گروه می‌تواند عضو اضافه کند."});
   const names=Array.isArray(req.body?.usernames)?req.body.usernames:[];
   if(!names.length||names.length>20)return res.status(400).json({error:"برای افزودن، بین ۱ تا ۲۰ نام کاربری وارد کنید."});
   const current=db.prepare("SELECT COUNT(*) n FROM conversation_members WHERE conversation_id=?").get(group.id).n;
   const added=[],seen=new Set(db.prepare("SELECT user_id FROM conversation_members WHERE conversation_id=?").all(group.id).map(x=>x.user_id));
   for(const raw of names){const name=userNorm(raw),target=name?userByName(name):null;if(!target)return res.status(404).json({error:"یکی از کاربران پیدا نشد یا قابل دعوت نیست: "+String(raw).slice(0,24)});if(seen.has(target.id))continue;if(blocked(req.noorUser.id,target.id))return res.status(403).json({error:"به دلیل تنظیمات مسدودسازی، افزودن یکی از کاربران ممکن نیست."});seen.add(target.id);added.push(target)}
   if(current+added.length>1000)return res.status(400).json({error:"هر گروه حداکثر ۱۰۰۰ عضو می‌تواند داشته باشد."});
   const insert=db.prepare("INSERT INTO conversation_members(conversation_id,user_id,last_read_at) VALUES(?,?,0)");
   db.exec("BEGIN IMMEDIATE");
   try{for(const x of added)insert.run(group.id,x.id);db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}
   res.json({ok:true,added:added.map(x=>({username:x.username,displayName:x.display_name})),memberCount:current+added.length});
  }catch(e){return routeError(res,e,"Add group members")}
 });
 app.get("/api/conversations/:id/members",auth,(req,res)=>{
  const group=db.prepare("SELECT is_group,created_by FROM conversations WHERE id=?").get(req.params.id);
  if(!group||!db.prepare("SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?").get(req.params.id,req.noorUser.id))return res.status(404).json({error:"گفتگو پیدا نشد."});
  const rows=db.prepare("SELECT u.username,u.display_name,cm.user_id FROM conversation_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conversation_id=? ORDER BY cm.rowid").all(req.params.id);
  res.json({members:rows.map(x=>({username:x.username,displayName:x.display_name,isCreator:x.user_id===group.created_by})),isGroup:!!group.is_group});
 });
 app.get("/api/conversations",auth,(req,res)=>{
  const rows=db.prepare("SELECT c.id,c.created_at,c.is_group,c.title,(SELECT u.username FROM conversation_members other JOIN users u ON u.id=other.user_id WHERE other.conversation_id=c.id AND other.user_id<>? ORDER BY other.rowid LIMIT 1) username,(SELECT u.display_name FROM conversation_members other JOIN users u ON u.id=other.user_id WHERE other.conversation_id=c.id AND other.user_id<>? ORDER BY other.rowid LIMIT 1) display_name,COALESCE((SELECT body FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1),'') last_message,COALESCE((SELECT created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1),c.created_at) last_at,(SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id=c.id) member_count,(SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.sender_id<>? AND m.created_at>mine.last_read_at) unread FROM conversation_members mine JOIN conversations c ON c.id=mine.conversation_id WHERE mine.user_id=? AND (c.is_group=1 OR NOT EXISTS(SELECT 1 FROM conversation_members theirs JOIN blocks b ON (b.blocker_id=theirs.user_id AND b.blocked_id=mine.user_id) OR (b.blocked_id=theirs.user_id AND b.blocker_id=mine.user_id) WHERE theirs.conversation_id=c.id AND theirs.user_id<>mine.user_id)) ORDER BY last_at DESC LIMIT 100").all(req.noorUser.id,req.noorUser.id,req.noorUser.id,req.noorUser.id);
  res.json({conversations:rows.map(x=>({id:x.id,username:x.is_group?null:x.username,displayName:x.is_group?x.title:x.display_name,title:x.title,isGroup:!!x.is_group,memberCount:x.member_count,lastMessage:x.last_message,lastAt:x.last_at,unread:x.unread}))});
 });
 app.get("/api/conversations/:id/messages",auth,(req,res)=>{
  const member=db.prepare("SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?").get(req.params.id,req.noorUser.id);
  if(!member)return res.status(404).json({error:"گفتگو پیدا نشد."});
  const isGroup=!!db.prepare("SELECT is_group FROM conversations WHERE id=?").get(req.params.id)?.is_group;
  if(!isGroup&&db.prepare("SELECT 1 FROM conversation_members m JOIN blocks b ON (b.blocker_id=m.user_id AND b.blocked_id=?) OR (b.blocked_id=m.user_id AND b.blocker_id=?) WHERE m.conversation_id=? AND m.user_id<>?").get(req.noorUser.id,req.noorUser.id,req.params.id,req.noorUser.id))return res.status(403).json({error:"این گفتگو به دلیل تنظیمات مسدودسازی در دسترس نیست."});
  const rows=db.prepare("SELECT m.id,m.body,m.created_at,m.sender_id,m.media_type,u.username,u.display_name FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=? ORDER BY m.created_at DESC LIMIT 50").all(req.params.id).reverse();
  db.prepare("UPDATE conversation_members SET last_read_at=? WHERE conversation_id=? AND user_id=?").run(Date.now(),req.params.id,req.noorUser.id);
  res.json({messages:rows.map(x=>({id:x.id,text:x.body,createdAt:x.created_at,isMine:x.sender_id===req.noorUser.id,username:x.username,displayName:x.display_name,mediaType:x.media_type,mediaUrl:x.media_type?"/api/messages/"+x.id+"/media":null}))});
 });
 app.post("/api/conversations/:id/messages",auth,(req,res)=>{
  const body=String(req.body?.text||"").trim();
  const media=typeof req.body?.mediaData==="string"?req.body.mediaData:null;
  if(body.length>2000||(!body&&!media))return res.status(400).json({error:"متن پیام حداکثر ۲۰۰۰ نویسه است؛ متن یا فایل پیوست لازم است."});
  let mediaType=null,mediaData=null;
  if(media){
   const match=media.match(/^data:(image\/(?:jpeg|png|webp)|audio\/(?:webm|ogg|mp4|mpeg|wav)|video\/(?:webm|mp4)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
   if(!match||media.length>42000000)return res.status(400).json({error:"نوع فایل پشتیبانی نمی‌شود یا حجم آن بیش از حد مجاز است."});
   const bytes=Buffer.from(match[2],"base64"),type=match[1];
   const valid=type==="image/png"?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    :type==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255
    :type==="image/webp"?bytes.subarray(0,4).toString()==="RIFF"&&bytes.subarray(8,12).toString()==="WEBP"
    :type==="audio/webm"||type==="video/webm"?bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))
    :type==="audio/ogg"?bytes.subarray(0,4).toString()==="OggS"
    :type==="audio/wav"?bytes.subarray(0,4).toString()==="RIFF"&&bytes.subarray(8,12).toString()==="WAVE"
    :type==="audio/mp4"||type==="video/mp4"?bytes.length>12&&bytes.subarray(4,8).toString()==="ftyp"
    :type==="audio/mpeg"?bytes[0]===255&&(bytes[1]&0xe0)===0xe0
    :type==="application/pdf"?bytes.subarray(0,5).toString()==="%PDF-"
    :false;
   if(!valid)return res.status(400).json({error:"محتوای فایل با نوع اعلام‌شده سازگار نیست."});
   if(type.startsWith("image/")&&bytes.length>1500000)return res.status(413).json({error:"حجم تصویر پس از فشرده‌سازی باید حداکثر ۱٫۵ مگابایت باشد."});
   if(type.startsWith("audio/")&&bytes.length>1700000)return res.status(413).json({error:"حجم پیام صوتی باید حداکثر ۱٫۷ مگابایت باشد."});
   if((type.startsWith("video/")||type==="application/pdf")&&bytes.length>30*1024*1024)return res.status(413).json({error:"حجم ویدئو یا PDF حداکثر ۳۰ مگابایت باشد."});
   mediaType=type;mediaData=match[2];
  }
  const members=db.prepare("SELECT user_id FROM conversation_members WHERE conversation_id=?").all(req.params.id);
  if(!members.some(x=>x.user_id===req.noorUser.id))return res.status(404).json({error:"گفتگو پیدا نشد."});
  const isGroup=!!db.prepare("SELECT is_group FROM conversations WHERE id=?").get(req.params.id)?.is_group;
  if(!isGroup&&(members.length!==2||blocked(req.noorUser.id,members.find(x=>x.user_id!==req.noorUser.id)?.user_id)))return res.status(403).json({error:"ارسال پیام به این کاربر امکان‌پذیر نیست."});
  const now=Date.now(),recent=db.prepare("SELECT COUNT(*) n FROM messages WHERE sender_id=? AND created_at>?").get(req.noorUser.id,now-60000).n;
  if(recent>=30)return res.status(429).json({error:"برای جلوگیری از مزاحمت، ارسال پیام موقتاً محدود شده است."});
  const id=crypto.randomUUID();db.prepare("INSERT INTO messages(id,conversation_id,sender_id,body,created_at,media_data,media_type) VALUES(?,?,?,?,?,?,?)").run(id,req.params.id,req.noorUser.id,body,now,mediaData,mediaType);
  for(const member of members)if(member.user_id!==req.noorUser.id)void sendPush(member.user_id,{title:"پیام جدید در نورالقرآن",body:"یک پیام جدید دریافت کردید.",url:"/messenger.html",tag:"noor-chat-"+req.params.id});
  db.prepare("UPDATE conversation_members SET last_read_at=? WHERE conversation_id=? AND user_id=?").run(now,req.params.id,req.noorUser.id);
  res.status(201).json({ok:true,message:{id,text:body,createdAt:now,isMine:true,mediaType,mediaUrl:mediaType?"/api/messages/"+id+"/media":null}});
 });
 app.get("/api/messages/:id/media",auth,(req,res)=>{
  const row=db.prepare("SELECT m.media_data,m.media_type,m.conversation_id FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE m.id=? AND cm.user_id=?").get(req.params.id,req.noorUser.id);
  if(!row||!row.media_data||!row.media_type)return res.status(404).json({error:"فایل پیام پیدا نشد."});
  const group=!!db.prepare("SELECT is_group FROM conversations WHERE id=?").get(row.conversation_id)?.is_group;
  if(!group){const peer=db.prepare("SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>?").get(row.conversation_id,req.noorUser.id);if(!peer||blocked(req.noorUser.id,peer.user_id))return res.status(403).json({error:"دسترسی به فایل این گفتگو مجاز نیست."});}
  const bytes=Buffer.from(row.media_data,"base64");
  res.set("Content-Type",row.media_type);
  if(row.media_type==="application/pdf")res.set("Content-Disposition",'attachment; filename="noor-message.pdf"');
  res.set("Content-Length",String(bytes.length));
  res.set("Cache-Control","private, no-store");
  res.set("X-Content-Type-Options","nosniff");
  res.send(bytes);
 });
 app.post("/api/users/:username/block",auth,(req,res)=>{
  const target=db.prepare("SELECT * FROM users WHERE username_normalized=?").get(userNorm(req.params.username));if(!target||target.id===req.noorUser.id)return res.status(404).json({error:"کاربر پیدا نشد."});
  db.prepare("INSERT OR IGNORE INTO blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?)").run(req.noorUser.id,target.id,Date.now());
  res.json({ok:true});
 });
 app.delete("/api/users/:username/block",auth,(req,res)=>{
  const target=db.prepare("SELECT id FROM users WHERE username_normalized=?").get(userNorm(req.params.username));
  if(!target)return res.status(404).json({error:"کاربر پیدا نشد."});
  db.prepare("DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?").run(req.noorUser.id,target.id);res.json({ok:true});
 });
 app.post("/api/users/:username/report",auth,(req,res)=>{
  const target=db.prepare("SELECT * FROM users WHERE username_normalized=?").get(userNorm(req.params.username)),reason=String(req.body?.reason||"").trim(),details=String(req.body?.details||"").trim().slice(0,500);
  if(!target||target.id===req.noorUser.id)return res.status(404).json({error:"کاربر پیدا نشد."});
  if(!["spam","harassment","inappropriate","other"].includes(reason))return res.status(400).json({error:"دلیل گزارش معتبر نیست."});
  const count=db.prepare("SELECT COUNT(*) n FROM user_reports WHERE reporter_id=? AND created_at>?").get(req.noorUser.id,Date.now()-24*60*60*1000).n;
  if(count>=10)return res.status(429).json({error:"سقف روزانه گزارش‌ها تکمیل شده است."});
  db.prepare("INSERT INTO user_reports(id,reporter_id,target_user_id,reason,details,created_at) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),req.noorUser.id,target.id,reason,details,Date.now());
  res.status(201).json({ok:true,message:"گزارش ثبت شد و برای بررسی نگهداری می‌شود."});
 });

 console.log("Noor account database ready: "+path.join(dataRoot,"noor-users.sqlite"));
 return{db,close:()=>db.close()};
}
module.exports={initializeUserPlatform,phoneNorm,userNorm};

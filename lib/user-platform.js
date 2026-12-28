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
 const ip=req=>String(req.headers["x-forwarded-for"]||req.socket?.remoteAddress||"unknown").split(",")[0].slice(0,100);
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
 console.log("Noor account database ready: "+path.join(dataRoot,"noor-users.sqlite"));
 return{db,close:()=>db.close()};
}
module.exports={initializeUserPlatform,phoneNorm,userNorm};

"use strict";
const path=require("node:path"),fs=require("node:fs/promises"),crypto=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
function cleanText(v,n){return typeof v==="string"?v.trim().replace(/\s+/g," ").slice(0,n):""}
function validateFoodOffer(x,now=Date.now()){
 const title=cleanText(x?.title,100),city=cleanText(x?.city,60),area=cleanText(x?.area,80),portions=Number(x?.portions),until=Date.parse(x?.pickupUntil||""),type=x?.offerType,price=x?.price===""||x?.price==null?null:Number(x.price);
 if(title.length<3||!city||!area)return{error:"عنوان، شهر و محدوده تقریبی را کامل کنید."};
 if(!Number.isInteger(portions)||portions<1||portions>200)return{error:"تعداد وعده باید بین ۱ تا ۲۰۰ باشد."};
 if(!Number.isFinite(until)||until<now+1800000||until>now+604800000)return{error:"مهلت دریافت باید بین ۳۰ دقیقه تا ۷ روز آینده باشد."};
 if(!["free","discount"].includes(type))return{error:"نوع عرضه معتبر نیست."};
 if(type==="discount"&&(!Number.isFinite(price)||price<=0||price>100000000))return{error:"برای غذای تخفیفی مبلغ معتبر وارد کنید."};
 return{value:{title,city,area,portions,pickupUntil:new Date(until).toISOString(),offerType:type,price:type==="discount"?price:null,allergens:cleanText(x?.allergens,300),storage:cleanText(x?.storage,300),providerName:cleanText(x?.providerName,80)}};
}
function validateNeighborhoodPost(x){
 const title=cleanText(x?.title,100),body=cleanText(x?.body,1200),city=cleanText(x?.city,60),area=cleanText(x?.area,80),type=x?.type;
 if(title.length<3||body.length<10||!city||!area)return{error:"عنوان، توضیح حداقل ۱۰ نویسه، شهر و محله را وارد کنید."};
 if(!["notice","service","event","issue"].includes(type))return{error:"دسته‌بندی پیام معتبر نیست."};
 return{value:{title,body,city,area,type}};
}
function registerCommunityRoutes(app,dataRoot,auth){
 let dbPromise;
 async function db(){
  if(!dbPromise)dbPromise=(async()=>{
   await fs.mkdir(dataRoot,{recursive:true});const q=new DatabaseSync(path.join(dataRoot,"community.sqlite"));
   q.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
   q.exec("CREATE TABLE IF NOT EXISTS food_offers(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,title TEXT NOT NULL,city TEXT NOT NULL,area TEXT NOT NULL,portions INTEGER NOT NULL,pickup_until TEXT NOT NULL,offer_type TEXT NOT NULL,price REAL,allergens TEXT NOT NULL,storage TEXT NOT NULL,provider_name TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS food_reservations(id TEXT PRIMARY KEY,offer_id TEXT NOT NULL,user_id TEXT NOT NULL,portions INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,UNIQUE(offer_id,user_id)); CREATE TABLE IF NOT EXISTS neighborhood_posts(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,city TEXT NOT NULL,area TEXT NOT NULL,type TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS food_public_idx ON food_offers(status,pickup_until,city,area); CREATE INDEX IF NOT EXISTS neighborhood_public_idx ON neighborhood_posts(status,city,area,created_at);");
   return q;
  })();return dbPromise;
 }
 const windows=new Map();
 function rate(req,res,key,max){
  const now=Date.now(),id=key+":"+String(req.ip||req.socket?.remoteAddress||"unknown"),stamps=(windows.get(id)||[]).filter(t=>now-t<3600000);
  if(stamps.length>=max){windows.set(id,stamps);res.status(429).json({error:"تعداد درخواست‌ها زیاد است؛ یک ساعت دیگر دوباره تلاش کنید."});return false;}
  stamps.push(now);windows.set(id,stamps);return true;
 }
 function user(req,res){const t=auth?.readToken?.(req);if(!t?.sub){res.status(401).json({error:"برای ثبت آگهی یا رزرو، ابتدا وارد حساب نور شوید."});return null;}return t.sub;}
 function moderator(req){const secret=process.env.NOOR_COMMUNITY_MODERATION_TOKEN,supplied=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");if(!secret||secret.length<32||supplied.length!==secret.length)return false;return crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(secret));}
 app.get("/api/community/food",async(req,res)=>{try{const city=cleanText(req.query.city,60),area=cleanText(req.query.area,80),q=await db();const rows=q.prepare("SELECT id,title,city,area,portions,pickup_until AS pickupUntil,offer_type AS offerType,price,allergens,storage,provider_name AS providerName,created_at AS createdAt FROM food_offers WHERE status='approved' AND pickup_until>? AND (?='' OR city=?) AND (?='' OR area=?) ORDER BY pickup_until ASC LIMIT 100").all(new Date().toISOString(),city,city,area,area);res.set("Cache-Control","public, max-age=30");res.json({offers:rows});}catch(e){console.error("Community food list:",e.message);res.status(503).json({error:"فهرست غذاها فعلاً در دسترس نیست."});}});
 app.post("/api/community/food",async(req,res)=>{const owner=user(req,res);if(!owner)return;if(!rate(req,res,"food-create",6))return;const c=validateFoodOffer(req.body);if(c.error)return res.status(400).json({error:c.error});try{const q=await db(),v=c.value,id=crypto.randomUUID();q.prepare("INSERT INTO food_offers(id,owner_id,title,city,area,portions,pickup_until,offer_type,price,allergens,storage,provider_name,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'pending',?)").run(id,owner,v.title,v.city,v.area,v.portions,v.pickupUntil,v.offerType,v.price,v.allergens,v.storage,v.providerName,new Date().toISOString());res.status(201).json({ok:true,id,status:"pending",message:"پیشنهاد شما برای بررسی ثبت شد و تا تأیید ناظر عمومی نمی‌شود."});}catch(e){console.error("Community food create:",e.message);res.status(503).json({error:"ثبت پیشنهاد انجام نشد."});}});
 app.post("/api/community/food/:id/reserve",async(req,res)=>{const uid=user(req,res);if(!uid)return;if(!rate(req,res,"food-reserve",12))return;const portions=Number(req.body?.portions||1);if(!Number.isInteger(portions)||portions<1||portions>20)return res.status(400).json({error:"تعداد وعده رزرو باید بین ۱ تا ۲۰ باشد."});try{const q=await db();q.exec("BEGIN IMMEDIATE");try{const offer=q.prepare("SELECT id,owner_id,portions,pickup_until FROM food_offers WHERE id=? AND status='approved'").get(req.params.id);if(!offer||Date.parse(offer.pickup_until)<=Date.now()){q.exec("ROLLBACK");return res.status(404).json({error:"این پیشنهاد دیگر در دسترس نیست."});}if(offer.owner_id===uid){q.exec("ROLLBACK");return res.status(400).json({error:"نمی‌توانید پیشنهاد خودتان را رزرو کنید."});}const used=q.prepare("SELECT COALESCE(SUM(portions),0) AS total FROM food_reservations WHERE offer_id=? AND status IN ('pending','accepted')").get(offer.id).total;if(used+portions>offer.portions){q.exec("ROLLBACK");return res.status(409).json({error:"تعداد وعده باقی‌مانده کافی نیست."});}const id=crypto.randomUUID();q.prepare("INSERT INTO food_reservations(id,offer_id,user_id,portions,status,created_at) VALUES(?,?,?,?,'pending',?)").run(id,offer.id,uid,portions,new Date().toISOString());q.exec("COMMIT");res.status(201).json({ok:true,id,status:"pending",message:"درخواست رزرو ثبت شد؛ تحویل پس از هماهنگی با عرضه‌کننده انجام می‌شود."});}catch(e){q.exec("ROLLBACK");if(String(e.message).includes("UNIQUE"))return res.status(409).json({error:"برای این پیشنهاد قبلاً رزرو ثبت کرده‌اید."});throw e;}}catch(e){console.error("Community food reserve:",e.message);res.status(503).json({error:"رزرو در حال حاضر انجام نشد."});}});
 app.get("/api/community/food/mine",async(req,res)=>{const uid=user(req,res);if(!uid)return;try{const q=await db(),offers=q.prepare("SELECT id,title,city,area,portions,pickup_until AS pickupUntil,status,created_at AS createdAt FROM food_offers WHERE owner_id=? ORDER BY created_at DESC LIMIT 50").all(uid);res.json({offers});}catch(e){res.status(503).json({error:"دریافت آگهی‌های شما ممکن نیست."});}});
 app.get("/api/community/food/reservations/incoming",async(req,res)=>{
  const uid=user(req,res);if(!uid)return;
  try{const q=await db();const rows=q.prepare("SELECT r.id,r.portions,r.status,r.created_at AS createdAt,o.title,o.city,o.area FROM food_reservations r JOIN food_offers o ON o.id=r.offer_id WHERE o.owner_id=? ORDER BY r.created_at DESC LIMIT 100").all(uid);res.json({reservations:rows});}
  catch(e){res.status(503).json({error:"دریافت درخواست‌های رزرو ممکن نیست."});}
 });
 app.post("/api/community/food/reservations/:id/decision",async(req,res)=>{
  const uid=user(req,res);if(!uid)return;
  const status=req.body?.status;if(!["accepted","rejected"].includes(status))return res.status(400).json({error:"وضعیت پاسخ معتبر نیست."});
  try{const q=await db();const row=q.prepare("SELECT r.id,r.offer_id,r.portions,o.owner_id,o.portions AS total_portions FROM food_reservations r JOIN food_offers o ON o.id=r.offer_id WHERE r.id=?").get(req.params.id);
   if(!row||row.owner_id!==uid)return res.status(404).json({error:"درخواست رزرو پیدا نشد."});
   if(status==="accepted"){const used=q.prepare("SELECT COALESCE(SUM(portions),0) AS total FROM food_reservations WHERE offer_id=? AND status='accepted' AND id<>?").get(row.offer_id,row.id).total;if(used+row.portions>row.total_portions)return res.status(409).json({error:"ظرفیت باقی‌مانده برای تأیید این رزرو کافی نیست."});}
   const changed=q.prepare("UPDATE food_reservations SET status=? WHERE id=? AND status='pending'").run(status,row.id);
   if(!changed.changes)return res.status(409).json({error:"این درخواست قبلاً تعیین تکلیف شده است."});
   res.json({ok:true,status,message:status==="accepted"?"رزرو تأیید شد؛ زمان تحویل را با دریافت‌کننده هماهنگ کنید.":"درخواست رزرو رد شد."});
  }catch(e){console.error("Community reservation decision:",e.message);res.status(503).json({error:"ثبت پاسخ رزرو انجام نشد."});}
 });
 app.get("/api/community/neighborhood",async(req,res)=>{try{const city=cleanText(req.query.city,60),area=cleanText(req.query.area,80),q=await db(),posts=q.prepare("SELECT id,title,body,city,area,type,created_at AS createdAt FROM neighborhood_posts WHERE status='approved' AND (?='' OR city=?) AND (?='' OR area=?) ORDER BY created_at DESC LIMIT 100").all(city,city,area,area);res.set("Cache-Control","public, max-age=30");res.json({posts});}catch(e){console.error("Neighborhood list:",e.message);res.status(503).json({error:"تابلوی محله فعلاً در دسترس نیست."});}});
 app.post("/api/community/neighborhood",async(req,res)=>{const uid=user(req,res);if(!uid)return;if(!rate(req,res,"neighborhood-create",8))return;const c=validateNeighborhoodPost(req.body);if(c.error)return res.status(400).json({error:c.error});try{const q=await db(),v=c.value,id=crypto.randomUUID();q.prepare("INSERT INTO neighborhood_posts(id,owner_id,title,body,city,area,type,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").run(id,uid,v.title,v.body,v.city,v.area,v.type,new Date().toISOString());res.status(201).json({ok:true,id,status:"pending",message:"پیام شما برای بررسی ثبت شد و پس از تأیید در تابلوی محله نمایش داده می‌شود."});}catch(e){console.error("Neighborhood post create:",e.message);res.status(503).json({error:"ثبت پیام انجام نشد."});}});
 app.post("/api/community/moderation/:kind/:id",async(req,res)=>{if(!moderator(req))return res.status(403).json({error:"دسترسی مدیریت مجاز نیست یا توکن مدیریت تنظیم نشده است."});const kind=req.params.kind,status=req.body?.status;if(!["food","neighborhood"].includes(kind)||!["approved","rejected"].includes(status))return res.status(400).json({error:"نوع یا وضعیت بررسی معتبر نیست."});try{const q=await db(),table=kind==="food"?"food_offers":"neighborhood_posts",r=q.prepare("UPDATE "+table+" SET status=? WHERE id=? AND status='pending'").run(status,req.params.id);if(!r.changes)return res.status(404).json({error:"درخواست در صف بررسی پیدا نشد."});res.json({ok:true,status});}catch(e){console.error("Community moderation:",e.message);res.status(503).json({error:"ثبت نتیجه بررسی انجام نشد."});}});
}
module.exports={registerCommunityRoutes,validateFoodOffer,validateNeighborhoodPost};

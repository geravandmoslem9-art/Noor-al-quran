"use strict";
const crypto=require("node:crypto");
const TYPES=new Set(["traffic","accident","road_closed","hazard","police","roadwork"]);
const LABELS={traffic:"ترافیک سنگین",accident:"تصادف",road_closed:"انسداد مسیر",hazard:"خطر در مسیر",police:"حضور پلیس",roadwork:"عملیات عمرانی"};
const clean=(v,n=240)=>typeof v==="string"?v.trim().replace(/[\u0000-\u001f\u007f]/g,"").slice(0,n):"";
function validate(input){
 const d=input&&typeof input==="object"?input:{},type=clean(d.type,30),lat=Number(d.lat),lon=Number(d.lon);
 if(!TYPES.has(type))throw Error("نوع گزارش معتبر نیست.");
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat < -90||lat > 90||lon < -180||lon > 180)throw Error("مختصات گزارش معتبر نیست؛ عرض جغرافیایی باید بین ۹۰- تا ۹۰ و طول جغرافیایی بین ۱۸۰- تا ۱۸۰ باشد.");
 const description=clean(d.description,240);
 if(description.length>240)throw Error("توضیحات بیش از حد طولانی است.");
 return {type,lat,lon,description};
}
function validateBounds(input){
 const d=input&&typeof input==="object"?input:{},south=Number(d.south),north=Number(d.north),west=Number(d.west),east=Number(d.east);
 if(![south,north,west,east].every(Number.isFinite)||south < -90||north > 90||west < -180||west > 180||east < -180||east > 180||south>=north)throw Error("محدوده نقشه معتبر نیست.");
 const longitudeSpan=west<=east?east-west:360-west+east;
 if(north-south>30||longitudeSpan<=0||longitudeSpan>45)throw Error("محدوده نقشه بیش از حد بزرگ است؛ نقشه را روی محدوده کوچک‌تری زوم کنید.");
 return {south,north,west,east,crossesAntimeridian:west>east};
}
function registerNavigationReportRoutes(app,auth){
 if(!auth||typeof auth.readToken!=="function"||typeof auth.getDb!=="function")throw Error("Messenger authentication is required.");
 async function context(req,res){
  const token=auth.readToken(req);
  if(!token){res.status(401).json({error:"برای ثبت یا تأیید گزارش باید وارد پیام‌رسان نورالقرآن شوید.",code:"AUTH_REQUIRED"});return null;}
  const db=await auth.getDb();
  const user=db.prepare("SELECT id FROM messenger_users WHERE id=?").get(token.sub);
  if(!user){res.status(401).json({error:"حساب کاربری معتبر نیست."});return null;}
  db.exec(`
   CREATE TABLE IF NOT EXISTS navigation_reports(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,report_type TEXT NOT NULL,latitude REAL NOT NULL,longitude REAL NOT NULL,description TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL,confirmed_count INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS navigation_reports_geo ON navigation_reports(status,created_at,latitude,longitude);
   CREATE TABLE IF NOT EXISTS navigation_report_confirmations(report_id TEXT NOT NULL,user_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(report_id,user_id));
  `);
  return {db,user};
 }
 app.post("/api/navigation/reports",async(req,res)=>{
  try{
   const c=await context(req,res);if(!c)return;
   const data=validate(req.body),now=new Date(),iso=now.toISOString();
   const recent=c.db.prepare("SELECT COUNT(*) AS count FROM navigation_reports WHERE user_id=? AND created_at>=?").get(c.user.id,new Date(now.getTime()-60*60*1000).toISOString()).count;
   if(recent>=5)return res.status(429).json({error:"برای جلوگیری از گزارش‌های تکراری، حداکثر ۵ گزارش در هر ساعت مجاز است."});
   const duplicate=c.db.prepare("SELECT id FROM navigation_reports WHERE user_id=? AND report_type=? AND created_at>=? AND ABS(latitude-?)<0.001 AND ABS(longitude-?)<0.001 AND status IN ('pending','verified') LIMIT 1").get(c.user.id,data.type,new Date(now.getTime()-30*60*1000).toISOString(),data.lat,data.lon);
   if(duplicate)return res.status(409).json({error:"گزارش مشابهی از حساب شما در این محدوده ثبت شده است."});
   const id=crypto.randomUUID(),expires=new Date(now.getTime()+90*60*1000).toISOString();
   c.db.prepare("INSERT INTO navigation_reports(id,user_id,report_type,latitude,longitude,description,status,created_at,expires_at,confirmed_count) VALUES(?,?,?,?,?,?,?,?,?,0)").run(id,c.user.id,data.type,data.lat,data.lon,data.description,"pending",iso,expires);
   res.status(201).set("Cache-Control","no-store").json({ok:true,report:{id,type:data.type,label:LABELS[data.type],status:"pending",createdAt:iso,expiresAt:expires,confirmationsNeeded:2},message:"گزارش ثبت شد؛ تا تأیید دو کاربر مستقل روی نقشه عمومی نمایش داده نمی‌شود."});
  }catch(e){if(/معتبر|موقعیت|طولانی/.test(e.message))return res.status(400).json({error:e.message});console.error("Navigation report create failed:",e.message);res.status(503).json({error:"ثبت گزارش موقتاً انجام نشد."});}
 });
 app.get("/api/navigation/reports",async(req,res)=>{
  try{
   const c=await context(req,res);if(!c)return;
   let bounds;
   try{bounds=validateBounds(req.query)}catch(error){return res.status(400).json({error:error.message});}
   const now=new Date().toISOString();
   const longitudeClause=bounds.crossesAntimeridian?"(longitude>=? OR longitude<=?)":"longitude BETWEEN ? AND ?";
   const rows=c.db.prepare("SELECT id,user_id,report_type,latitude,longitude,description,status,created_at,expires_at,confirmed_count FROM navigation_reports WHERE status IN ('pending','verified') AND expires_at>? AND latitude BETWEEN ? AND ? AND "+longitudeClause+" ORDER BY status ASC,created_at DESC LIMIT 100").all(now,bounds.south,bounds.north,bounds.west,bounds.east);
   res.set("Cache-Control","no-store").json({reports:rows.map(r=>({id:r.id,type:r.report_type,label:LABELS[r.report_type]||"گزارش مسیر",lat:r.latitude,lon:r.longitude,description:r.description,status:r.status,createdAt:r.created_at,expiresAt:r.expires_at,confirmations:r.confirmed_count,canConfirm:r.status==="pending"&&r.user_id!==c.user.id}))});
  }catch(e){console.error("Navigation report list failed:",e.message);res.status(503).json({error:"گزارش‌های مسیر فعلاً در دسترس نیستند."});}
 });
 app.post("/api/navigation/reports/:id/confirm",async(req,res)=>{
  try{
   const c=await context(req,res);if(!c)return;
   const report=c.db.prepare("SELECT id,user_id,status,expires_at,confirmed_count FROM navigation_reports WHERE id=?").get(clean(req.params.id,80));
   if(!report||report.status!=="pending"||report.expires_at<=new Date().toISOString())return res.status(404).json({error:"این گزارش دیگر قابل تأیید نیست."});
   if(report.user_id===c.user.id)return res.status(403).json({error:"ثبت‌کننده نمی‌تواند گزارش خودش را تأیید کند."});
   const result=c.db.prepare("INSERT OR IGNORE INTO navigation_report_confirmations(report_id,user_id,created_at) VALUES(?,?,?)").run(report.id,c.user.id,new Date().toISOString());
   if(!result.changes)return res.status(409).json({error:"شما قبلاً این گزارش را بررسی کرده‌اید."});
   const count=c.db.prepare("SELECT COUNT(*) AS count FROM navigation_report_confirmations WHERE report_id=?").get(report.id).count;
   const status=count>=2?"verified":"pending";
   c.db.prepare("UPDATE navigation_reports SET confirmed_count=?,status=? WHERE id=?").run(count,status,report.id);
   res.set("Cache-Control","no-store").json({ok:true,status,confirmations:count,message:status==="verified"?"گزارش با تأیید دو کاربر مستقل روی نقشه نمایش داده می‌شود.":"تأیید شما ثبت شد؛ برای انتشار به یک تأیید مستقل دیگر نیاز است."});
  }catch(e){console.error("Navigation report confirmation failed:",e.message);res.status(503).json({error:"تأیید گزارش انجام نشد."});}
 });
}
module.exports={registerNavigationReportRoutes,validate,validateBounds};

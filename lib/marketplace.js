"use strict";
const path=require("node:path");
const fs=require("node:fs/promises");
const {DatabaseSync}=require("node:sqlite");
const crypto=require("node:crypto");
const CATEGORIES=new Set(["goods","vehicles","digital","home","realestate","clothing","handmade","service","charity","vehicle","housing","jobs"]);
function clean(v,max){return String(v??"").replace(/\u0000/g,"").trim().slice(0,max)}
function parseImage(value,max=2*1024*1024){
 if(value==null||value==="")return null;
 const m=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(value));
 if(!m)throw Error("تصویر باید JPG، PNG یا WebP معتبر باشد.");
 const b=Buffer.from(m[2],"base64"),mime="image/"+m[1];
 if(!b.length||b.length>max||b.toString("base64")!==m[2])throw Error("حجم تصویر بیش از حد مجاز است یا فایل معتبر نیست.");
 const valid=mime==="image/jpeg"?b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255:mime==="image/png"?b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):b.length>=12&&b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WEBP";
 if(!valid)throw Error("محتوای تصویر با نوع اعلام‌شده مطابقت ندارد.");
 return {mime,buffer:b};
}
function registerMarketplaceRoutes(app,dataRoot,auth){
 let dbPromise;
 async function getDb(){
  if(!dbPromise)dbPromise=(async()=>{
   await fs.mkdir(dataRoot,{recursive:true});
   const db=new DatabaseSync(path.join(dataRoot,"marketplace.sqlite"));
   db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
   db.exec("CREATE TABLE IF NOT EXISTS marketplace_stores(user_id TEXT PRIMARY KEY,store_name TEXT NOT NULL,city TEXT NOT NULL DEFAULT '',bio TEXT NOT NULL DEFAULT '',avatar_mime TEXT,avatar_data BLOB,updated_at TEXT NOT NULL)");
   db.exec("CREATE TABLE IF NOT EXISTS marketplace_listings(id TEXT PRIMARY KEY,seller_id TEXT NOT NULL,title TEXT NOT NULL,category TEXT NOT NULL CHECK(category IN ('goods','vehicles','digital','home','realestate','clothing','handmade','service','charity','vehicle','housing','jobs')),city TEXT NOT NULL,description TEXT NOT NULL,price INTEGER,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','sold','removed')),created_at TEXT NOT NULL,updated_at TEXT NOT NULL)");
   const listingColumns=new Set(db.prepare("PRAGMA table_info(marketplace_listings)").all().map(row=>row.name));
   if(!listingColumns.has("seller_username"))db.exec("ALTER TABLE marketplace_listings ADD COLUMN seller_username TEXT");
   if(!listingColumns.has("seller_display_name"))db.exec("ALTER TABLE marketplace_listings ADD COLUMN seller_display_name TEXT");
   if(!listingColumns.has("photo_data"))db.exec("ALTER TABLE marketplace_listings ADD COLUMN photo_data TEXT");
   if(!listingColumns.has("subcategory"))db.exec("ALTER TABLE marketplace_listings ADD COLUMN subcategory TEXT NOT NULL DEFAULT ''");
   db.exec("CREATE INDEX IF NOT EXISTS marketplace_listing_search_idx ON marketplace_listings(status,category,city,created_at DESC)");
   db.exec("CREATE INDEX IF NOT EXISTS marketplace_listing_seller_idx ON marketplace_listings(seller_id,status,created_at DESC)");
   db.exec("CREATE TABLE IF NOT EXISTS marketplace_listing_images(id TEXT PRIMARY KEY,listing_id TEXT NOT NULL,mime_type TEXT NOT NULL,image_data BLOB NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0)");
   db.exec("CREATE INDEX IF NOT EXISTS marketplace_images_listing_idx ON marketplace_listing_images(listing_id,sort_order)");
   db.exec("CREATE TABLE IF NOT EXISTS marketplace_favorites(user_id TEXT NOT NULL,listing_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(user_id,listing_id))");
   db.exec("CREATE TABLE IF NOT EXISTS marketplace_reports(id TEXT PRIMARY KEY,listing_id TEXT NOT NULL,reporter_id TEXT NOT NULL,reason TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,UNIQUE(listing_id,reporter_id))");
   return db;
  })();
  return dbPromise;
 }
 async function currentUser(req){const token=auth?.readToken(req);if(!token)return null;const db=await auth.getDb();return db.prepare("SELECT id,phone_e164,username,display_name FROM messenger_users WHERE id=?").get(token.sub)||null}
 async function requireUser(req,res){try{const u=await currentUser(req);if(!u){res.status(401).json({error:"برای ادامه ابتدا وارد حساب پیام‌رسان نور شوید."});return null}return u}catch(e){console.error("Marketplace authentication failed:",e.message);res.status(503).json({error:"سرویس حساب کاربری موقتاً در دسترس نیست."});return null}}
 function shape(db,row){const store=db.prepare("SELECT store_name,city,bio FROM marketplace_stores WHERE user_id=?").get(row.seller_id);const images=db.prepare("SELECT id FROM marketplace_listing_images WHERE listing_id=? ORDER BY sort_order,id").all(row.id).map(x=>"/api/marketplace/listings/"+row.id+"/images/"+x.id);if(!images.length&&row.photo_data)images.push(row.photo_data);return {id:row.id,title:row.title,category:row.category,city:row.city,description:row.description,subcategory:row.subcategory||"",price:row.price,photoData:row.photo_data||null,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,seller:{userId:row.seller_id,username:row.seller_username||null,name:store?.store_name||row.seller_display_name||"فروشنده نور",city:store?.city||row.city,bio:store?.bio||""},images}}
 function find(db,id){return db.prepare("SELECT * FROM marketplace_listings WHERE id=? AND status IN ('active','paused','sold')").get(id)}
 app.get("/api/marketplace/listings",async(req,res)=>{
  try{
   const db=await getDb(),where=["l.status='active'"],args=[],q=clean(req.query.q,100),category=clean(req.query.category,20),city=clean(req.query.city,60);
   if(q){where.push("(l.title LIKE ? OR l.description LIKE ?)");args.push("%"+q+"%","%"+q+"%")}
   if(category){if(!CATEGORIES.has(category))return res.status(400).json({error:"دسته‌بندی معتبر نیست."});where.push("l.category=?");args.push(category)}
   if(city){where.push("l.city LIKE ?");args.push("%"+city+"%")}
   for(const [key,op] of [["minPrice",">="],["maxPrice","<="]])if(req.query[key]!==undefined&&req.query[key]!==""){const n=Number(req.query[key]);if(!Number.isSafeInteger(n)||n<0)return res.status(400).json({error:"محدوده قیمت معتبر نیست."});where.push("l.price"+op+"?");args.push(n)}
   const sort=String(req.query.sort||"newest"),order=sort==="price_asc"?"l.price IS NULL,l.price ASC,l.created_at DESC":sort==="price_desc"?"l.price IS NULL,l.price DESC,l.created_at DESC":"l.created_at DESC";
   if(!["newest","price_asc","price_desc"].includes(sort))return res.status(400).json({error:"ترتیب نمایش معتبر نیست."});
   const page=Math.max(1,Math.min(10000,Number.parseInt(req.query.page,10)||1)),limit=Math.max(1,Math.min(40,Number.parseInt(req.query.limit,10)||20)),base=" FROM marketplace_listings l WHERE "+where.join(" AND ");
   const total=db.prepare("SELECT COUNT(*) AS count"+base).get(...args).count,rows=db.prepare("SELECT l.*"+base+" ORDER BY "+order+" LIMIT ? OFFSET ?").all(...args,limit,(page-1)*limit);
   return res.json({listings:rows.map(x=>shape(db,x)),page,limit,total,hasMore:page*limit<total});
  }catch(e){console.error("Marketplace listing search failed:",e.message);return res.status(500).json({error:"دریافت آگهی‌ها انجام نشد."})}
 });
 app.get("/api/marketplace/listings/:id",async(req,res)=>{try{const db=await getDb(),row=find(db,String(req.params.id));if(!row||row.status!=="active")return res.status(404).json({error:"آگهی پیدا نشد یا دیگر فعال نیست."});return res.json({listing:shape(db,row)})}catch(e){console.error("Marketplace detail failed:",e.message);return res.status(500).json({error:"دریافت جزئیات آگهی انجام نشد."})}});
 app.get("/api/marketplace/listings/:id/images/:imageId",async(req,res)=>{try{const db=await getDb(),x=db.prepare("SELECT i.mime_type,i.image_data,l.status FROM marketplace_listing_images i JOIN marketplace_listings l ON l.id=i.listing_id WHERE i.id=? AND i.listing_id=?").get(String(req.params.imageId),String(req.params.id));if(!x||x.status!=="active")return res.status(404).end();res.set({"Content-Type":x.mime_type,"X-Content-Type-Options":"nosniff","Cache-Control":"public,max-age=300"});return res.send(x.image_data)}catch(e){console.error("Marketplace image read failed:",e.message);return res.status(500).end()}});
 app.post("/api/marketplace/listings",async(req,res)=>{
  const u=await requireUser(req,res);if(!u)return;
  const title=clean(req.body?.title,80),category=String(req.body?.category||""),city=clean(req.body?.city,60),description=clean(req.body?.description,2000),price=req.body?.price===null||req.body?.price===""||req.body?.price===undefined?null:Number(req.body.price);
  if(title.length<5)return res.status(400).json({error:"عنوان آگهی باید دست‌کم ۵ نویسه باشد."});
  if(!CATEGORIES.has(category))return res.status(400).json({error:"دسته‌بندی آگهی معتبر نیست."});
  if(city.length<2)return res.status(400).json({error:"شهر یا محدوده آگهی را وارد کنید."});
  if(description.length<15)return res.status(400).json({error:"توضیحات آگهی باید دست‌کم ۱۵ نویسه باشد."});
  if(price!==null&&(!Number.isSafeInteger(price)||price<0||price>1000000000000))return res.status(400).json({error:"قیمت آگهی معتبر نیست."});
  let images;try{const input=Array.isArray(req.body?.images)?req.body.images:[];if(input.length>5)throw Error("حداکثر پنج تصویر برای هر آگهی مجاز است.");images=input.map(x=>parseImage(x));if(images.reduce((n,x)=>n+(x?.buffer.length||0),0)>8*1024*1024)throw Error("حجم مجموع تصاویر نباید از ۸ مگابایت بیشتر باشد.")}catch(e){return res.status(400).json({error:e.message})}
  try{const db=await getDb(),seller=await auth.getDb(),profile=seller.prepare("SELECT username,display_name FROM messenger_users WHERE id=?").get(u.id);if(!profile)return res.status(401).json({error:"حساب پیام‌رسان معتبر نیست."});if(!profile.username)return res.status(400).json({error:"برای ثبت آگهی ابتدا در پیام‌رسان نام کاربری یکتا انتخاب کنید."});const id=crypto.randomUUID(),now=new Date().toISOString(),photoData=Array.isArray(req.body?.images)?(req.body.images[0]||null):null;db.exec("BEGIN IMMEDIATE");try{db.prepare("INSERT INTO marketplace_listings(id,seller_id,seller_username,seller_display_name,title,category,city,description,price,photo_data,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,'active',?,?)").run(id,u.id,profile.username,profile.display_name||null,title,category,city,description,price,photoData,now,now);const insert=db.prepare("INSERT INTO marketplace_listing_images(id,listing_id,mime_type,image_data,sort_order) VALUES(?,?,?,?,?)");images.forEach((x,i)=>{if(x)insert.run(crypto.randomUUID(),id,x.mime,x.buffer,i)});db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}return res.status(201).json({ok:true,listing:shape(db,db.prepare("SELECT * FROM marketplace_listings WHERE id=?").get(id))})}catch(e){console.error("Marketplace listing create failed:",e.message);return res.status(500).json({error:"ثبت آگهی انجام نشد."})}
 });
 app.get("/api/marketplace/me/listings",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;try{const db=await getDb(),rows=db.prepare("SELECT * FROM marketplace_listings WHERE seller_id=? AND status<>'removed' ORDER BY created_at DESC LIMIT 100").all(u.id);return res.json({listings:rows.map(x=>shape(db,x))})}catch(e){console.error("My listings failed:",e.message);return res.status(500).json({error:"دریافت آگهی‌های شما انجام نشد."})}});
 app.patch("/api/marketplace/listings/:id",async(req,res)=>{
  const u=await requireUser(req,res);if(!u)return;
  try{const db=await getDb(),row=db.prepare("SELECT * FROM marketplace_listings WHERE id=? AND seller_id=? AND status<>'removed'").get(String(req.params.id),u.id);if(!row)return res.status(404).json({error:"آگهی متعلق به شما پیدا نشد."});
   const title=clean(req.body?.title??row.title,80),category=String(req.body?.category??row.category),city=clean(req.body?.city??row.city,60),description=clean(req.body?.description??row.description,2000),price=req.body?.price===undefined?row.price:(req.body.price===null||req.body.price===""?null:Number(req.body.price)),status=String(req.body?.status??row.status);
   if(title.length<5||!CATEGORIES.has(category)||city.length<2||description.length<15||!(price===null||(Number.isSafeInteger(price)&&price>=0&&price<=1000000000000))||!["active","paused","sold"].includes(status))return res.status(400).json({error:"اطلاعات و وضعیت آگهی معتبر نیست."});
   db.prepare("UPDATE marketplace_listings SET title=?,category=?,city=?,description=?,price=?,status=?,updated_at=? WHERE id=? AND seller_id=?").run(title,category,city,description,price,status,new Date().toISOString(),row.id,u.id);
   return res.json({ok:true,listing:shape(db,db.prepare("SELECT * FROM marketplace_listings WHERE id=?").get(row.id))});
  }catch(e){console.error("Marketplace update failed:",e.message);return res.status(500).json({error:"ویرایش آگهی انجام نشد."})}
 });
 app.delete("/api/marketplace/listings/:id",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;try{const db=await getDb(),r=db.prepare("UPDATE marketplace_listings SET status='removed',updated_at=? WHERE id=? AND seller_id=? AND status<>'removed'").run(new Date().toISOString(),String(req.params.id),u.id);return r.changes?res.json({ok:true}):res.status(404).json({error:"آگهی متعلق به شما پیدا نشد."})}catch(e){console.error("Marketplace delete failed:",e.message);return res.status(500).json({error:"حذف آگهی انجام نشد."})}});
 app.get("/api/marketplace/favorites",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;try{const db=await getDb(),rows=db.prepare("SELECT l.* FROM marketplace_favorites f JOIN marketplace_listings l ON l.id=f.listing_id WHERE f.user_id=? AND l.status='active' ORDER BY f.created_at DESC LIMIT 200").all(u.id);return res.json({listings:rows.map(x=>shape(db,x))})}catch(e){console.error("Favorites read failed:",e.message);return res.status(500).json({error:"دریافت علاقه‌مندی‌ها انجام نشد."})}});
 app.post("/api/marketplace/favorites/:listingId",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;try{const db=await getDb(),row=find(db,String(req.params.listingId));if(!row||row.status!=="active")return res.status(404).json({error:"آگهی فعال پیدا نشد."});db.prepare("INSERT OR IGNORE INTO marketplace_favorites(user_id,listing_id,created_at) VALUES(?,?,?)").run(u.id,row.id,new Date().toISOString());return res.json({ok:true,favorite:true})}catch(e){console.error("Favorite add failed:",e.message);return res.status(500).json({error:"ذخیره علاقه‌مندی انجام نشد."})}});
 app.delete("/api/marketplace/favorites/:listingId",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;try{const db=await getDb();db.prepare("DELETE FROM marketplace_favorites WHERE user_id=? AND listing_id=?").run(u.id,String(req.params.listingId));return res.json({ok:true,favorite:false})}catch(e){console.error("Favorite remove failed:",e.message);return res.status(500).json({error:"حذف علاقه‌مندی انجام نشد."})}});
 app.patch("/api/marketplace/store/me",async(req,res)=>{
  const u=await requireUser(req,res);if(!u)return;
  const name=clean(req.body?.storeName,60),city=clean(req.body?.city,60),bio=clean(req.body?.bio,240);if(name.length<2)return res.status(400).json({error:"نام فروشگاه باید دست‌کم دو نویسه باشد."});
  let avatar=null;try{if(req.body?.avatar!==undefined)avatar=parseImage(req.body.avatar,1024*1024)}catch(e){return res.status(400).json({error:e.message})}
  try{const db=await getDb(),now=new Date().toISOString();if(avatar)db.prepare("INSERT INTO marketplace_stores(user_id,store_name,city,bio,avatar_mime,avatar_data,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET store_name=excluded.store_name,city=excluded.city,bio=excluded.bio,avatar_mime=excluded.avatar_mime,avatar_data=excluded.avatar_data,updated_at=excluded.updated_at").run(u.id,name,city,bio,avatar.mime,avatar.buffer,now);else db.prepare("INSERT INTO marketplace_stores(user_id,store_name,city,bio,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET store_name=excluded.store_name,city=excluded.city,bio=excluded.bio,updated_at=excluded.updated_at").run(u.id,name,city,bio,now);return res.json({ok:true,store:{storeName:name,city,bio,avatarUrl:"/api/marketplace/store/"+u.id+"/avatar"}})}catch(e){console.error("Store update failed:",e.message);return res.status(500).json({error:"ذخیره فروشگاه انجام نشد."})}
 });
 app.get("/api/marketplace/store/me",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;try{const db=await getDb(),s=db.prepare("SELECT store_name,city,bio FROM marketplace_stores WHERE user_id=?").get(u.id);return res.json({store:s?{storeName:s.store_name,city:s.city,bio:s.bio,avatarUrl:"/api/marketplace/store/"+u.id+"/avatar"}:null})}catch(e){console.error("Store read failed:",e.message);return res.status(500).json({error:"دریافت فروشگاه انجام نشد."})}});
 app.get("/api/marketplace/store/:userId/avatar",async(req,res)=>{try{const db=await getDb(),x=db.prepare("SELECT avatar_mime,avatar_data FROM marketplace_stores WHERE user_id=?").get(String(req.params.userId));if(!x?.avatar_data)return res.status(404).end();res.set({"Content-Type":x.avatar_mime,"X-Content-Type-Options":"nosniff","Cache-Control":"public,max-age=300"});return res.send(x.avatar_data)}catch(e){console.error("Store avatar failed:",e.message);return res.status(500).end()}});
 app.get("/api/marketplace/store/:userId",async(req,res)=>{try{const db=await getDb(),id=String(req.params.userId),s=db.prepare("SELECT user_id,store_name,city,bio,updated_at FROM marketplace_stores WHERE user_id=?").get(id);if(!s)return res.status(404).json({error:"فروشگاه پیدا نشد."});const rows=db.prepare("SELECT * FROM marketplace_listings WHERE seller_id=? AND status='active' ORDER BY created_at DESC LIMIT 100").all(id);return res.json({store:{userId:id,storeName:s.store_name,city:s.city,bio:s.bio,avatarUrl:"/api/marketplace/store/"+id+"/avatar",updatedAt:s.updated_at},listings:rows.map(x=>shape(db,x))})}catch(e){console.error("Public store failed:",e.message);return res.status(500).json({error:"دریافت فروشگاه انجام نشد."})}});
 app.post("/api/marketplace/listings/:id/report",async(req,res)=>{const u=await requireUser(req,res);if(!u)return;const reason=clean(req.body?.reason,40),details=clean(req.body?.details,500);if(!["spam","fraud","prohibited","inaccurate","other"].includes(reason))return res.status(400).json({error:"دلیل گزارش معتبر نیست."});try{const db=await getDb(),row=find(db,String(req.params.id));if(!row||row.status!=="active")return res.status(404).json({error:"آگهی پیدا نشد."});if(row.seller_id===u.id)return res.status(400).json({error:"نمی‌توانید آگهی خودتان را گزارش کنید."});db.prepare("INSERT INTO marketplace_reports(id,listing_id,reporter_id,reason,details,created_at) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),row.id,u.id,reason,details,new Date().toISOString());return res.status(201).json({ok:true,message:"گزارش شما برای بررسی ثبت شد."})}catch(e){if(String(e.message).includes("UNIQUE"))return res.status(409).json({error:"این آگهی را قبلاً گزارش کرده‌اید."});console.error("Marketplace report failed:",e.message);return res.status(500).json({error:"ثبت گزارش انجام نشد."})}});
}
module.exports={registerMarketplaceRoutes,parseImage};

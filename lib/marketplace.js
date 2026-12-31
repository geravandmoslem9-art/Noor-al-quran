"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function registerMarketplaceRoutes(app, dataRoot, messengerAuth) {
  const dbPath = path.join(dataRoot, "marketplace.sqlite");
  let dbPromise;
  const categories = new Set(["goods", "home", "service", "charity", "vehicle", "housing", "jobs"]);
  const imageTypes = new Map([
    ["image/jpeg", ".jpg"], ["image/png", ".png"], ["image/webp", ".webp"]
  ]);

  async function getDb() {
    if (!dbPromise) dbPromise = (async () => {
      await fs.mkdir(dataRoot, { recursive: true });
      const db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
      db.exec(`
        CREATE TABLE IF NOT EXISTS marketplace_listings (
          id TEXT PRIMARY KEY,
          seller_id TEXT NOT NULL,
          seller_username TEXT,
          seller_display_name TEXT,
          title TEXT NOT NULL,
          category TEXT NOT NULL,
          price INTEGER,
          city TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          photo_data TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_marketplace_active ON marketplace_listings(status,created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_marketplace_seller ON marketplace_listings(seller_id,created_at DESC);
      `);
      const columns=new Set(db.prepare("PRAGMA table_info(marketplace_listings)").all().map(row=>row.name));
      if(!columns.has("seller_username"))db.exec("ALTER TABLE marketplace_listings ADD COLUMN seller_username TEXT");
      if(!columns.has("seller_display_name"))db.exec("ALTER TABLE marketplace_listings ADD COLUMN seller_display_name TEXT");
      return db;
    })();
    return dbPromise;
  }

  function currentUser(req) {
    const token = messengerAuth.readToken(req);
    return token ? { id: token.sub } : null;
  }
  function cleanText(value, max) {
    return String(value || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/\s+/g, " ").slice(0, max);
  }
  function present(row) {
    return {
      id: row.id, title: row.title, category: row.category, price: row.price,
      city: row.city, description: row.description, photoData: row.photo_data || null,
      status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
      seller: { id: row.seller_id, username: row.seller_username || null, displayName: row.seller_display_name || "فروشنده نور" }
    };
  }
  const selectListing = "SELECT l.* FROM marketplace_listings l";

  app.get("/api/marketplace/listings", async (req,res) => {
    try {
      const db=await getDb();
      const q=cleanText(req.query.q,100), city=cleanText(req.query.city,50);
      const category=String(req.query.category||"").trim();
      const min=req.query.minPrice==null||req.query.minPrice===""?null:Number(req.query.minPrice);
      const max=req.query.maxPrice==null||req.query.maxPrice===""?null:Number(req.query.maxPrice);
      if(category&&!categories.has(category))return res.status(400).json({error:"دسته‌بندی معتبر نیست."});
      if((min!==null&&(!Number.isFinite(min)||min<0))||(max!==null&&(!Number.isFinite(max)||max<0)))return res.status(400).json({error:"محدوده قیمت معتبر نیست."});
      const clauses=["l.status='active'"],args=[];
      if(q){clauses.push("(l.title LIKE ? OR l.description LIKE ? OR l.city LIKE ?)");args.push("%"+q+"%","%"+q+"%","%"+q+"%");}
      if(city){clauses.push("l.city LIKE ?");args.push("%"+city+"%");}
      if(category){clauses.push("l.category=?");args.push(category);}
      if(min!==null){clauses.push("COALESCE(l.price,0)>=?");args.push(min);}
      if(max!==null){clauses.push("COALESCE(l.price,0)<=?");args.push(max);}
      const sort=String(req.query.sort||"newest");
      const order=sort==="low"?"l.price ASC":sort==="high"?"l.price DESC":"l.created_at DESC";
      const rows=db.prepare(selectListing+" WHERE "+clauses.join(" AND ")+" ORDER BY "+order+" LIMIT 100").all(...args);
      res.set("Cache-Control","no-store");
      return res.json({listings:rows.map(present),count:rows.length});
    } catch(error){console.error("Marketplace listing query failed:",error.message);return res.status(503).json({error:"دریافت آگهی‌ها فعلاً ممکن نیست."});}
  });

  app.get("/api/marketplace/mine", async (req,res) => {
    const user=currentUser(req);if(!user)return res.status(401).json({error:"برای دیدن آگهی‌های خود وارد پیام‌رسان نور شوید."});
    try{const db=await getDb();const rows=db.prepare(selectListing+" WHERE seller_id=? ORDER BY created_at DESC LIMIT 100").all(user.id);return res.json({listings:rows.map(present)});}
    catch(error){console.error("Marketplace own listings failed:",error.message);return res.status(503).json({error:"دریافت آگهی‌های شما انجام نشد."});}
  });

  app.post("/api/marketplace/listings", async (req,res) => {
    const user=currentUser(req);if(!user)return res.status(401).json({error:"برای ثبت آگهی ابتدا وارد پیام‌رسان نور شوید."});
    const title=cleanText(req.body?.title,80),category=String(req.body?.category||"").trim();
    const city=cleanText(req.body?.city,50),description=String(req.body?.description||"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"").trim().slice(0,1500);
    const priceRaw=req.body?.price,price=priceRaw==null||priceRaw===""?null:Number(priceRaw);
    if(title.length<4)return res.status(400).json({error:"عنوان آگهی باید حداقل ۴ نویسه باشد."});
    if(!categories.has(category))return res.status(400).json({error:"دسته‌بندی آگهی معتبر نیست."});
    if(!Number.isSafeInteger(price===null?0:price)||(price!==null&&price<0))return res.status(400).json({error:"قیمت باید عدد صحیح و غیرمنفی باشد."});
    if(!city)return res.status(400).json({error:"شهر آگهی را وارد کنید."});
    let photoData=null;
    if(req.body?.photoData){
      const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.photoData));
      if(!match||!imageTypes.has(match[1]))return res.status(400).json({error:"تصویر فقط باید JPG، PNG یا WebP باشد."});
      const bytes=Buffer.from(match[2],"base64");
      if(!bytes.length||bytes.length>4*1024*1024)return res.status(400).json({error:"حجم تصویر باید حداکثر ۴ مگابایت باشد."});
      const signatures={"image/jpeg":bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])),"image/png":bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),"image/webp":bytes.length>=12&&bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP"};
      if(!signatures[match[1]])return res.status(400).json({error:"محتوای فایل با نوع تصویر اعلام‌شده سازگار نیست."});
      photoData=req.body.photoData;
    }
    try{const db=await getDb(),authDb=await messengerAuth.getDb(),seller=authDb.prepare("SELECT username,display_name FROM messenger_users WHERE id=?").get(user.id);
      if(!seller)return res.status(401).json({error:"حساب پیام‌رسان معتبر نیست."});
      const id=crypto.randomUUID(),now=new Date().toISOString();
      db.prepare("INSERT INTO marketplace_listings(id,seller_id,seller_username,seller_display_name,title,category,price,city,description,photo_data,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id,user.id,seller.username||null,seller.display_name||null,title,category,price,city,description,photoData,"active",now,now);
      const row=db.prepare(selectListing+" WHERE id=?").get(id);
      return res.status(201).json({ok:true,listing:present(row)});
    }catch(error){console.error("Marketplace create listing failed:",error.message);return res.status(503).json({error:"ثبت آگهی انجام نشد."});}
  });

  app.patch("/api/marketplace/listings/:id", async (req,res) => {
    const user=currentUser(req);if(!user)return res.status(401).json({error:"برای ویرایش آگهی وارد شوید."});
    const title=cleanText(req.body?.title,80),category=String(req.body?.category||"").trim(),city=cleanText(req.body?.city,50);
    const description=String(req.body?.description||"").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"").trim().slice(0,1500);
    const priceRaw=req.body?.price,price=priceRaw==null||priceRaw===""?null:Number(priceRaw);
    if(title.length<4||!categories.has(category)||!city||!Number.isSafeInteger(price===null?0:price)||(price!==null&&price<0))return res.status(400).json({error:"اطلاعات آگهی معتبر نیست."});
    try{const db=await getDb();const result=db.prepare("UPDATE marketplace_listings SET title=?,category=?,price=?,city=?,description=?,updated_at=? WHERE id=? AND seller_id=? AND status='active'").run(title,category,price,city,description,new Date().toISOString(),req.params.id,user.id);
      if(!result.changes)return res.status(404).json({error:"آگهی فعال متعلق به شما پیدا نشد."});
      return res.json({ok:true});
    }catch(error){console.error("Marketplace update listing failed:",error.message);return res.status(503).json({error:"ویرایش آگهی انجام نشد."});}
  });

  app.delete("/api/marketplace/listings/:id", async (req,res) => {
    const user=currentUser(req);if(!user)return res.status(401).json({error:"برای حذف آگهی وارد شوید."});
    try{const db=await getDb();const result=db.prepare("UPDATE marketplace_listings SET status='removed',updated_at=? WHERE id=? AND seller_id=? AND status='active'").run(new Date().toISOString(),req.params.id,user.id);
      if(!result.changes)return res.status(404).json({error:"آگهی فعال متعلق به شما پیدا نشد."});
      return res.json({ok:true});
    }catch(error){console.error("Marketplace remove listing failed:",error.message);return res.status(503).json({error:"حذف آگهی انجام نشد."});}
  });
}

module.exports = { registerMarketplaceRoutes };

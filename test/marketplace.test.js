"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {registerMarketplaceRoutes,parseImage}=require("../lib/marketplace");
const contexts=new Set();
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"noor-marketplace-"));
 const db=new DatabaseSync(path.join(dir,"messenger.sqlite"));
 db.exec("CREATE TABLE messenger_users(id TEXT PRIMARY KEY,phone_e164 TEXT NOT NULL UNIQUE,username TEXT,display_name TEXT); INSERT INTO messenger_users VALUES('u1','+989121111111','seller_one','فروشنده اول'),('u2','+989122222222','buyer_two','خریدار دوم');");
 const routes={},app={get:(p,h)=>routes["GET "+p]=h,post:(p,h)=>routes["POST "+p]=h,patch:(p,h)=>routes["PATCH "+p]=h,delete:(p,h)=>routes["DELETE "+p]=h};
 const auth={getDb:async()=>db,readToken:req=>{const t=String(req.headers?.authorization||"").replace("Bearer ","");return ["u1","u2"].includes(t)?{sub:t}:null}};
 registerMarketplaceRoutes(app,dir,auth);
 const response=()=>({code:200,body:null,headers:{},status(n){this.code=n;return this},json(v){this.body=v;return this},set(v){Object.assign(this.headers,v);return this},send(v){this.body=v;return this},end(){return this}});
 const ctx={db,dir,routes,response};contexts.add(ctx);return ctx;
}
test.afterEach(()=>{for(const x of contexts){try{x.db.close()}catch{}try{fs.rmSync(x.dir,{recursive:true,force:true})}catch{}contexts.delete(x)}});
function req(token,body={},query={},params={}){return {headers:token?{authorization:"Bearer "+token}:{},body,query,params}}
async function call(x,method,path,token,body={},query={},params={}){const res=x.response();await x.routes[method+" "+path](req(token,body,query,params),res);return res}
const listing={title:"دوچرخه کوهستان سالم",category:"goods",city:"تهران",description:"دوچرخه سالم و کم‌کارکرد، آماده بازدید حضوری.",price:8500000};
test("listing creation requires an authenticated messenger account",async()=>{const x=setup(),r=await call(x,"POST","/api/marketplace/listings",null,listing);assert.equal(r.code,401)});
test("authenticated seller can publish a persistent listing and it appears in search",async()=>{const x=setup(),created=await call(x,"POST","/api/marketplace/listings","u1",listing);assert.equal(created.code,201);assert.equal(created.body.listing.title,listing.title);const found=await call(x,"GET","/api/marketplace/listings",null,{}, {q:"دوچرخه",city:"تهران"});assert.equal(found.code,200);assert.equal(found.body.total,1);assert.equal(found.body.listings[0].seller.userId,"u1")});
test("marketplace supports the full approved category set",async()=>{const x=setup();for(const category of ["goods","vehicles","digital","home","realestate","clothing","handmade","service","charity","vehicle","housing","jobs"]){const r=await call(x,"POST","/api/marketplace/listings","u1",{...listing,category,title:"آگهی دسته "+category});assert.equal(r.code,201,category)}});
test("listing validation rejects invalid category, short description and unsafe price",async()=>{const x=setup();assert.equal((await call(x,"POST","/api/marketplace/listings","u1",{...listing,category:"unknown"})).code,400);assert.equal((await call(x,"POST","/api/marketplace/listings","u1",{...listing,description:"کوتاه"})).code,400);assert.equal((await call(x,"POST","/api/marketplace/listings","u1",{...listing,price:-5})).code,400)});
test("only the owner can edit or remove a listing",async()=>{const x=setup(),c=await call(x,"POST","/api/marketplace/listings","u1",listing),id=c.body.listing.id;assert.equal((await call(x,"PATCH","/api/marketplace/listings/:id","u2",{title:"دوچرخه جدید سالم"},{},{id})).code,404);assert.equal((await call(x,"PATCH","/api/marketplace/listings/:id","u1",{status:"sold"},{},{id})).code,200);assert.equal((await call(x,"DELETE","/api/marketplace/listings/:id","u1",{},{},{id})).code,200);assert.equal((await call(x,"GET","/api/marketplace/listings/:id",null,{},{},{id})).code,404)});
test("favorites are private to each account and idempotent",async()=>{const x=setup(),c=await call(x,"POST","/api/marketplace/listings","u1",listing),id=c.body.listing.id;assert.equal((await call(x,"POST","/api/marketplace/favorites/:id","u2",{},{},{id})).body.favorite,true);await call(x,"POST","/api/marketplace/favorites/:listingId","u2",{},{},{listingId:id});assert.equal((await call(x,"GET","/api/marketplace/favorites","u2")).body.listings.length,1);assert.equal((await call(x,"GET","/api/marketplace/favorites","u1")).body.listings.length,0)});
test("seller store profile is persisted without exposing phone number",async()=>{const x=setup();const saved=await call(x,"PATCH","/api/marketplace/store/me","u1",{storeName:"فروشگاه نور",city:"قم",bio:"کالاهای فرهنگی"});assert.equal(saved.code,200);const pub=await call(x,"GET","/api/marketplace/store/:userId",null,{},{},{userId:"u1"});assert.equal(pub.body.store.storeName,"فروشگاه نور");assert.equal(JSON.stringify(pub.body).includes("+989121111111"),false)});
test("listing reports reject self-reporting and duplicate reports",async()=>{const x=setup(),c=await call(x,"POST","/api/marketplace/listings","u1",listing),id=c.body.listing.id;assert.equal((await call(x,"POST","/api/marketplace/listings/:id/report","u1",{reason:"spam"},{},{id})).code,400);assert.equal((await call(x,"POST","/api/marketplace/listings/:id/report","u2",{reason:"fraud"},{},{id})).code,201);assert.equal((await call(x,"POST","/api/marketplace/listings/:id/report","u2",{reason:"fraud"},{},{id})).code,409)});
test("image parser validates MIME signatures and size",()=>{const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jg9sAAAAASUVORK5CYII=";assert.equal(parseImage(png).mime,"image/png");assert.throws(()=>parseImage("data:image/png;base64,not-valid"));assert.throws(()=>parseImage("data:image/svg+xml;base64,PHN2Zz4="));assert.throws(()=>parseImage(png,2))});

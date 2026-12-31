"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {registerRaghamRoutes,clean,money}=require("../lib/ragham-accounting");
test("input helpers reject unsafe amounts and strip control characters",()=>{
 assert.equal(clean("  کالا\u0000ی جدید  ",20),"کالای جدید");
 assert.equal(money("1250"),1250);
 assert.equal(money(-1),null);
 assert.equal(money("1.2"),null);
 assert.equal(money(Number.MAX_SAFE_INTEGER+1),null);
});
test("private accounting APIs isolate data and connect invoices to stock",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE messenger_users(id TEXT PRIMARY KEY,phone_e164 TEXT)");
 db.prepare("INSERT INTO messenger_users VALUES(?,?)").run("user-1","+989121234567");
 db.prepare("INSERT INTO messenger_users VALUES(?,?)").run("user-2","+989121111111");
 const routes=new Map(),app={get:(p,h)=>routes.set("GET "+p,h),post:(p,h)=>routes.set("POST "+p,h)};let activeUser="user-1";
 registerRaghamRoutes(app,{readToken:()=>({sub:activeUser}),getDb:async()=>db});
 async function call(method,path,body={},userId="user-1"){
  activeUser=userId;const handler=routes.get(method+" "+path);assert.ok(handler,"route "+method+" "+path);
  const out={code:200,data:null,headers:{}};
  const res={status(n){out.code=n;return this},json(d){out.data=d;return this},set(k,v){out.headers[k]=v;return this}};
  await handler({body,params:{},headers:{},userId},res);return out;
 }
 let r=await call("POST","/api/ragham/contacts",{name:"مشتری اول",kind:"customer"});
 assert.equal(r.code,201);const contactId=r.data.item.id;
 r=await call("GET","/api/ragham/contacts");assert.equal(r.data.items.length,1);
 r=await call("POST","/api/ragham/products",{name:"کالای آزمایشی",sku:"SKU-1",buyPrice:100,sellPrice:150,minStock:1});
 assert.equal(r.code,201);const productId=r.data.item.id;
 r=await call("POST","/api/ragham/stock/movements",{productId,kind:"in",quantity:5,unitCost:100});assert.equal(r.code,201);
 r=await call("POST","/api/ragham/invoices",{kind:"sale",contactId,items:[{productId,name:"کالای آزمایشی",quantity:2,unitPrice:150}]});
 assert.equal(r.code,201);assert.equal(r.data.invoice.total,300);
 r=await call("GET","/api/ragham/stock");assert.equal(r.data.items[0].quantity,3);
 r=await call("POST","/api/ragham/invoices",{kind:"sale",items:[{productId,name:"کالای آزمایشی",quantity:4,unitPrice:150}]});
 assert.equal(r.code,400);
 r=await call("POST","/api/ragham/contacts",{name:"نباید به حساب دیگر وارد شود"},"user-2");
 assert.equal(r.code,201);
 r=await call("GET","/api/ragham/contacts");assert.equal(r.data.items.length,1);
 db.close();
});

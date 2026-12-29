"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { registerFinancialServiceRoutes } = require("../lib/financial-services");

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE messenger_users(id TEXT PRIMARY KEY, phone_e164 TEXT NOT NULL UNIQUE); INSERT INTO messenger_users VALUES('u1','+989121234567'),('u2','+989351234567');");
  const routes = {};
  const app = { get:(p,h)=>routes["GET "+p]=h, post:(p,h)=>routes["POST "+p]=h };
  const auth = { readToken:req => req.headers?.authorization === "Bearer u2" ? {sub:"u2"} : req.headers?.authorization === "Bearer u1" ? {sub:"u1"} : null, getDb:async()=>db };
  registerFinancialServiceRoutes(app,auth);
  const response=()=>({code:200,body:null,status(n){this.code=n;return this;},set(){return this;},json(v){this.body=v;return this;}});
  return {routes,response};
}
async function createCase(x,type,details,token="u1"){
  const res=x.response();
  await x.routes["POST /api/financial-services/requests"]({headers:{authorization:"Bearer "+token},body:{type,details,consent:true}},res);
  assert.equal(res.code,201);
  return res.body.case;
}
test("private financial file requires messenger login",async()=>{
 const x=setup(),res=x.response();
 await x.routes["GET /api/financial-services/me"]({headers:{}},res);
 assert.equal(res.code,401);
});
test("consented request is stored and returned to its owner",async()=>{
 const x=setup(),created=await createCase(x,"transfer",{method:"paya",amount:25000000,beneficiaryLabel:"هزینه منزل",extraField:"ignored"});
 assert.equal(created.status,"draft_for_official_bank");
 assert.equal(created.details.extraField,undefined);
 const mine=x.response();
 await x.routes["GET /api/financial-services/me"]({headers:{authorization:"Bearer u1"}},mine);
 assert.equal(mine.body.cases.length,1);
 assert.equal(mine.body.cases[0].details.amount,25000000);
});
test("another user cannot read a financial case by its ID",async()=>{
 const x=setup(),item=await createCase(x,"credit",{purpose:"گزارش اعتباری"});
 const res=x.response();
 await x.routes["GET /api/financial-services/requests/:id"]({headers:{authorization:"Bearer u2"},params:{id:item.id}},res);
 assert.equal(res.code,404);
});
test("owner can cancel a case and the event is recorded",async()=>{
 const x=setup(),item=await createCase(x,"shahkar",{purpose:"تطبیق مالکیت شماره"});
 const res=x.response();
 await x.routes["POST /api/financial-services/requests/:id/cancel"]({headers:{authorization:"Bearer u1"},params:{id:item.id}},res);
 assert.equal(res.body.status,"cancelled_by_user");
 const detail=x.response();
 await x.routes["GET /api/financial-services/requests/:id"]({headers:{authorization:"Bearer u1"},params:{id:item.id}},detail);
 assert.equal(detail.body.case.status,"cancelled_by_user");
 assert.equal(detail.body.events.some(e=>e.type==="cancelled_by_user"),true);
});
test("all service types create real private cases with explicit consent",async()=>{
 const x=setup();
 const items=[
  await createCase(x,"transfer",{method:"satna",amount:100000}),
  await createCase(x,"cheque",{action:"inquiry"}),
  await createCase(x,"promissory",{amount:100000,purpose:"ضمانت"}),
  await createCase(x,"shahkar",{purpose:"احراز هویت"}),
  await createCase(x,"credit",{purpose:"گزارش شخصی"}),
  await createCase(x,"esign",{documentType:"قرارداد"})
 ];
 assert.equal(items.length,6);
 assert.equal(new Set(items.map(i=>i.id)).size,6);
});
test("request requires consent and valid transfer details",async()=>{
 const x=setup(),noConsent=x.response();
 await x.routes["POST /api/financial-services/requests"]({headers:{authorization:"Bearer u1"},body:{type:"shahkar",details:{purpose:"احراز هویت"}}},noConsent);
 assert.equal(noConsent.code,400);
 const invalid=x.response();
 await x.routes["POST /api/financial-services/requests"]({headers:{authorization:"Bearer u1"},body:{type:"transfer",consent:true,details:{method:"paya",amount:-1}}},invalid);
 assert.equal(invalid.code,400);
});
test("provider status never claims live integrations are connected",async()=>{
 const x=setup(),res=x.response();
 await x.routes["GET /api/financial-services/status"]({},res);
 assert.equal(res.body.liveOperationsEnabled,false);
 assert.equal(Object.values(res.body.providerIntegrations).every(v=>v==="not_connected"),true);
});

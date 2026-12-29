"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { registerFinancialServiceRoutes } = require("../lib/financial-services");

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE messenger_users(id TEXT PRIMARY KEY, phone_e164 TEXT NOT NULL UNIQUE); INSERT INTO messenger_users VALUES('u1','+989121234567');");
  const routes = {};
  const app = { get: (p,h) => routes["GET "+p]=h, post: (p,h) => routes["POST "+p]=h };
  const auth = { readToken: req => req.headers?.authorization === "Bearer session" ? {sub:"u1"} : null, getDb: async()=>db };
  registerFinancialServiceRoutes(app, auth);
  const response = () => ({ code:200, body:null, status(n){this.code=n;return this;}, set(){return this;}, json(v){this.body=v;return this;} });
  return {routes,response};
}

test("private financial file requires messenger login", async () => {
  const x=setup(), res=x.response();
  await x.routes["GET /api/financial-services/me"]({headers:{}},res);
  assert.equal(res.code,401);
});

test("consented request is stored and returned to its owner", async () => {
  const x=setup(), created=x.response();
  await x.routes["POST /api/financial-services/requests"]({
    headers:{authorization:"Bearer session"},
    body:{type:"transfer",consent:true,details:{method:"paya",amount:25000000,beneficiaryLabel:"هزینه منزل",extraField:"ignored"}}
  },created);
  assert.equal(created.code,201);
  assert.equal(created.body.case.status,"draft_for_official_bank");
  assert.equal(created.body.case.details.extraField,undefined);
  const mine=x.response();
  await x.routes["GET /api/financial-services/me"]({headers:{authorization:"Bearer session"}},mine);
  assert.equal(mine.body.cases.length,1);
  assert.equal(mine.body.cases[0].details.amount,25000000);
});

test("request requires consent and valid transfer details", async () => {
  const x=setup(), noConsent=x.response();
  await x.routes["POST /api/financial-services/requests"]({headers:{authorization:"Bearer session"},body:{type:"shahkar",details:{purpose:"احراز هویت"}}},noConsent);
  assert.equal(noConsent.code,400);
  const invalid=x.response();
  await x.routes["POST /api/financial-services/requests"]({headers:{authorization:"Bearer session"},body:{type:"transfer",consent:true,details:{method:"paya",amount:-1}}},invalid);
  assert.equal(invalid.code,400);
});

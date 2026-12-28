"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {initializeUserPlatform,phoneNorm,userNorm}=require("../lib/user-platform");

test("international phone numbers must use E.164 format",()=>{
 assert.equal(phoneNorm("+358 40 123 4567"),"+358401234567");
 assert.equal(phoneNorm("+989121234567"),"+989121234567");
 assert.equal(phoneNorm("09121234567"),null);
 assert.equal(phoneNorm("+0123456789"),null);
});
test("public usernames are normalized and constrained",()=>{
 assert.equal(userNorm("@Noor_User.1"),"noor_user.1");
 assert.equal(userNorm("ab"),null);
 assert.equal(userNorm("bad name"),null);
 assert.equal(userNorm("admin"),null);
 assert.equal(userNorm("نام‌کاربری"),null);
});
test("account API registers routes and creates persistent SQLite schema",async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"noor-auth-"));
 const routes=new Map();
 const app={post:(p,h)=>routes.set("POST "+p,h),get:(p,h)=>routes.set("GET "+p,h),patch:(p,h)=>routes.set("PATCH "+p,h)};
 const platform=await initializeUserPlatform(app,{dataRoot:root,secret:"test-secret-".repeat(5)});
 try{
  for(const key of ["POST /api/auth/otp/request","POST /api/auth/otp/verify","POST /api/auth/register","GET /api/account/me","PATCH /api/account/me","GET /api/users/search","POST /api/auth/logout"])assert.ok(routes.has(key),key);
  const tables=platform.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name);
  assert.ok(tables.includes("users"));
  assert.ok(tables.includes("otp_challenges"));
  assert.ok(tables.includes("sessions"));
 }finally{platform.close();await fs.rm(root,{recursive:true,force:true})}
});

test("OTP endpoint fails closed when no SMS provider is configured",async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"noor-auth-no-sms-"));
 const routes=new Map();
 const app={post:(p,h)=>routes.set("POST "+p,h),get:(p,h)=>routes.set("GET "+p,h),patch:(p,h)=>routes.set("PATCH "+p,h)};
 const oldUrl=process.env.SMS_GATEWAY_URL,oldToken=process.env.SMS_GATEWAY_TOKEN;
 delete process.env.SMS_GATEWAY_URL;delete process.env.SMS_GATEWAY_TOKEN;
 const platform=await initializeUserPlatform(app,{dataRoot:root,secret:"test-secret-".repeat(5)});
 try{
  let status=200,body={};
  const res={status(n){status=n;return this},json(value){body=value;return this}};
  await routes.get("POST /api/auth/otp/request")({body:{phone:"+358401234567"},headers:{},socket:{remoteAddress:"127.0.0.1"}},res);
  assert.equal(status,503);
  assert.match(body.error,/پیکربندی نشده/);
  assert.equal(Object.hasOwn(body,"code"),false);
 }finally{
  platform.close();await fs.rm(root,{recursive:true,force:true});
  if(oldUrl!==undefined)process.env.SMS_GATEWAY_URL=oldUrl;
  if(oldToken!==undefined)process.env.SMS_GATEWAY_TOKEN=oldToken;
 }
});

"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {registerMessengerAuth}=require("../lib/messenger-auth");
const {registerMessengerChat}=require("../lib/messenger-chat");
function jwt(id,secret){const enc=x=>Buffer.from(JSON.stringify(x)).toString("base64url"),h=enc({alg:"HS256",typ:"JWT"}),p=enc({sub:id,iat:1,exp:4102444800,aud:"noor-messenger"}),u=h+"."+p;return u+"."+crypto.createHmac("sha256",secret).update(u).digest("base64url")}
function setup(){
 const dir=path.join(os.tmpdir(),"noor-messenger-test-"+crypto.randomUUID()),routes={},app={get:(p,h)=>routes["GET "+p]=h,post:(p,h)=>routes["POST "+p]=h,patch:(p,h)=>routes["PATCH "+p]=h,delete:(p,h)=>routes["DELETE "+p]=h};
 const old=process.env.MESSENGER_TOKEN_SECRET;process.env.MESSENGER_TOKEN_SECRET="test-secret-for-noor-messenger-auth-123456";
 const auth=registerMessengerAuth(app,dir);
 const response=()=>({code:200,body:null,status(n){this.code=n;return this},json(v){this.body=v;return this}});
 return {dir,routes,app,auth,response,secret:process.env.MESSENGER_TOKEN_SECRET,restore:()=>{if(old===undefined)delete process.env.MESSENGER_TOKEN_SECRET;else process.env.MESSENGER_TOKEN_SECRET=old}};
}
async function call(x,method,url,userId,body={},query={},params={}){const res=x.response();await x.routes[method+" "+url]({headers:userId?{authorization:"Bearer "+jwt(userId,x.secret)}:{},body,query,params},res);return res}
test("legacy messenger accounts gain username fields and can claim a unique private username",async()=>{
 const x=setup();try{
  const db=await x.auth.getDb();db.prepare("INSERT INTO messenger_users(id,phone_e164,created_at,last_login_at) VALUES(?,?,?,?)").run("u1","+989121111111","2026-01-01","2026-01-01");db.prepare("INSERT INTO messenger_users(id,phone_e164,created_at,last_login_at) VALUES(?,?,?,?)").run("u2","+989122222222","2026-01-01","2026-01-01");
  const saved=await call(x,"PATCH","/api/messenger/profile","u1",{username:"noor_user1",displayName:"کاربر نور",bio:"سلام",discoverable:true});assert.equal(saved.code,200);assert.equal(saved.body.user.username,"noor_user1");
  const duplicate=await call(x,"PATCH","/api/messenger/profile","u2",{username:"noor_user1",displayName:"کاربر دوم"});assert.equal(duplicate.code,409);
  const invalid=await call(x,"PATCH","/api/messenger/profile","u2",{username:"admin",displayName:"مدیر"});assert.equal(invalid.code,400);
  const found=await call(x,"GET","/api/messenger/users/search","u2",{}, {q:"noor"});assert.equal(found.code,200);assert.equal(found.body.users[0].username,"noor_user1");assert.equal(JSON.stringify(found.body).includes("+989121111111"),false);
  const me=await call(x,"GET","/api/messenger/auth/me","u1");assert.equal(me.body.user.displayName,"کاربر نور");
 }finally{x.restore();await fs.rm(x.dir,{recursive:true,force:true})}
});
test("username discovery respects the user's discoverability setting",async()=>{
 const x=setup();try{
  const db=await x.auth.getDb();for(const [id,phone] of [["u1","+989121111111"],["u2","+989122222222"]])db.prepare("INSERT INTO messenger_users(id,phone_e164,created_at,last_login_at) VALUES(?,?,?,?)").run(id,phone,"2026-01-01","2026-01-01");
  await call(x,"PATCH","/api/messenger/profile","u1",{username:"private_user",displayName:"خصوصی",discoverable:false});
  assert.equal((await call(x,"GET","/api/messenger/users/search","u2",{}, {q:"private"})).body.users.length,0);
 }finally{x.restore();await fs.rm(x.dir,{recursive:true,force:true})}
});
test("private conversation can be started by user ID and does not return the peer phone",async()=>{
 const x=setup();try{
  const db=await x.auth.getDb();for(const [id,phone] of [["u1","+989121111111"],["u2","+989122222222"]])db.prepare("INSERT INTO messenger_users(id,phone_e164,created_at,last_login_at) VALUES(?,?,?,?)").run(id,phone,"2026-01-01","2026-01-01");
  registerMessengerChat(x.app,x.dir,x.auth);
  const made=await call(x,"POST","/api/messenger/conversations/user/:userId","u1",{}, {},{userId:"u2"});assert.equal(made.code,200);assert.ok(made.body.conversationId);
  const list=await call(x,"GET","/api/messenger/conversations","u1");assert.equal(list.code,200);assert.equal(JSON.stringify(list.body).includes("+989122222222"),false);
 }finally{x.restore();await fs.rm(x.dir,{recursive:true,force:true})}
});

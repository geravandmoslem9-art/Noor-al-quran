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
 const app={post:(p,h)=>routes.set("POST "+p,h),get:(p,h)=>routes.set("GET "+p,h),patch:(p,h)=>routes.set("PATCH "+p,h),delete:(p,h)=>routes.set("DELETE "+p,h)};
 const platform=await initializeUserPlatform(app,{dataRoot:root,secret:"test-secret-".repeat(5)});
 try{
  for(const key of ["POST /api/auth/otp/request","POST /api/auth/otp/verify","POST /api/auth/register","GET /api/account/me","PATCH /api/account/me","GET /api/users/search","POST /api/auth/logout","GET /api/push/public-key","GET /api/push/status","POST /api/push/subscriptions","DELETE /api/push/subscriptions"])assert.ok(routes.has(key),key);
  const tables=platform.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name);
  assert.ok(tables.includes("users"));
  assert.ok(tables.includes("otp_challenges"));
  assert.ok(tables.includes("sessions"));
 }finally{platform.close();await fs.rm(root,{recursive:true,force:true})}
});

test("OTP endpoint fails closed when no SMS provider is configured",async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"noor-auth-no-sms-"));
 const routes=new Map();
 const app={post:(p,h)=>routes.set("POST "+p,h),get:(p,h)=>routes.set("GET "+p,h),patch:(p,h)=>routes.set("PATCH "+p,h),delete:(p,h)=>routes.set("DELETE "+p,h)};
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


test("shared stories and message requests work only through authenticated accounts",async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"noor-social-"));
 const routes=new Map();
 const app={post:(p,...h)=>routes.set("POST "+p,h),get:(p,...h)=>routes.set("GET "+p,h),patch:(p,...h)=>routes.set("PATCH "+p,h),delete:(p,...h)=>routes.set("DELETE "+p,h)};
 const platform=await initializeUserPlatform(app,{dataRoot:root,secret:"test-secret-".repeat(5)});
 const db=platform.db,now=Date.now(),iso=new Date(now).toISOString();
 const crypto=require("node:crypto");
 const hash=v=>crypto.createHash("sha256").update(v).digest("hex");
 const a={id:crypto.randomUUID(),phone:"+358401111111",username:"noor_alfa",name:"کاربر الف"};
 const b={id:crypto.randomUUID(),phone:"+358402222222",username:"noor_beta",name:"کاربر ب"};
 const tokens={};
 for(const u of [a,b]){
  db.prepare("INSERT INTO users(id,phone_e164,phone_verified_at,username,username_normalized,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(u.id,u.phone,iso,u.username,u.username,u.name,iso,iso);
  tokens[u.id]=crypto.randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)").run(crypto.randomUUID(),u.id,hash(tokens[u.id]),now+86400000,iso);
 }
 const c={id:crypto.randomUUID(),phone:"+358403333333",username:"noor_gamma",name:"کاربر ج"};
 db.prepare("INSERT INTO users(id,phone_e164,phone_verified_at,username,username_normalized,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(c.id,c.phone,iso,c.username,c.username,c.name,iso,iso);
 tokens[c.id]=crypto.randomBytes(32).toString("base64url");
 db.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)").run(crypto.randomUUID(),c.id,hash(tokens[c.id]),now+86400000,iso);
 async function invoke(key,user,body={},extra={}){
  const handlers=routes.get(key);assert.ok(handlers,key);let status=200,result;
  const req={body,params:{},query:{},headers:{authorization:"Bearer "+tokens[user.id]},ip:"127.0.0.1",socket:{remoteAddress:"127.0.0.1"},...extra};
  const res={status(n){status=n;return this},json(v){result=v;return this},setHeader(){},set(){return this},send(v){result=v;return this}};
  async function run(i){if(i>=handlers.length)return;const out=handlers[i](req,res,()=>run(i+1));if(out&&typeof out.then==="function")await out}
  await run(0);return{status,body:result};
 }
 try{
  const vapid=await invoke("GET /api/push/public-key",a);
  assert.equal(vapid.status,200);assert.match(vapid.body.publicKey,/^[A-Za-z0-9_-]+$/);
  const savedVapid=JSON.parse(await fs.readFile(path.join(root,"noor-vapid-keys.json"),"utf8"));
  assert.equal(savedVapid.publicKey,vapid.body.publicKey);assert.ok(savedVapid.privateKey);
  const emptyPush=await invoke("GET /api/push/status",a);
  assert.equal(emptyPush.status,200);assert.equal(emptyPush.body.enabled,false);
  const badPush=await invoke("POST /api/push/subscriptions",a,{subscription:{endpoint:"http://example.test/push",keys:{p256dh:"abc123",auth:"def456"}}});
  assert.equal(badPush.status,400);
  const goodPush=await invoke("POST /api/push/subscriptions",a,{subscription:{endpoint:"https://push.example.test/subscription/one",keys:{p256dh:"AbCd_123-xyz",auth:"Auth_123"}}});
  assert.equal(goodPush.status,201);
  const activePush=await invoke("GET /api/push/status",a);
  assert.equal(activePush.body.enabled,true);assert.equal(activePush.body.devices,1);
  const removedPush=await invoke("DELETE /api/push/subscriptions",a,{endpoint:"https://push.example.test/subscription/one"});
  assert.equal(removedPush.status,200);
  assert.equal((await invoke("GET /api/push/status",a)).body.enabled,false);
  const invalidImage=await invoke("POST /api/stories",a,{text:"تصویر نامعتبر",imageData:"data:image/png;base64,SGVsbG8="});
  assert.equal(invalidImage.status,400);
  const created=await invoke("POST /api/stories",a,{text:"سلام از نورالقرآن"});
  assert.equal(created.status,201);
  const unauthenticated=await invoke("GET /api/stories",b,{}, {headers:{}});
  assert.equal(unauthenticated.status,401);
  const list=await invoke("GET /api/stories",b);
  assert.equal(list.status,200);assert.equal(list.body.stories.length,1);
  assert.equal(list.body.stories[0].username,a.username);
  const request=await invoke("POST /api/messages/requests",a,{username:b.username,text:"سلام، خوشحال می‌شوم گفتگو کنیم."});
  assert.equal(request.status,201);
  const inbox=await invoke("GET /api/messages/requests",b,{}, {query:{box:"incoming"}});
  assert.equal(inbox.body.requests.length,1);
  const accepted=await invoke("POST /api/messages/requests/:id/decision",b,{decision:"accept"},{params:{id:request.body.request.id}});
  assert.equal(accepted.status,200);assert.ok(accepted.body.conversationId);
  const convList=await invoke("GET /api/conversations",a);
  assert.equal(convList.status,200);assert.equal(convList.body.conversations.length,1);
  const sent=await invoke("POST /api/conversations/:id/messages",b,{text:"پاسخت را دریافت کردم."},{params:{id:accepted.body.conversationId}});
  assert.equal(sent.status,201);
  const history=await invoke("GET /api/conversations/:id/messages",a,{}, {params:{id:accepted.body.conversationId}});
  assert.equal(history.body.messages.length,2);
  assert.equal(history.body.messages[1].text,"پاسخت را دریافت کردم.");
  const audioBytes=Buffer.from([0x1a,0x45,0xdf,0xa3,0x00]).toString("base64");
  const audioMessage=await invoke("POST /api/conversations/:id/messages",a,{text:"",mediaData:"data:audio/webm;base64,"+audioBytes},{params:{id:accepted.body.conversationId}});
  assert.equal(audioMessage.status,201);assert.equal(audioMessage.body.message.mediaType,"audio/webm");
  const audioHistory=await invoke("GET /api/conversations/:id/messages",b,{}, {params:{id:accepted.body.conversationId}});
  assert.equal(audioHistory.body.messages[2].mediaType,"audio/webm");
  assert.ok(audioHistory.body.messages[2].mediaUrl.startsWith("/api/messages/"));
  const mediaResponse=await invoke("GET /api/messages/:id/media",b,{}, {params:{id:audioMessage.body.message.id},headers:{authorization:"Bearer "+tokens[b.id]}});
  assert.equal(mediaResponse.status,200);
  assert.ok(Buffer.isBuffer(mediaResponse.body));
  const unauthorizedMedia=await invoke("GET /api/messages/:id/media",c,{}, {params:{id:audioMessage.body.message.id}});
  assert.equal(unauthorizedMedia.status,404);
  const videoBytes=Buffer.from([0x1a,0x45,0xdf,0xa3,0x00,0x01]).toString("base64");
  const videoMessage=await invoke("POST /api/conversations/:id/messages",a,{text:"ویدئوی آزمایشی",mediaData:"data:video/webm;base64,"+videoBytes},{params:{id:accepted.body.conversationId}});
  assert.equal(videoMessage.status,201);assert.equal(videoMessage.body.message.mediaType,"video/webm");
  const videoMedia=await invoke("GET /api/messages/:id/media",b,{}, {params:{id:videoMessage.body.message.id}});
  assert.equal(videoMedia.status,200);assert.ok(Buffer.isBuffer(videoMedia.body));
  const pdfBytes=Buffer.from("%PDF-1.4\nNoor test").toString("base64");
  const pdfMessage=await invoke("POST /api/conversations/:id/messages",a,{text:"سند آزمایشی",mediaData:"data:application/pdf;base64,"+pdfBytes},{params:{id:accepted.body.conversationId}});
  assert.equal(pdfMessage.status,201);assert.equal(pdfMessage.body.message.mediaType,"application/pdf");
  const pdfMedia=await invoke("GET /api/messages/:id/media",b,{}, {params:{id:pdfMessage.body.message.id}});
  assert.equal(pdfMedia.status,200);assert.ok(Buffer.isBuffer(pdfMedia.body));
  const mismatchedPdf=await invoke("POST /api/conversations/:id/messages",a,{text:"",mediaData:"data:application/pdf;base64,"+audioBytes},{params:{id:accepted.body.conversationId}});
  assert.equal(mismatchedPdf.status,400);
  const ice=await invoke("GET /api/calls/ice-config",a);
  assert.ok(ice.body.iceServers.some(x=>String(x.urls).startsWith("stun:")));
  const startedCall=await invoke("POST /api/conversations/:id/calls",a,{kind:"video"},{params:{id:accepted.body.conversationId}});
  assert.equal(startedCall.status,201);
  const incomingCall=await invoke("GET /api/calls/incoming",b);
  assert.equal(incomingCall.body.calls[0].id,startedCall.body.call.id);
  const acceptedCall=await invoke("POST /api/calls/:id/answer",b,{decision:"accept"},{params:{id:startedCall.body.call.id}});
  assert.equal(acceptedCall.body.status,"active");
  const offerSignal=await invoke("POST /api/calls/:id/signals",a,{kind:"offer",payload:{type:"offer",sdp:"test-offer"}},{params:{id:startedCall.body.call.id}});
  assert.equal(offerSignal.status,201);
  const receivedOffer=await invoke("GET /api/calls/:id/signals",b,{}, {params:{id:startedCall.body.call.id},query:{after:0}});
  assert.equal(receivedOffer.body.signals[0].kind,"offer");
  const answerSignal=await invoke("POST /api/calls/:id/signals",b,{kind:"answer",payload:{type:"answer",sdp:"test-answer"}},{params:{id:startedCall.body.call.id}});
  assert.equal(answerSignal.status,201);
  const candidateSignal=await invoke("POST /api/calls/:id/signals",a,{kind:"candidate",payload:{candidate:"candidate:test"}},{params:{id:startedCall.body.call.id}});
  assert.equal(candidateSignal.status,201);
  const outsiderCall=await invoke("GET /api/calls/:id",c,{}, {params:{id:startedCall.body.call.id}});
  assert.equal(outsiderCall.status,404);
  const endedCall=await invoke("POST /api/calls/:id/end",a,{}, {params:{id:startedCall.body.call.id}});
  assert.equal(endedCall.body.status,"ended");
  const callStatus=await invoke("GET /api/calls/:id",b,{}, {params:{id:startedCall.body.call.id}});
  assert.equal(callStatus.body.call.status,"ended");

  const group=await invoke("POST /api/groups",a,{title:"گروه آزمایشی",usernames:[b.username,c.username]});
  assert.equal(group.status,201);assert.equal(group.body.conversation.memberCount,3);
  const groupCall=await invoke("POST /api/conversations/:id/calls",a,{kind:"audio"},{params:{id:group.body.conversation.id}});
  assert.equal(groupCall.status,400);
  const groupList=await invoke("GET /api/conversations",b);
  assert.ok(groupList.body.conversations.some(x=>x.id===group.body.conversation.id&&x.isGroup&&x.displayName==="گروه آزمایشی"));
  const groupMembers=await invoke("GET /api/conversations/:id/members",c,{}, {params:{id:group.body.conversation.id}});
  assert.equal(groupMembers.body.members.length,3);assert.equal(groupMembers.body.isGroup,true);
  const groupMessage=await invoke("POST /api/conversations/:id/messages",b,{text:"سلام گروه"},{params:{id:group.body.conversation.id}});
  assert.equal(groupMessage.status,201);
  const groupHistory=await invoke("GET /api/conversations/:id/messages",c,{}, {params:{id:group.body.conversation.id}});
  assert.ok(groupHistory.body.messages.some(x=>x.text==="سلام گروه"));
  const addMember=await invoke("POST /api/conversations/:id/members",a,{usernames:["noor_delta"]},{params:{id:group.body.conversation.id}});
  assert.equal(addMember.status,404);
  const nonAdminAdd=await invoke("POST /api/conversations/:id/members",b,{usernames:[a.username]},{params:{id:group.body.conversation.id}});
  assert.equal(nonAdminAdd.status,403);
  const extraUsers=[];
  for(let i=0;i<998;i++){
   const username="member"+String(i).padStart(4,"0"),id=crypto.randomUUID(),phone="+358450000"+String(i).padStart(4,"0");
   db.prepare("INSERT INTO users(id,phone_e164,phone_verified_at,username,username_normalized,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(id,phone,iso,username,username,"عضو "+i,iso,iso);
   extraUsers.push(username);
  }
  for(let i=0;i<997;i+=20){
   const addedBatch=await invoke("POST /api/conversations/:id/members",a,{usernames:extraUsers.slice(i,Math.min(i+20,997))},{params:{id:group.body.conversation.id}});
   assert.equal(addedBatch.status,200,JSON.stringify(addedBatch.body));
  }
  const fullGroup=await invoke("GET /api/conversations/:id/members",a,{}, {params:{id:group.body.conversation.id}});
  assert.equal(fullGroup.body.members.length,1000);
  const overCapacity=await invoke("POST /api/conversations/:id/members",a,{usernames:[extraUsers[997]]},{params:{id:group.body.conversation.id}});
  assert.equal(overCapacity.status,400);

  db.prepare("UPDATE users SET discoverable=0 WHERE id=?").run(a.id);
  const report=await invoke("POST /api/users/:username/report",b,{reason:"spam",details:"آزمایش گزارش"},{params:{username:a.username}});
  assert.equal(report.status,201);
  const blocked=await invoke("POST /api/users/:username/block",b,{}, {params:{username:a.username}});
  assert.equal(blocked.status,200);
  const hidden=await invoke("GET /api/stories",b);
  assert.equal(hidden.body.stories.length,0);
  const denied=await invoke("POST /api/conversations/:id/messages",a,{text:"پیام بعدی"},{params:{id:accepted.body.conversationId}});
  assert.equal(denied.status,403);
 }finally{platform.close();await fs.rm(root,{recursive:true,force:true})}
});

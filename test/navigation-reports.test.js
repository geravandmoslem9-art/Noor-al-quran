"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {registerNavigationReportRoutes,validate}=require("../lib/navigation-reports");
function setup(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE messenger_users(id TEXT PRIMARY KEY); INSERT INTO messenger_users VALUES('u1'),('u2'),('u3');");
 const routes={},app={get:(p,h)=>routes["GET "+p]=h,post:(p,h)=>routes["POST "+p]=h};
 const auth={readToken:req=>{const token=req.headers?.authorization?.replace("Bearer ","");return ["u1","u2","u3"].includes(token)?{sub:token}:null},getDb:async()=>db};
 registerNavigationReportRoutes(app,auth);
 const response=()=>({code:200,body:null,status(n){this.code=n;return this},set(){return this},json(v){this.body=v;return this}});
 return {routes,response};
}
async function create(x,token,body={}){const res=x.response();await x.routes["POST /api/navigation/reports"]({headers:{authorization:"Bearer "+token},body:{type:"traffic",lat:35.7,lon:51.4,description:"کندی حرکت",...body}},res);return res}
const query={south:35,west:51,north:36,east:52};
test("navigation reports require messenger authentication",async()=>{const x=setup(),res=x.response();await x.routes["POST /api/navigation/reports"]({headers:{},body:{type:"traffic",lat:35.7,lon:51.4}},res);assert.equal(res.code,401)});
test("report input is constrained to known event types and Iran coordinates",()=>{assert.equal(validate({type:"traffic",lat:35.7,lon:51.4}).type,"traffic");assert.throws(()=>validate({type:"fake",lat:35.7,lon:51.4}));assert.throws(()=>validate({type:"accident",lat:10,lon:51.4}));});
test("report is hidden from public layer until two independent confirmations",async()=>{
 const x=setup(),created=await create(x,"u1");assert.equal(created.code,201);assert.equal(created.body.report.status,"pending");
 const own=x.response();await x.routes["POST /api/navigation/reports/:id/confirm"]({headers:{authorization:"Bearer u1"},params:{id:created.body.report.id}},own);assert.equal(own.code,403);
 const first=x.response();await x.routes["POST /api/navigation/reports/:id/confirm"]({headers:{authorization:"Bearer u2"},params:{id:created.body.report.id}},first);assert.equal(first.body.status,"pending");
 const second=x.response();await x.routes["POST /api/navigation/reports/:id/confirm"]({headers:{authorization:"Bearer u3"},params:{id:created.body.report.id}},second);assert.equal(second.body.status,"verified");
 const list=x.response();await x.routes["GET /api/navigation/reports"]({headers:{authorization:"Bearer u1"},query},list);assert.equal(list.body.reports.length,1);assert.equal(list.body.reports[0].status,"verified");
});
test("a user cannot confirm the same report twice",async()=>{const x=setup(),created=await create(x,"u1");const req={headers:{authorization:"Bearer u2"},params:{id:created.body.report.id}};const one=x.response();await x.routes["POST /api/navigation/reports/:id/confirm"](req,one);const two=x.response();await x.routes["POST /api/navigation/reports/:id/confirm"](req,two);assert.equal(two.code,409)});
test("report rate limit prevents more than five reports per hour",async()=>{const x=setup();for(let i=0;i<5;i++){const res=await create(x,"u1",{lat:35.7+i*.002,lon:51.4+i*.002});assert.equal(res.code,201)}const sixth=await create(x,"u1",{lat:35.72,lon:51.42});assert.equal(sixth.code,429)});

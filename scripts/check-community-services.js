"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const {validateFoodOffer,validateNeighborhoodPost}=require("../lib/community-services");
const now=Date.now();
const base={title:"نان و غذای اضافه",city:"تهران",area:"مرکز شهر",portions:12,pickupUntil:new Date(now+3*3600000).toISOString(),offerType:"free",allergens:"گلوتن",storage:"در یخچال نگهداری شود"};
assert.equal(validateFoodOffer(base,now).value.portions,12);
assert.ok(validateFoodOffer({...base,portions:0},now).error);
assert.ok(validateFoodOffer({...base,pickupUntil:new Date(now+5*60000).toISOString()},now).error);
assert.ok(validateFoodOffer({...base,offerType:"discount",price:0},now).error);
assert.equal(validateFoodOffer({...base,offerType:"discount",price:50000},now).value.price,50000);
assert.ok(!validateFoodOffer({...base,providerName:"x".repeat(500)},now).error);
const post={title:"جلسه پاکسازی محله",body:"روز جمعه برای پاکسازی پارک محله دور هم جمع می‌شویم.",city:"تهران",area:"مرکز شهر",type:"event"};
assert.equal(validateNeighborhoodPost(post).value.type,"event");
assert.ok(validateNeighborhoodPost({...post,body:"کوتاه"}).error);
assert.ok(validateNeighborhoodPost({...post,type:"unknown"}).error);
console.log("Community food rescue and neighborhood input validation passed.");

const fs=require("node:fs"),vm=require("node:vm");
for(const file of ["public/kindness.html","public/neighborhood-board.html"]){
 const html=fs.readFileSync(file,"utf8");
 const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
 assert.ok(scripts.length, file+" must contain working page logic");
 for(const block of scripts)new vm.Script(block[1],{filename:file});
}
const home=fs.readFileSync("public/index.html","utf8");
const shell=fs.readFileSync("public/sw.js","utf8");
for(const href of ["/kindness.html","/neighborhood-board.html"]){assert.ok(home.includes(href),"home menu link missing "+href);assert.ok(shell.includes('"'+href+'"'),"offline shell missing "+href);}
console.log("Community pages, menu entries, and offline shell validated.");

for (const file of ["public/kindness.html","public/neighborhood-board.html"]) {
  const html=fs.readFileSync(file,"utf8");
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length>0,file+" should contain its client script");
  for (const [index,match] of scripts.entries()) new vm.Script(match[1],{filename:file+"#script"+index});
}
console.log("Community page inline JavaScript syntax passed.");

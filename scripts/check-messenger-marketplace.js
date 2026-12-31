"use strict";
const fs=require("node:fs");
const vm=require("node:vm");
const assert=require("node:assert/strict");
function scripts(file){const html=fs.readFileSync(file,"utf8");return [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(x=>x[1]).filter(x=>x.trim())}
for(const file of ["public/messenger.html","public/marketplace.html"]){const found=scripts(file);assert.ok(found.length,file+" must contain a browser script");found.forEach((source,index)=>new vm.Script("(async()=>{\n"+source+"\n})()",{filename:file+"#script"+index}))}
const market=fs.readFileSync("public/marketplace.html","utf8");
assert.match(market,/\/api\/marketplace\/listings/);
assert.match(market,/\/api\/marketplace\/me\/listings/);
assert.match(market,/\/api\/marketplace\/favorites/);
assert.match(market,/\/api\/marketplace\/store\/me/);
assert.match(market,/\/api\/messenger\/conversations\/private/);
assert.doesNotMatch(market,/آگهی‌های نمونه|نمونه نمایشی/);
assert.match(market,/value="vehicles"/);
assert.match(market,/value="realestate"/);
assert.match(market,/value="handmade"/);
assert.match(market,/value="none" checked/);
const messenger=fs.readFileSync("public/messenger.html","utf8");
assert.match(messenger,/\/api\/messenger\/profile/);
assert.match(messenger,/\/api\/messenger\/users\/search/);
assert.match(messenger,/\/api\/messenger\/conversations\/private/);
assert.match(messenger,/روش اصلی ورود: ایمیل؛ بدون نیاز به سیم‌کارت یا پیامک/);
assert.match(messenger,/ورود اصلی با ایمیل/);
assert.match(messenger,/ورود اختیاری با پیامک/);
assert.ok(messenger.indexOf('id="emailSend"') < messenger.indexOf('id="send"'),"email controls must precede optional SMS controls");
assert.match(messenger,/برای ساخت حساب یا استفاده از پیام‌رسان، شماره موبایل لازم نیست/);
console.log("Noor messenger and marketplace browser scripts and API wiring validated.");

const home=fs.readFileSync("public/quran-home.html","utf8");
assert.ok(home.includes('<a href="/marketplace.html">دیوار نور؛ خرید، فروش و خدمات</a>'),"Divar Noor must be reachable from the main menu");

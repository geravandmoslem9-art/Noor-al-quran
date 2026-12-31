"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
function inlineScript(file) {
 const html=fs.readFileSync(file,"utf8");
 const start=html.indexOf("<script>");
 const end=html.indexOf("</script>",start);
 if(start<0||end<0||html.indexOf("<script>",start+1)>=0) throw new Error("Expected one inline script: "+file);
 new vm.Script(html.slice(start+8,end),{filename:file+":inline-script"});
 return html;
}
const rates=inlineScript("public/market-rates.html");
for(const term of ["/api/market-rates","data-filter","تتر","طلای ۱۸ عیار","setInterval(load,5*60*1000)"]) if(!rates.includes(term)) throw new Error("Market rates page missing "+term);
if(rates.includes("X-Api-Key")||rates.includes("noorMarketDataApiKey")||rates.includes("rates.boodje.com/api/prices")) throw new Error("Market rates page must not require a visitor API key");
const server=fs.readFileSync("server.js","utf8");
for(const term of ["/api/market-rates","MARKET_RATES_URL","AbortSignal.timeout(10000)","stale-fallback"]) if(!server.includes(term)) throw new Error("Market rates server proxy missing "+term);
const travel=fs.readFileSync("public/travel-tickets.html","utf8");
for(const term of ["flytoday.ir","raja.ir","ghatar.ir","payaneh.ir","mrbilit.com"]) if(!travel.includes(term)) throw new Error("Travel page missing provider "+term);
const menu=fs.readFileSync("public/islamic-calendar.html","utf8");
for(const term of ["/ayat-al-kursi.html","/market-rates.html","/travel-tickets.html"]) if(!menu.includes(term)) throw new Error("Main menu missing "+term);
const sw=fs.readFileSync("public/sw.js","utf8");
for(const term of ["/ayat-al-kursi.html","/market-rates.html","/travel-tickets.html"]) if(!sw.includes(term)) throw new Error("Offline shell missing "+term);
console.log("Market rates, ticket provider page, menu links, and offline shell validated.");

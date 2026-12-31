"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const nav=fs.readFileSync("public/navigation.html","utf8");
const server=fs.readFileSync("server.js","utf8");
const start=nav.indexOf("<script>"),end=nav.indexOf("</script>",start);
assert.ok(start>=0&&end>start,"navigation inline script exists");
new vm.Script(nav.slice(start+8,end),{filename:"navigation.html:inline-script"});
const modeMatch=nav.match(/<select id="mode">([\s\S]*?)<\/select>/);
assert.ok(modeMatch,"travel mode selector exists");
for(const [value,label] of [["auto","خودرو"],["pedestrian","پیاده"],["bicycle","دوچرخه"]]){
 assert.match(modeMatch[1],new RegExp('<option value="'+value+'">'+label+'</option>'),"missing travel mode "+value);
}
const routeStart=server.indexOf('app.post("/api/navigation/route"');
const routeEnd=server.indexOf("\nlet nextNominatimRequestAt",routeStart);
assert.ok(routeStart>=0&&routeEnd>routeStart,"route API endpoint exists");
const route=server.slice(routeStart,routeEnd);
assert.match(route,/\["auto", "pedestrian", "bicycle"\]/,"server must allow only supported Valhalla costing modes");
assert.match(route,/costing,\s*units: "kilometers"/,"server must forward the selected mode and units");
assert.match(route,/https:\/\/valhalla1\.openstreetmap\.de\/route/,"route API must use the configured Valhalla provider");
const fnStart=nav.indexOf("function persianInstruction(m){");
const fnEnd=nav.indexOf("\nfunction refreshPersianSpeechVoice",fnStart);
assert.ok(fnStart>=0&&fnEnd>fnStart,"Persian maneuver translator exists");
const fn=nav.slice(fnStart,fnEnd);
const sandbox={};vm.runInNewContext(fn+";this.translate=persianInstruction;",sandbox);
for(let type=1;type<=29;type++){
 const value=sandbox.translate({type,length:0});
 assert.ok(typeof value==="string"&&value.length>0,"maneuver type "+type+" must have a Persian instruction");
 assert.match(value,/[آ-ی]/,"maneuver type "+type+" instruction should be Persian");
}
assert.match(sandbox.translate({type:10,length:0.25,street_names:["خیابان ولیعصر"]}),/۲۵۰ متر/,"distance should be converted to meters");
assert.match(sandbox.translate({type:10,length:0.25,street_names:["خیابان ولیعصر"]}),/خیابان ولیعصر/,"street name should be retained");
console.log("Navigation mode selector, server costing allowlist/forwarding, and Persian maneuver translations (types 1-29) validated.");

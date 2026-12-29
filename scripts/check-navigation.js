"use strict";
const fs=require("node:fs");
const vm=require("node:vm");
const file="public/navigation.html",html=fs.readFileSync(file,"utf8");
const start=html.indexOf("<script>"),end=html.indexOf("</script>",start);
if(start<0||end<0||html.indexOf("<script>",start+1)>=0)throw new Error("Expected one inline navigation script");
new vm.Script(html.slice(start+8,end),{filename:file+":inline-script"});
for(const term of ["leaflet@1.9.4","valhalla1.openstreetmap.de/route","/api/navigation/geocode","overpass-api.de/api/interpreter","تهران","مشهد","اصفهان","alternates:2","routeOptions","persianInstruction","SpeechSynthesisUtterance","speakAll","stopVoice","نمای کلی سراسر ایران"])if(!html.includes(term))throw new Error("Navigation page missing "+term);
if(!html.includes('const coordinate=q.match(/^\\s*'))throw new Error("Coordinate input regex is not whitespace-safe");
if(html.includes("directions_options:{language"))throw new Error("Valhalla language options must be top-level");
const reports=fs.readFileSync("lib/navigation-reports.js","utf8");
new vm.Script(reports,{filename:"lib/navigation-reports.js"});
for(const term of ["navigation_reports","navigation_report_confirmations","/api/navigation/reports","/confirm","confirmed_count","expires_at","INSERT OR IGNORE","حداکثر ۵ گزارش"])if(!reports.includes(term))throw new Error("Navigation reports API missing "+term);
for(const term of ["communityReports","reportType","reportDescription","submitReport","refreshReports","loadCommunityReports","canConfirm","تأیید این گزارش","noorMessengerToken"])if(!html.includes(term))throw new Error("Navigation report UI missing "+term);
for(const term of ["pointToRouteMeters","assessRouteReports","routeHazards","فاصله ۳۰۰ متری","پیشنهاد بررسی مسیر جایگزین"])if(!html.includes(term))throw new Error("Route hazard comparison missing "+term);
for(const term of ["startLiveNav","stopLiveNav","watchPosition","distanceToRouteMeters","پیشنهاد نور","document.visibilityState"])if(!html.includes(term))throw new Error("Live navigation feature missing "+term);
for(const term of ["OFF_ROUTE_METERS","OFF_ROUTE_READINGS_REQUIRED","REROUTE_COOLDOWN_MS","distanceFromRoute","offRouteReadings","activeDestination","rerouteInProgress","در حال محاسبه مسیر تازه","ناوبری زنده ادامه پیدا می‌کند","محاسبه مسیر تازه ناموفق بود؛ مسیر قبلی حفظ شد و پایش ادامه دارد"])if(!html.includes(term))throw new Error("Automatic off-route rerouting missing "+term);
for(const term of ["liveGuidance","liveSpeed","gpsAccuracy","nextManeuverDistance","nextManeuverText","nearestRouteIndex","routeDistanceBetween","updateLiveManeuver","spokenManeuvers","begin_shape_index","۵۰۰ متر دیگر","۱۵۰ متر دیگر","اکنون،"])if(!html.includes(term))throw new Error("Live turn-by-turn guidance missing "+term);
for(const term of ["driveOverlay","driveInstruction","driveDistance","driveSpeed","driveRemaining","driveAccuracy","driveFullscreen","driveRecenter","driveExit","nav-focus","requestFullscreen","remaining=routeDistanceBetween"])if(!html.includes(term))throw new Error("Full-screen driving interface missing "+term);
for(const term of ["roadSafety","loadRoadSafety","speedCameraPoints",'highway\"=\"speed_camera',"maxspeed","موقعیت دوربین‌های ثبت‌شده","تابلوهای رسمی"])if(!html.includes(term))throw new Error("Road safety overlay missing "+term);
const server=fs.readFileSync("server.js","utf8");
if(!server.includes("photon.komoot.io/api")||!server.includes("nominatim.openstreetmap.org/search"))throw new Error("Server-side Photon/Nominatim geocoding fallback missing");
if(!server.includes('registerNavigationReportRoutes(app, messengerAuth)'))throw new Error("Navigation report routes are not registered");
const menu=fs.readFileSync("public/index.html","utf8");
const idxHtml=menu;
const appJs=fs.readFileSync("public/app.js","utf8");
if(!menu.includes("/navigation.html"))throw new Error("Main menu missing navigation link");
const sw=fs.readFileSync("public/sw.js","utf8");
if(!sw.includes('"/navigation.html"'))throw new Error("Offline shell missing navigation page");
const cityCodes=fs.readFileSync("public/city-codes.html","utf8");
const cityStart=cityCodes.indexOf("<script>"),cityEnd=cityCodes.indexOf("</script>",cityStart);
if(cityStart<0||cityEnd<0)throw new Error("City code lookup script missing");
new vm.Script(cityCodes.slice(cityStart+8,cityEnd),{filename:"public/city-codes.html:inline-script"});
for(const term of ["کد پلاک خودرو","پیش‌شماره کد ملی","plateRows","plateMappings","loadPlateMappings","/data/plate-city-codes.json","/data/national-id-prefixes.json","حریم خصوصی"])if(!cityCodes.includes(term))throw new Error("City code lookup missing "+term);
const national=JSON.parse(fs.readFileSync("public/data/national-id-prefixes.json","utf8"));
const distinct=new Set(national.records.map(x=>x.code));
if(national.records.length!==624||distinct.size!==622||national.count.provinces!==31||new Set(national.records.map(x=>x.province)).size!==32)throw new Error("National ID prefix dataset must contain 622 unique prefixes across 31 provinces and foreign offices");
for(const code of ["001","083","136","152","153","158","254","337","347","427","435","482","485","507","594","645","718","747","750","752","763","774"])if(!national.records.some(x=>x.code===code))throw new Error("National ID prefix missing "+code);
const plateData=JSON.parse(fs.readFileSync("public/data/plate-city-codes.json","utf8"));
if(plateData.records.length<80||!plateData.records.some(x=>x.code==="72"&&x.letters.some(y=>y.letter==="ب"&&y.county.includes("آمل"))))throw new Error("Plate city/letter dataset missing expected mapping");
if(plateData.records.some(x=>["39","80","90"].includes(x.code)))throw new Error("Inactive or unverified plate codes should not be shown as active");
if(idxHtml.includes("compareMajma")||appJs.includes("compareMajma"))throw new Error("Unrequested Majma al-Bayan comparison field remains");
if(!national.records.some(x=>x.code==="337"&&x.city==="قصرشیرین")||!national.records.some(x=>x.code==="347"&&x.city==="حاجی‌آباد"))throw new Error("National ID conflicting codes 337/347 were not reconciled");
if(!menu.includes("/city-codes.html")||!sw.includes('"/city-codes.html"')||!sw.includes('"/data/national-id-prefixes.json"')||!sw.includes('"/data/plate-city-codes.json"')||!sw.includes("noor-shell-v104")||!sw.includes("noor-data-v10"))throw new Error("City code lookup menu, dataset cache, or shell version missing");
const assistantServer=fs.readFileSync("server.js","utf8");
new vm.Script(assistantServer,{filename:"server.js"});
for(const term of ['"/api/assistant/chat"','"/api/translate/text"','targetName','translationVersion: 2','general-chat:'])if(!assistantServer.includes(term))throw new Error("AI API missing "+term);
for(const term of ["async function askGroqWithImage","imageData","GROQ_VISION_MODEL","OPENROUTER_VISION_MODEL","imageAnalyzed"])if(!assistantServer.includes(term))throw new Error("Image AI support missing "+term);
if(!assistantServer.includes('express.json({ limit: "18mb" })'))throw new Error("18 MB JSON body limit for 12 MB image uploads missing");
for(const language of ["Persian","English","Arabic","Spanish","French","German","Chinese","Russian","Hindi","Japanese","Portuguese"])if(!assistantServer.includes(language))throw new Error("Translation language missing "+language);
for(const page of ["translation.html","assistant.html","vehicle-fines.html"]){
 const html=fs.readFileSync("public/"+page,"utf8");
 const scripts=[...html.matchAll(/<script>([\\s\\S]*?)<\/script>/g)];
 for(const script of scripts)new vm.Script(script[1],{filename:"public/"+page+":inline-script"});
 if(!menu.includes("/"+page)||!sw.includes('"/'+page+'"'))throw new Error("Page is missing from menu or offline shell: "+page);
}
const finePage=fs.readFileSync("public/vehicle-fines.html","utf8");
for(const domain of ["rahvar120.ir","service.rahvar120.ir","sakha.epolice.ir"])if(!finePage.includes(domain))throw new Error("Official traffic fine portal missing "+domain);

const workbench=fs.readFileSync("public/research-workbench.html","utf8");
const workbenchScript=[...workbench.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if(workbenchScript.length!==1)throw new Error("Research workbench must contain one inline script");
new vm.Script(workbenchScript[0][1],{filename:"public/research-workbench.html:inline-script"});
for(const section of ["lexicon","related","fiqh","usul","law","civilization","institutions","search","notes"])if(!workbench.includes('data-pane="'+section+'"'))throw new Error("Research workbench section missing: "+section);
const encyclopedia=fs.readFileSync("public/encyclopedia.html","utf8");
for(const title of ["لغت، ریشه و صرف و نحو","آیات مرتبط و موضوعات قرآنی","احکام و مسائل فقهی","اصول فقه و قواعد فقهی","حقوق اسلامی","تمدن، علم و هنر اسلامی","مراکز و مؤسسات علمی","جست‌وجوی یکپارچه","یادداشت و پرونده شخصی"]){
 const at=encyclopedia.indexOf("<h3>"+title+"</h3>");
 if(at<0||!encyclopedia.slice(at,at+1200).includes("/research-workbench.html"))throw new Error("Encyclopedia section is not linked: "+title);
}
const serverSource=fs.readFileSync("server.js","utf8");
if(!serverSource.includes('express.json({ limit: "18mb" })'))throw new Error("12 MB image request body limit missing");
if(!serverSource.includes("imageBytes.length > 12 * 1024 * 1024"))throw new Error("12 MB decoded image limit missing");
if((serverSource.match(/imageData.length > 17 \* 1024 \* 1024/g)||[]).length!==2)throw new Error("Both image endpoints must enforce 12 MB upload limit");
for(const page of ["translation.html","assistant.html"]){
 const source=fs.readFileSync("public/"+page,"utf8");
 if(!source.includes("file.size>12*1024*1024"))throw new Error(page+" does not enforce 12 MB client upload limit");
}
if(!sw.includes('"/research-workbench.html"')||!sw.includes("noor-shell-v104"))throw new Error("Research workbench offline shell cache missing");
console.log("Navigation features, reports API, live rerouting/guidance, road-safety overlay, and expanded city-code data validated.");

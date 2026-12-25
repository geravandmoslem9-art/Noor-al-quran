(function(){
"use strict";
const $=id=>document.getElementById(id);
const initialParams=new URLSearchParams(window.location.search);
const state={page:1,totalPages:0,total:0,query:"",book:["all","al-kafi","man-la-yahduruhu-al-faqih","tahdhib-al-ahkam","al-istibsar"].includes(initialParams.get("book"))?initialParams.get("book"):"all",category:"",imam:"",busy:false};
function text(value){return value===null||value===undefined?"":String(value)}
function flatten(value){if(value===null||value===undefined)return"";if(Array.isArray(value))return value.map(flatten).filter(Boolean).join(" ");if(typeof value==="object")return Object.values(value).map(flatten).filter(Boolean).join(" ");return String(value)}\nfunction displayValue(value){if(value===null||value===undefined)return"";if(typeof value==="string"||typeof value==="number")return String(value);if(Array.isArray(value))return value.map(displayValue).filter(Boolean).join("، ");if(typeof value==="object"){for(const key of ["fa","fa_ir","persian","farsi","title","name","text","ar","en"])if(value[key]){const result=displayValue(value[key]);if(result)return result}return Object.values(value).map(displayValue).filter(Boolean).join("، ")}return""}
function el(tag,cls,content){const node=document.createElement(tag);if(cls)node.className=cls;if(content!==undefined)node.textContent=content;return node}
function addTags(parent,values){const list=Array.isArray(values)?values:[];list.forEach(value=>{const label=typeof value==="string"?value:text(value?.name||value?.title||value?.topic);if(label.trim())parent.appendChild(el("span","tag",label))})}
function renderRecord(item,index){
 const card=el("article","record");
 const title=el("h3","",((state.page-1)*20+index+1).toLocaleString("fa-IR")+". "+text(item.sourceBook||"کتاب حدیثی"));
 card.appendChild(title);
 const meta=[item.author,item.volume?"جلد "+item.volume:"",item.localNumber?"شماره "+item.localNumber:"",item.globalIndex?"شناسه کل "+item.globalIndex:""].filter(Boolean).join(" • ");
 if(meta)card.appendChild(el("div","meta",meta));
 if(item.chapterTitle||item.chapterPath)card.appendChild(el("p","muted","باب: "+displayValue(item.chapterTitle||item.chapterPath)));
 const translationObject=item.translations&&typeof item.translations==="object"?item.translations:{};
 const entries=Object.entries(translationObject).filter(([key,value])=>key!=="fa_ai"&&flatten(value).trim());
 const persianEntries=entries.filter(([key])=>/^(fa|fa[-_](ir|per|persian)|persian|farsi)$/i.test(key));
 const otherEntries=entries.filter(([key])=>!persianEntries.some(([faKey])=>faKey===key));
 const aiTranslation=text(translationObject.fa_ai);
 if(persianEntries.length){
  const box=el("div","translation persian-primary");
  box.appendChild(el("strong","","متن فارسی روایت — ترجمه ثبت‌شده در منبع"));
  persianEntries.forEach(([key,value])=>box.appendChild(el("p","",flatten(value))));
  card.appendChild(box);
 }else if(aiTranslation.trim()){
  const aiBox=el("div","translation machine-translation");
  aiBox.appendChild(el("strong","","متن فارسی روایت — ترجمه کمکی هوش مصنوعی، بازبینی‌نشده"));
  const aiText=el("p","",aiTranslation);aiBox.appendChild(aiText);
  aiBox.appendChild(el("small","muted",text(item.machineTranslation?.notice||"این ترجمه ماشینی است و باید با متن عربی بازبینی شود.")));
  const refresh=el("button","secondary","بازترجمه روان فارسی");refresh.type="button";
  refresh.addEventListener("click",async()=>{
   refresh.disabled=true;refresh.textContent="در حال بازترجمه...";
   try{
    const response=await fetch("/api/hadith-library/translate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({bookId:item.sourceId,recordId:item.id})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||"بازترجمه انجام نشد.");
    aiText.textContent=text(data.translation?.text);refresh.remove();
   }catch(error){refresh.disabled=false;refresh.textContent="تلاش دوباره برای بازترجمه";$("status").textContent="بازترجمه انجام نشد: "+error.message}
  });
  aiBox.appendChild(refresh);card.appendChild(aiBox);
 }else{
  card.appendChild(el("p","muted","ترجمه فارسی این روایت هنوز در بانک ثبت نشده است."));
  const translateButton=el("button","secondary","تهیه ترجمه فارسی این روایت");
  translateButton.type="button";
  translateButton.addEventListener("click",async()=>{
   translateButton.disabled=true;translateButton.textContent="در حال تهیه ترجمه فارسی...";
   try{
    const response=await fetch("/api/hadith-library/translate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({bookId:item.sourceId,recordId:item.id})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||"ترجمه انجام نشد.");
    const result=data.translation||{};
    const aiBox=el("div","translation machine-translation");
    aiBox.appendChild(el("strong","","متن فارسی روایت — ترجمه کمکی هوش مصنوعی، بازبینی‌نشده"));
    aiBox.appendChild(el("p","",text(result.text)));
    aiBox.appendChild(el("small","muted",text(result.notice||"ترجمه ماشینی؛ نیازمند بازبینی.")));
    translateButton.replaceWith(aiBox);
   }catch(error){translateButton.disabled=false;translateButton.textContent="تلاش دوباره برای تهیه ترجمه";$("status").textContent="ترجمه انجام نشد: "+error.message}
  });
  card.appendChild(translateButton);
 }
 if(otherEntries.length){
  const otherBox=el("div","translation");
  otherBox.appendChild(el("strong","","ترجمه‌های غیرفارسی ثبت‌شده در منبع"));
  otherEntries.forEach(([key,value])=>otherBox.appendChild(el("p","",flatten(value))));
  card.appendChild(otherBox);
 }
 const arabicDetails=el("details","arabic-details");
 arabicDetails.appendChild(el("summary","","مشاهده متن عربی روایت"));
 arabicDetails.appendChild(el("p","arabic",text(item.arabicText)||"متن عربی در رکورد ثبت نشده است."));
 card.appendChild(arabicDetails);
 card.appendChild(el("p","chain muted","سلسله راویان: "+(text(item.narratorChain).trim()||"در داده منبع ثبت نشده است.")));
 const topics=el("div");addTags(topics,item.topics);addTags(topics,item.tags);if(topics.childNodes.length){card.appendChild(el("strong","","موضوعات و برچسب‌ها:"));card.appendChild(topics)}
 if(Array.isArray(item.relatedQuran)&&item.relatedQuran.length){card.appendChild(el("p","muted","آیات مرتبط ثبت‌شده: "+item.relatedQuran.map(x=>text(x.ref||x)).join("، ")))}
 const detailLink=el("a","","بازکردن پرونده اختصاصی این حدیث ←");detailLink.href="/hadith-record.html?"+new URLSearchParams({book:item.sourceId||"",id:item.id||""}).toString();detailLink.style.display="inline-block";detailLink.style.margin="8px 0";card.appendChild(detailLink);
 card.appendChild(el("p","muted","وضعیت پژوهشی: نیازمند مقابله با چاپ معتبر و ارزیابی مستقل سند."));
 if(item.sourceUrl){try{const url=new URL(item.sourceUrl);if(url.protocol==="https:"){const a=el("a","", "مشاهده منبع دیجیتال");a.href=url.href;a.target="_blank";a.rel="noopener noreferrer";card.appendChild(a)}}catch(_){}}
 return card;
}
async function loadCoverage(){
 const target=$("hadithCoverage");if(!target)return;
 try{
  const response=await fetch("/api/hadith-library/status",{cache:"no-store"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"وضعیت کتابخانه دریافت نشد.");
  target.replaceChildren();
  (data.catalog||[]).forEach(book=>{
   const box=el("div","status");box.appendChild(el("strong","",text(book.name)));
   box.appendChild(el("div","", "رکوردهای موجود: "+Number(book.actualRecords||0).toLocaleString("fa-IR")+" از "+Number(book.expectedRecords||0).toLocaleString("fa-IR")));
   const progress=el("div");progress.style.cssText="height:7px;background:#e4eadf;border-radius:10px;overflow:hidden;margin:7px 0";
   const bar=el("div");bar.style.cssText="height:100%;width:"+Math.max(0,Math.min(100,Number(book.progressPercent)||0))+"%;background:#28664c;border-radius:10px";progress.appendChild(bar);box.appendChild(progress);
   const label=book.status==="ready"?"دریافت آماده":book.status==="unavailable"?"دریافت ناموفق":book.status==="preparing"?"در حال آماده‌سازی":"در انتظار آماده‌سازی";
   box.appendChild(el("small","muted",label+" • "+Number(book.progressPercent||0).toLocaleString("fa-IR")+"٪"));
   if(book.error)box.appendChild(el("small","muted",text(book.error)));
   target.appendChild(box);
  });
  const note=el("p","muted","مجموع رکوردهای مورد انتظار: "+Number(data.expectedTotalRecords||0).toLocaleString("fa-IR")+" • کتاب‌های آماده: "+Number(data.completedBooksCount||0).toLocaleString("fa-IR")+" از ۴");
  note.style.gridColumn="1/-1";target.appendChild(note);
 }catch(error){target.textContent="وضعیت بانک‌ها فعلاً قابل دریافت نیست: "+error.message}
}

function setBusy(value){state.busy=value;$("search").disabled=value;$("previous").disabled=value||state.page<=1;$("next").disabled=value||state.page>=state.totalPages}
async function search(page){
 const q=$("query").value.trim();
 const ref=/^[0-9۰-۹٠-٩]+\s*[:：/]\s*[0-9۰-۹٠-٩]+$/.test(q);
 if(!q||(!ref&&q.length<2)){ $("status").textContent="حداقل دو نویسه یا نشانی آیه مانند ۲:۲۵۵ وارد کن.";return}
 state.query=q;state.book=$("book").value;state.page=page||1;setBusy(true);
 $("status").textContent="در حال جست‌وجو در متن کتاب‌ها...";
 $("results").replaceChildren();$("summary").textContent="";$("pagination").hidden=true;
 try{
  const params=new URLSearchParams({book:state.book,page:String(state.page),limit:"20"});
  if(ref)params.set("reference",q);else params.set("q",q);
  state.category=$("category").value;state.imam=$("imam").value.trim();
  if(state.category)params.set("category",state.category);
  if(state.imam)params.set("imam",state.imam);
  const response=await fetch("/api/hadith-library/search?"+params.toString(),{cache:"no-store"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"جست‌وجو ناموفق بود.");
  state.total=Number(data.total)||0;state.totalPages=Number(data.totalPages)||0;state.page=Number(data.page)||1;
  $("summary").textContent="تعداد نتایج: "+state.total.toLocaleString("fa-IR")+" • صفحه "+state.page.toLocaleString("fa-IR")+" از "+state.totalPages.toLocaleString("fa-IR");
  (data.records||[]).forEach((item,index)=>$("results").appendChild(renderRecord(item,index)));
  if(!(data.records||[]).length)$("results").appendChild(el("div","panel","در متن دیجیتال دریافت‌شده نتیجه‌ای پیدا نشد. نبود نتیجه، به معنی نبود روایت در همه منابع نیست."));
  $("status").textContent=data.note||"جست‌وجو انجام شد.";
  $("pagination").hidden=state.totalPages<=1;$("pageInfo").textContent="صفحه "+state.page.toLocaleString("fa-IR")+" از "+state.totalPages.toLocaleString("fa-IR");
 }catch(error){$("status").textContent="خطا: "+error.message}
 finally{setBusy(false)}
}
$("search").addEventListener("click",()=>search(1));
$("query").addEventListener("keydown",event=>{if(event.key==="Enter")search(1)});
$("book").addEventListener("change",()=>{if(state.query)search(1)});
$("category").addEventListener("change",()=>{if(state.query)search(1)});
$("imam").addEventListener("keydown",event=>{if(event.key==="Enter")search(1)});
$("previous").addEventListener("click",()=>{if(state.page>1)search(state.page-1)});
$("next").addEventListener("click",()=>{if(state.page<state.totalPages)search(state.page+1)});
$("book").value=state.book;
if(initialParams.get("q")){$("query").value=initialParams.get("q");}
loadCoverage();
if(initialParams.get("q"))search(1);
$("clear").addEventListener("click",()=>{$("query").value="";$("category").value="";$("imam").value="";$("results").replaceChildren();$("summary").textContent="";$("status").textContent="عبارت و فیلترهای جست‌وجو پاک شدند.";$("pagination").hidden=true;state.query="";state.category="";state.imam="";state.page=1;state.totalPages=0});
})();
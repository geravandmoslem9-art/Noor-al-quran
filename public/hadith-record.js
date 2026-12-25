(function(){
"use strict";
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const book=params.get("book")||"";
const id=params.get("id")||"";
function node(tag,cls,value){const n=document.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=String(value);return n}
function flatten(value){if(value===null||value===undefined)return"";if(Array.isArray(value))return value.map(flatten).filter(Boolean).join(" ");if(typeof value==="object")return Object.values(value).map(flatten).filter(Boolean).join(" ");return String(value)}
function displayValue(value){if(value===null||value===undefined)return"";if(typeof value==="string"||typeof value==="number")return String(value);if(Array.isArray(value))return value.map(displayValue).filter(Boolean).join("، ");if(typeof value==="object"){for(const key of ["fa","fa_ir","persian","farsi","title","name","text","ar","en"])if(value[key]){const result=displayValue(value[key]);if(result)return result}return Object.values(value).map(displayValue).filter(Boolean).join("، ")}return""}
function getPersianTranslations(value){if(!value||typeof value!=="object")return[];return Object.entries(value).filter(([key,item])=>/^(fa|fa[-_](ir|per|persian)|persian|farsi)$/i.test(key)&&flatten(item).trim()).map(([key,item])=>({key,text:flatten(item).trim()}))}
function addCopy(parent,label,value){const b=node("button","secondary",label);b.type="button";b.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(value);b.textContent="کپی شد ✓";setTimeout(()=>b.textContent=label,1600)}catch(_){b.textContent="کپی در این مرورگر در دسترس نیست"}});parent.appendChild(b)}
function tags(parent,values){(Array.isArray(values)?values:[]).forEach(v=>{const t=typeof v==="string"?v:flatten(v?.name||v?.title||v?.topic);if(t)parent.appendChild(node("span","tag",t))})}
async function load(){
 if(!book||!id){$("status").textContent="نشانی پرونده ناقص است. از صفحه جست‌وجوی کتابخانه وارد یک روایت شو.";return}
 try{
  const response=await fetch("/api/hadith-library/record?"+new URLSearchParams({book,id}),{cache:"no-store"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"دریافت روایت ناموفق بود.");
  const r=data.record;document.title="حدیث "+(r.localNumber||r.id)+" | نورالقرآن";
  $("status").textContent=data.note||"متن روایت دریافت شد.";
  const root=$("record"),head=node("section","panel");
  head.appendChild(node("h2","",r.sourceBook||"کتاب حدیثی"));
  head.appendChild(node("div","meta",[r.author,r.volume?"جلد "+r.volume:"",r.localNumber?"شماره "+r.localNumber:"",r.globalIndex?"شناسه کل "+r.globalIndex:""].filter(Boolean).join(" • ")));
  if(r.chapterTitle||r.chapterPath)head.appendChild(node("p","muted","باب: "+displayValue(r.chapterTitle||r.chapterPath)));
  if(r.path)head.appendChild(node("p","muted","نشانی در منبع: "+r.path));
  const actions=node("div","actions");addCopy(actions,"کپی پیوند پرونده",location.href);head.appendChild(actions);root.appendChild(head);
  const faEntries=getPersianTranslations(r.translations);const fa=faEntries.map(entry=>entry.text).join("\n\n");const ai=flatten(r.translations?.fa_ai);
  if(fa){const p=node("section","panel");p.appendChild(node("h2","","ترجمه فارسی ثبت‌شده در منبع"));faEntries.forEach(entry=>{p.appendChild(node("div","translation",entry.text))});addCopy(p,"کپی ترجمه فارسی",fa);root.appendChild(p)}
  else if(ai){const p=node("section","panel");p.appendChild(node("h2","","ترجمه کمکی هوش مصنوعی — بازبینی‌نشده"));p.appendChild(node("div","translation machine",ai));p.appendChild(node("p","muted",r.machineTranslation?.notice||"ترجمه ماشینی است و نیازمند بازبینی علمی است."));addCopy(p,"کپی ترجمه کمکی",ai);root.appendChild(p)}
  else{
   const p=node("section","panel");p.appendChild(node("h2","","ترجمه فارسی"));p.appendChild(node("p","muted","ترجمه فارسی ثبت‌شده‌ای برای این روایت در بانک پیدا نشد."));const b=node("button","","درخواست ترجمه کمکی هوش مصنوعی");b.addEventListener("click",async()=>{b.disabled=true;b.textContent="در حال ترجمه...";try{const x=await fetch("/api/hadith-library/translate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({bookId:book,recordId:id})});const d=await x.json();if(!x.ok)throw new Error(d.error||"ترجمه انجام نشد");p.appendChild(node("div","translation machine",d.translation?.text||"ترجمه خالی است."));p.appendChild(node("p","muted",d.translation?.notice||"ترجمه ماشینی و بازبینی‌نشده است."));b.remove()}catch(e){b.disabled=false;b.textContent="تلاش دوباره برای ترجمه";$("status").textContent=e.message}});p.appendChild(b);root.appendChild(p)
  }
  const ar=node("section","panel");ar.appendChild(node("h2","","متن عربی روایت"));ar.appendChild(node("div","arabic",r.arabicText||"متن عربی ثبت نشده است."));addCopy(ar,"کپی متن عربی",r.arabicText||"");root.appendChild(ar);
  const chain=node("section","panel");chain.appendChild(node("h2","","سلسله راویان"));chain.appendChild(node("div","chain",r.narratorChain||"در داده منبع ثبت نشده است."));root.appendChild(chain);
  const rel=node("section","panel");rel.appendChild(node("h2","","پیوندها و اطلاعات پژوهشی"));
  if(r.relatedQuran?.length){rel.appendChild(node("strong","","آیات مرتبط ثبت‌شده"));const list=node("div");r.relatedQuran.forEach(x=>{const ref=x.ref||x;const a=node("a",""," "+ref+" ");if(/^\d{1,3}[:/]\d{1,3}$/.test(String(ref)))a.href="/?reference="+encodeURIComponent(String(ref).replace("/",":"));list.appendChild(a)});rel.appendChild(list)}
  if(r.topics?.length||r.tags?.length){rel.appendChild(node("strong","","موضوعات و برچسب‌ها"));const list=node("div");tags(list,r.topics);tags(list,r.tags);rel.appendChild(list)}
  if(r.gradings?.length){rel.appendChild(node("strong","","ارزیابی‌های مندرج در منبع"));rel.appendChild(node("p","",flatten(r.gradings)))}
  rel.appendChild(node("p","muted","وضعیت بررسی مستقل سند: نیازمند بررسی. "+(r.attribution||"")));
  if(r.sourceUrl){try{const u=new URL(r.sourceUrl);if(u.protocol==="https:"){const a=node("a","","مشاهده موضع روایت در منبع دیجیتال");a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";rel.appendChild(a)}}catch(_){}}
  root.appendChild(rel);
 }catch(error){$("status").textContent="خطا در دریافت پرونده: "+error.message}
}
load();
})();
(function(){
"use strict";
const processed=new WeakSet();
function hasForeignScript(value){
 const t=String(value||"").trim();if(t.length<8)return false;
 const lang=(this?.getAttribute?.("lang")||"").toLowerCase();
 if(lang && /^(fa|fas|per|prs)(-|$)/.test(lang))return false;
 if(lang && !/^(fa|fas|per|prs)(-|$)/.test(lang) && !/^(und|zxx)$/.test(lang))return true;
 const persian=(t.match(/[پچژگکی]/g)||[]).length;
 const arabic=(t.match(/[ء-ي]/g)||[]).length;
 if(arabic>=12 && persian<=Math.max(1,Math.floor(arabic*0.06)))return true;
 return /[\u0400-\u04FF\u0370-\u03FF\u0590-\u05FF\u0900-\u097F\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(t);
}
function hasNearbyPersianTranslation(el){
 const candidates=[];
 if(el.parentElement)candidates.push(...Array.from(el.parentElement.children));
 if(el.parentElement?.parentElement)candidates.push(...Array.from(el.parentElement.parentElement.children));
 for(const candidate of candidates){
  if(candidate===el||candidate.contains(el)||candidate.closest("[data-translation-widget]"))continue;
  const text=String(candidate.innerText||candidate.textContent||"").trim();
  const persianLetters=(text.match(/[پچژگکی]/g)||[]).length;
  if(text.length>=24 && persianLetters>=2)return true;
  if(candidate.matches(".persian-primary,.verse-translation,[lang='fa'],[lang^='fa-']"))return true;
 }
 const scope=el.closest(".verse-result,.record,.verse-card,.tafsir-verse-card");
 if(scope){
  const text=String(scope.innerText||"");
  if(/ترجمه فارسی|ترجمه آیه|متن فارسی روایت/.test(text))return true;
 }
 return false;
}
function addWidget(el){
 if(!el||processed.has(el)||el.closest("[data-translation-widget]"))return;
 if(hasNearbyPersianTranslation(el))return;
 const original=(el.innerText||el.textContent||"").trim();
 if(!hasForeignScript.call(el,original)||original.length>12000)return;
 processed.add(el);
 const wrap=document.createElement("div");wrap.dataset.translationWidget="true";wrap.style.cssText="margin:8px 0;display:block";
 const button=document.createElement("button");button.type="button";button.className="secondary";button.textContent="ترجمه هوشمند فارسی";
 button.style.cssText="font:inherit;border:1px solid #d5e2d4;border-radius:9px;padding:7px 12px;background:#e8efe7;color:#174b37;cursor:pointer";
 const result=document.createElement("div");result.hidden=true;result.dir="rtl";result.lang="fa";result.style.cssText="white-space:pre-wrap;line-height:2.2;background:#fff8e8;border:1px solid #ead9a8;border-radius:10px;padding:12px;margin-top:8px";
 const note=document.createElement("small");note.textContent="ترجمه کمکی هوش مصنوعی — بازبینی‌نشده";note.style.cssText="display:block;color:#78663d;margin-bottom:5px";
 button.addEventListener("click",async()=>{
  if(button.dataset.loaded==="true"){result.hidden=!result.hidden;button.textContent=result.hidden?"نمایش ترجمه فارسی":"بستن ترجمه";return}
  button.disabled=true;button.textContent="در حال ترجمه کامل متن...";
  try{
   const response=await fetch("/api/translate/text",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:original,sourceLanguage:el.getAttribute("lang")||"auto",targetLanguage:"Persian"})});
   const data=await response.json();if(!response.ok)throw new Error(data.error||"ترجمه انجام نشد.");
   result.replaceChildren(note,document.createTextNode(data.translation||"ترجمه‌ای دریافت نشد."));
   const notice=document.createElement("small");notice.textContent=data.notice||"ترجمه ماشینی؛ نیازمند بازبینی.";notice.style.cssText="display:block;color:#78663d;margin-top:8px";result.appendChild(notice);
   result.hidden=false;button.dataset.loaded="true";button.textContent="بستن ترجمه";
  }catch(error){button.textContent="تلاش دوباره برای ترجمه";const msg=document.createElement("small");msg.textContent=error.message;msg.style.cssText="display:block;color:#a33;margin-top:5px";result.replaceChildren(msg);result.hidden=false}
  finally{button.disabled=false}
 });
 wrap.append(button,result);el.insertAdjacentElement("afterend",wrap);
}
function scan(root){
 if(!root||root.nodeType!==1&&root.nodeType!==9)return;
 const selector='[lang]:not([lang="fa"]):not([lang^="fa-"]),.arabic,.arabic-text,.verse-arabic,.tafsir-arabic,[data-translate-text]';
 if(root.matches?.(selector))addWidget(root);
 root.querySelectorAll?.(selector).forEach(addWidget);
 // Arabic-only leaf paragraphs and headings in tafsir, source excerpts and narration cards.
 root.querySelectorAll?.("p,li,blockquote,span,div").forEach(el=>{
  if(el.children.length===0 && /[ء-ي]/.test(el.textContent||""))addWidget(el);
 });
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",()=>scan(document));else scan(document);
const observer=new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(node.nodeType===1)scan(node)})));
observer.observe(document.documentElement,{childList:true,subtree:true});
})();
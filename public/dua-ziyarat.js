(()=>{
const entries=[
{n:"دعای طلب رزق و گشایش روزی",k:"دعا",c:"رزق و گشایش",t:"رزق روزی برکت کسب درآمد فقر بدهی گشایش",d:"مدخل موضوعی برای دعاهای درخواست روزی حلال، برکت در معاش و گشایش اقتصادی.",s:"صحیفه سجادیه، دعاهای مربوط به طلب حاجت و منابع ادعیه معتبر"},
{n:"دعای طلب باران (نماز استسقاء و دعای باران)",k:"دعا",c:"طبیعت و نیازهای عمومی",t:"باران خشکسالی کم آبی استسقاء آب رحمت",d:"دعا و آداب درخواست باران و نماز استسقاء؛ احکام و کیفیت نماز باید از رساله مرجع تقلید نیز بررسی شود.",s:"کتب دعا و منابع فقهی باب نماز استسقاء"},
{n:"دعای سلامتی و عافیت",k:"دعا",c:"سلامتی و آرامش",t:"سلامتی عافیت بیماری شفا تندرستی",d:"دعاهای درخواست عافیت، سلامت و پناه‌بردن به خداوند.",s:"صحیفه سجادیه و منابع ادعیه"},
{n:"دعای فرج",k:"دعا",c:"امام زمان (عج)",t:"فرج ظهور امام زمان تعجیل گشایش",d:"دعا برای فرج و تعجیل در ظهور حضرت ولی‌عصر (عج).",s:"مفاتیح الجنان و منابع معتبر ادعیه"},
{n:"دعای عهد",k:"دعا",c:"امام زمان (عج)",t:"عهد صبح امام زمان بیعت ظهور",d:"دعای تجدید عهد و پیمان با امام زمان (عج).",s:"مفاتیح الجنان"},
{n:"دعای توسل",k:"دعا",c:"توسل و حاجت",t:"توسل چهارده معصوم حاجت شفاعت",d:"دعای توسل و درخواست توجه و شفاعت از پیامبر و اهل‌بیت (ع).",s:"مفاتیح الجنان؛ درباره سند و نقل‌های دعا باید به پژوهش‌های مربوط مراجعه کرد."},
{n:"دعای کمیل",k:"دعا",c:"مناجات و آمرزش",t:"کمیل آمرزش توبه شب جمعه مناجات",d:"مناجات مشهور منسوب به تعلیم امیرالمؤمنین علی (ع)، مشهور به دعای کمیل.",s:"مفاتیح الجنان و منابع دعایی"},
{n:"دعای ندبه",k:"دعا",c:"امام زمان (عج)",t:"ندبه جمعه انتظار اهل بیت",d:"مناجات و اظهار شوق و اندوه در فراق امام عصر (عج).",s:"مفاتیح الجنان"},
{n:"دعای جوشن کبیر",k:"دعا",c:"مناجات و آمرزش",t:"جوشن کبیر اسماء الهی شب قدر",d:"دعای بلند مشتمل بر نام‌ها و صفات الهی که در اعمال شب‌های قدر خوانده می‌شود.",s:"مفاتیح الجنان"},
{n:"دعای مجیر",k:"دعا",c:"مناجات و آمرزش",t:"مجیر آمرزش گناهان ایام البیض",d:"دعایی برای طلب پناه و آمرزش؛ در منابع اعمال ماه رمضان آمده است.",s:"مفاتیح الجنان"},
{n:"دعای ابوحمزه ثمالی",k:"دعا",c:"مناجات و آمرزش",t:"ابوحمزه سحر رمضان توبه",d:"مناجات سحرهای ماه رمضان منقول از امام سجاد (ع).",s:"مصباح المتهجد و مفاتیح الجنان"},
{n:"دعای مکارم الاخلاق",k:"دعا",c:"اخلاق و خودسازی",t:"مکارم الاخلاق اخلاق تربیت فضیلت صحیفه",d:"دعای بیستم صحیفه سجادیه درباره تعالی اخلاق و اصلاح رفتار.",s:"صحیفه سجادیه، دعای ۲۰"},
{n:"دعای والدین",k:"دعا",c:"خانواده و والدین",t:"پدر مادر والدین آمرزش رحمت خانواده",d:"دعا برای پدر و مادر؛ از جمله دعای ۲۴ صحیفه سجادیه.",s:"صحیفه سجادیه، دعای ۲۴"},
{n:"دعای دفع بلا و حوادث",k:"دعا",c:"حفاظت و امنیت",t:"دفع بلا حادثه خطر امنیت پناه",d:"مدخل گردآورنده دعاهای پناه‌جویی و درخواست حفظ و امنیت؛ متن هر دعا باید با مأخذ مستقل ثبت شود.",s:"صحیفه سجادیه و کتب ادعیه"},
{n:"دعای هنگام گرفتاری و اندوه",k:"دعا",c:"آرامش و گشایش",t:"غم اندوه گرفتاری اضطراب سختی فرج",d:"دعاهای رفع اندوه، صبر و درخواست گشایش در دشواری‌ها.",s:"صحیفه سجادیه و منابع ادعیه"},
{n:"زیارت عاشورا",k:"زیارت",c:"زیارت امام حسین (ع)",t:"عاشورا کربلا امام حسین محرم",d:"زیارت مشهور امام حسین (ع) با مضامین سلام، تولی و تبری.",s:"مفاتیح الجنان و کامل الزیارات"},
{n:"زیارت وارث",k:"زیارت",c:"زیارت امام حسین (ع)",t:"وارث امام حسین کربلا",d:"زیارت امام حسین (ع) با اشاره به میراث پیامبران الهی.",s:"مفاتیح الجنان"},
{n:"زیارت امین‌الله",k:"زیارت",c:"زیارت اهل‌بیت (ع)",t:"امین الله امام علی امام رضا امام سجاد",d:"زیارت امین‌الله؛ از زیارت‌های مشهور و قابل قرائت در زیارت قبور امامان.",s:"مفاتیح الجنان؛ نقل آن در منابع زیارتی"},
{n:"زیارت جامعه کبیره",k:"زیارت",c:"شناخت جایگاه اهل‌بیت (ع)",t:"جامعه کبیره امام هادی معرفت اهل بیت",d:"زیارت جامع برای بیان معارف و جایگاه اهل‌بیت (ع)، منقول از امام هادی (ع).",s:"منابع حدیثی و زیارتی؛ از جمله من لا یحضره الفقیه"},
{n:"زیارت آل‌یاسین",k:"زیارت",c:"زیارت امام زمان (عج)",t:"آل یاسین امام زمان سلام ظهور",d:"زیارت و سلام به حضرت ولی‌عصر (عج).",s:"مفاتیح الجنان"},
{n:"زیارت ناحیه مقدسه",k:"زیارت",c:"زیارت امام حسین (ع)",t:"ناحیه مقدسه امام حسین کربلا عاشورا",d:"زیارت منسوب به ناحیه مقدسه درباره مصائب و شهادت امام حسین (ع).",s:"منابع زیارتی؛ درباره انتساب و نسخه‌ها باید بررسی سندی جداگانه انجام شود."},
{n:"زیارت امام رضا (ع)",k:"زیارت",c:"زیارت امام رضا (ع)",t:"امام رضا مشهد حرم ثامن الحجج",d:"زیارت مخصوص امام علی بن موسی الرضا (ع) و آداب زیارت حرم رضوی.",s:"عیون اخبار الرضا و مفاتیح الجنان"},
{n:"زیارت حضرت فاطمه زهرا (س)",k:"زیارت",c:"زیارت اهل‌بیت (ع)",t:"فاطمه زهرا حضرت زهرا بانوی دو عالم",d:"زیارت‌نامه‌ها و سلام‌های نقل‌شده برای حضرت فاطمه زهرا (س).",s:"مفاتیح الجنان و منابع زیارتی"},
{n:"زیارت امام حسین در روز اربعین",k:"زیارت",c:"زیارت امام حسین (ع)",t:"اربعین جابر کربلا بیستم صفر",d:"زیارت اربعین و جایگاه آن در سنت زیارت امام حسین (ع).",s:"مفاتیح الجنان"}
,{n:"دعای سمات",k:"دعا",c:"دعاهای هفتگی",t:"سمات جمعه دعای شب جمعه",d:"دعای سمات از دعاهای مشهور عصر جمعه.",s:"مفاتیح الجنان"},
{n:"دعای صباح",k:"دعا",c:"دعاهای روزانه",t:"صباح صبح امیرالمؤمنین علی",d:"دعای صباح منسوب به امیرالمؤمنین علی (ع).",s:"مفاتیح الجنان"},
{n:"دعای افتتاح",k:"دعا",c:"ماه رمضان",t:"افتتاح رمضان شب های ماه رمضان",d:"دعای شبانه ماه مبارک رمضان.",s:"مفاتیح الجنان"},
{n:"مناجات شعبانیه",k:"دعا",c:"ماه شعبان",t:"شعبانیه مناجات ماه شعبان",d:"مناجات مشهور ماه شعبان.",s:"مفاتیح الجنان"},
{n:"دعای سحر (اللهم انی اسئلک من بهائک)",k:"دعا",c:"ماه رمضان",t:"سحر بها رمضان اسماء الهی",d:"دعای سحر ماه رمضان.",s:"مفاتیح الجنان"},
{n:"دعای مشلول",k:"دعا",c:"حاجت و توسل",t:"مشول مشلول حاجت",d:"دعای مشلول از دعاهای مشهور نقل‌شده در مفاتیح.",s:"مفاتیح الجنان"},
{n:"دعای جوشن صغیر",k:"دعا",c:"مناجات و آمرزش",t:"جوشن صغیر دفع دشمن",d:"دعای جوشن صغیر.",s:"مفاتیح الجنان"},
{n:"دعای عشرات",k:"دعا",c:"دعاهای روزانه",t:"عشرات صبح شام",d:"دعای عشرات از تعقیبات و اذکار مشهور.",s:"مفاتیح الجنان"},
{n:"دعای عدیله",k:"دعا",c:"اعتقادات",t:"عدیله ایمان تلقین احتضار",d:"دعای عدیله که در برخی مجموعه‌های ادعیه آمده است.",s:"مفاتیح الجنان"},
{n:"دعای یستشیر",k:"دعا",c:"دعاهای روزانه",t:"یستشیر امیرالمومنین",d:"دعای یستشیر منسوب به پیامبر (ص) و نقل‌شده در منابع دعا.",s:"مفاتیح الجنان"},
{n:"دعای علقمه",k:"دعا",c:"زیارت امام حسین (ع)",t:"علقمه صفوان پس از عاشورا",d:"دعای پس از زیارت عاشورا، مشهور به دعای علقمه.",s:"مفاتیح الجنان"},
{n:"دعای زمان غیبت",k:"دعا",c:"امام زمان (عج)",t:"غیبت انتظار امام زمان",d:"دعاهای نقل‌شده برای دوران غیبت امام عصر (عج).",s:"مفاتیح الجنان"},
{n:"مناجات التائبین",k:"دعا",c:"مناجات پانزده‌گانه",t:"التائبین توبه آمرزش",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الشاکین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الشاکین شکایت نفس",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الخائفین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الخائفین خوف خشیت",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الراجین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الراجین امید رحمت",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الراغبین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الراغبین اشتیاق",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الشاکرین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الشاکرین شکر",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات المطیعین لله",k:"دعا",c:"مناجات پانزده‌گانه",t:"المطیعین لله اطاعت",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات المریدین",k:"دعا",c:"مناجات پانزده‌گانه",t:"المریدین اراده خدا",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات المحبین",k:"دعا",c:"مناجات پانزده‌گانه",t:"المحبین محبت عشق الهی",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات المتوسلین",k:"دعا",c:"مناجات پانزده‌گانه",t:"المتوسلین توسل",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات المفتقرین",k:"دعا",c:"مناجات پانزده‌گانه",t:"المفتقرین فقر نیاز",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات العارفین",k:"دعا",c:"مناجات پانزده‌گانه",t:"العارفین معرفت",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الذاکرین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الذاکرین ذکر",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات المعتصمین",k:"دعا",c:"مناجات پانزده‌گانه",t:"المعتصمین پناه",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"مناجات الزاهدین",k:"دعا",c:"مناجات پانزده‌گانه",t:"الزاهدین زهد دنیا",d:"از مناجات‌های پانزده‌گانه امام سجاد (ع).",s:"صحیفه سجادیه"},
{n:"زیارت رجبیه",k:"زیارت",c:"زیارات مناسبتی",t:"رجب ماه رجب زیارت",d:"زیارت رجبیه از زیارات نقل‌شده برای ماه رجب.",s:"مفاتیح الجنان"},
{n:"زیارت حضرت ابوالفضل العباس (ع)",k:"زیارت",c:"زیارت کربلا",t:"عباس ابوالفضل قمر بنی هاشم کربلا",d:"زیارت حضرت ابوالفضل العباس (ع).",s:"مفاتیح الجنان"},
{n:"زیارت جامعه ائمة المؤمنین",k:"زیارت",c:"زیارات جامع",t:"جامعه ائمه مؤمنین",d:"زیارت جامع ائمه مؤمنین.",s:"مفاتیح الجنان"},
{n:"زیارت امامان در روزهای هفته",k:"زیارت",c:"زیارات هفتگی",t:"روزهای هفته شنبه یکشنبه دوشنبه سه شنبه چهارشنبه پنجشنبه جمعه",d:"زیارات مخصوص روزهای هفته برای پیامبر و ائمه (ع).",s:"مفاتیح الجنان"}
];
const cats=["همه","رزق و گشایش","طبیعت و نیازهای عمومی","سلامتی و آرامش","امام زمان (عج)","توسل و حاجت","مناجات و آمرزش","اخلاق و خودسازی","خانواده و والدین","حفاظت و امنیت","زیارت امام حسین (ع)","زیارت اهل‌بیت (ع)","شناخت جایگاه اهل‌بیت (ع)","زیارت امام رضا (ع)"];
let active="همه";
const $=id=>document.getElementById(id);
function draw(){
 const q=$("q").value.trim(),kind=$("kind").value;
 const normalizeSearch=v=>String(v||"").normalize("NFC").toLocaleLowerCase("fa").replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g,"").replace(/[ۀة]/g,"ه").replace(/[\u200c\u200f\u200e]/g," ").replace(/\s+/g," ").trim();
 const needle=normalizeSearch(q);
 const found=entries.filter(x=>(kind==="all"||x.k===kind)&&(active==="همه"||x.c===active)&&(!needle||normalizeSearch([x.n,x.k,x.c,x.t,x.d,x.s,x.searchText].join(" ")).includes(needle)));
 $("results").replaceChildren();
 found.forEach(x=>{
  const card=document.createElement("article");card.className="item";
  const h=document.createElement("h3");h.textContent=(x.k==="دعا"?"🤲 ":"🌹 ")+x.n;card.appendChild(h);
  const tag=document.createElement("span");tag.className="tag";tag.textContent=x.k+" • "+x.c;card.appendChild(tag);
  const d=document.createElement("p");d.textContent=x.d;card.appendChild(d);
  if(x.searchSnippet){const match=document.createElement("p");match.className="muted";match.textContent="بخش متن منطبق با جست‌وجو: "+x.searchSnippet;card.appendChild(match);}
  const src=document.createElement("p");src.className="muted";src.textContent="مأخذ پیشنهادی برای پیگیری: "+x.s;card.appendChild(src);
  const actions=document.createElement("div");actions.className="actions";
  const slug=({"دعای کمیل":"kumayl","دعای توسل":"tawassul","دعای ندبه":"nudba","دعای سمات":"simat","دعای عهد":"ahd","دعای صباح":"sabah","دعای فرج":"faraj","زیارت عاشورا":"ashura","زیارت وارث":"warith","زیارت امین‌الله":"aminallah","زیارت جامعه کبیره":"jamia","زیارت آل‌یاسین":"alyasin","زیارت رجبیه":"rajabiyya","زیارت حضرت فاطمه زهرا (س)":"fatima","زیارت حضرت ابوالفضل العباس (ع)":"abbas","مناجات شعبانیه":"shabaniyya","دعای افتتاح":"iftitah","دعای ابوحمزه ثمالی":"abuhamza","دعای جوشن کبیر":"jawshan","دعای مشلول":"mashlul","دعای جوشن صغیر":"jawshansaghir","دعای مجیر":"mujir","دعای سحر (اللهم انی اسئلک من بهائک)":"sahar","مناجات التائبین":"taibin","مناجات الشاکین":"shakin","مناجات الخائفین":"khaifin","مناجات الراجین":"rajin","مناجات الراغبین":"raghibin","مناجات الشاکرین":"shakirin","مناجات المطیعین لله":"mutiin","مناجات المریدین":"muridin","مناجات المحبین":"muhibbin","مناجات المتوسلین":"mutawassilin","مناجات المفتقرین":"muftaqirin","مناجات العارفین":"arifin","مناجات الذاکرین":"dhakirin","مناجات المعتصمین":"mutasimin","مناجات الزاهدین":"zahidin"})[x.n];
  const a=document.createElement("a");a.href=slug?"https://azzahra.ca/mafatih/"+slug+"?az_site_lang=en":"https://azzahra.ca/mafatih?az_site_lang=en";a.target="_blank";a.rel="noopener noreferrer";a.textContent=slug?"متن کامل عربی و منبع":"فهرست متن‌های کامل عربی";actions.appendChild(a);
  const b=document.createElement("a");b.href="https://commons.wikimedia.org/wiki/File:%DA%A9%D8%AA%D8%A7%D8%A8_%D9%85%D9%81%D8%A7%D8%AA%DB%8C%D8%AD_%D8%A7%D9%84%D8%AC%D9%86%D8%A7%D9%86.pdf";b.target="_blank";b.rel="noopener noreferrer";b.textContent="مفاتیح فارسی (PDF)";actions.appendChild(b);
  card.appendChild(actions);
  const fullTextButton=document.createElement("button");fullTextButton.type="button";fullTextButton.className="fulltext-button";fullTextButton.textContent="📖 نمایش متن عربی و ترجمه فارسی";
  fullTextButton.addEventListener("click",async()=>{
    fullTextButton.disabled=true;fullTextButton.textContent="در حال دریافت متن کامل…";
    try{
      let article=x.href?{href:x.href,title:x.catalogTitle||x.n}:null;
      if(!article){
        const aliases={
          "دعای فرج":["دعای فرج"],
          "دعای عهد":["دعای عهد"],
          "دعای توسل":["دعای توسل"],
          "دعای کمیل":["دعای کمیل"],
          "دعای ندبه":["دعای ندبه"],
          "دعای جوشن کبیر":["دعای جوشن کبیر"],
          "دعای مجیر":["دعای مجیر"],
          "دعای سمات":["دعای سمات"],
          "دعای صباح":["دعای صباح"],
          "دعای افتتاح":["دعای افتتاح"],
          "مناجات شعبانیه":["مناجات ائمه (ع) در ماه شعبان و مناجات شعبانیه","مناجات شعبانیه"],
          "دعای سحر (اللهم انی اسئلک من بهائک)":["دعای سحر معروف","دعای سحر"],
          "دعای مشلول":["دعای مشلول"],
          "دعای جوشن صغیر":["دعای جوشن صغیر"],
          "دعای عشرات":["دعای عشرات"],
          "دعای عدیله":["دعای عدیله"],
          "دعای یستشیر":["دعای یستشیر"],
          "دعای علقمه":["دعای صفوان معروف به دعای علقمه"],
          "دعای ابوحمزه ثمالی":["ابوحمزه ثمالی"],
          "زیارت عاشورا":["متن زیارت عاشورای معروفه","هفتم:زیارت عاشورا"],
          "زیارت امین‌الله":["زیارت دوم ( امین الله)","امین الله"],
          "زیارت جامعه کبیره":["زیارت جامعه کبیره"],
          "زیارت امام حسین در روز اربعین":["روز اربعین","هشتم:زیارت اربعین","زیارت اربعین"],
          "زیارت امام رضا (ع)":["کیفیت زیارت امام رضا(ع)","فضیلت زیارت امام رضا(ع)"],
        };
        const normalize=v=>String(v||"").normalize("NFC").replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g,"").replace(/[ۀة]/g,"ه").replace(/[\u200c\u200f\u200e]/g," ").replace(/\s+/g," ").trim();
        const wanted=(aliases[x.n]||[x.catalogTitle||x.n]).map(normalize);
        const catalogResponse=await fetch("/api/duas/catalog?limit=1500",{cache:"no-store"});
        const catalog=await catalogResponse.json();
        if(!catalogResponse.ok)throw new Error(catalog.error||"بانک مفاتیح در دسترس نیست.");
        const candidates=catalog.articles||[];
        for(const alias of wanted){
          article=candidates.find(a=>normalize(a.title)===alias)||candidates.find(a=>normalize(a.title).includes(alias));
          if(article)break;
        }
      }
      if(!article)throw new Error("این مدخل در نسخه دیجیتال فعلی مفاتیح متن کاملِ قابل‌بازیابی ندارد. این پیام به معنی نبود آن در همه چاپ‌ها یا منابع دعا نیست.");
      const detailResponse=await fetch("/api/duas/article?href="+encodeURIComponent(article.href),{cache:"no-store"});
      const detail=await detailResponse.json();
      if(!detailResponse.ok)throw new Error(detail.error||"متن کامل دریافت نشد.");
      const reader=$("duaReader"),body=$("duaReaderContent");
      $("duaReaderTitle").textContent=detail.title||x.n;
      $("duaReaderMeta").textContent=(detail.chapter||"مفاتیح‌الجنان")+" • "+(detail.section||"")+" • "+(detail.translator||"ترجمه فارسی");
      body.replaceChildren();
      (detail.items||[]).forEach((item,index)=>{
        const value=String(item.content||"").trim();if(!value)return;
        const type=String(item.type||"");
        if(type==="Translate"){
          const label=document.createElement("div");label.className="muted";label.textContent="ترجمه فارسی";
          const block=document.createElement("div");block.className="dua-reader-block translation";block.lang="fa";block.dir="rtl";block.textContent=value;
          body.append(label,block);
          return;
        }
        if(type==="AboutText"){
          const block=document.createElement("div");block.className="dua-reader-block instruction";block.lang="fa";block.dir="rtl";block.textContent=value;
          body.appendChild(block);
          return;
        }
        if(type==="Text"){
          // Always render the source-language text. Previously it was silently skipped
          // whenever a Persian Translate block followed it in the source data.
          const label=document.createElement("div");label.className="muted";label.textContent="متن عربی";
          const block=document.createElement("div");block.className="dua-reader-block arabic";block.lang="ar";block.dir="rtl";block.textContent=value;
          body.append(label,block);
          const next=(detail.items||[]).slice(index+1).find(part=>(part.type==="Text"||part.type==="Translate")&&String(part.content||"").trim());
          if(next?.type!=="Translate"){
            const aiButton=document.createElement("button");aiButton.type="button";aiButton.className="fulltext-button";aiButton.textContent="ترجمه هوشمند فارسی برای این بخش";
            aiButton.addEventListener("click",async()=>{
              aiButton.disabled=true;aiButton.textContent="در حال ترجمه…";
              try{
                const response=await fetch("/api/translate/text",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:value,sourceLanguage:"Arabic",targetLanguage:"Persian"})});
                const result=await response.json();if(!response.ok)throw new Error(result.error||"ترجمه هوشمند در دسترس نیست.");
                const translated=document.createElement("div");translated.className="dua-reader-block translation";translated.lang="fa";translated.dir="rtl";translated.textContent=result.translation;
                const note=document.createElement("p");note.className="muted";note.textContent=(result.notice||"ترجمه کمکی هوش مصنوعی؛ بازبینی‌نشده.")+(result.cached?" • از حافظه ترجمه":"");
                aiButton.after(translated,note);aiButton.remove();
              }catch(error){alert(error.message);aiButton.disabled=false;aiButton.textContent="تلاش دوباره برای ترجمه هوشمند"}
            });
            body.appendChild(aiButton);
          }
        }
      });
      $("duaReaderNotice").textContent=detail.notice+" • "+detail.source;
      reader.hidden=false;reader.scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){alert(error.message)}
    finally{fullTextButton.disabled=false;fullTextButton.textContent="📖 نمایش متن کامل عربی و ترجمه فارسی"}
  });
  card.appendChild(fullTextButton);$("results").appendChild(card);
 });
 $("status").textContent=found.length.toLocaleString("fa-IR")+" مدخل از "+entries.length.toLocaleString("fa-IR")+" مدخل";
 if(!found.length){const e=document.createElement("div");e.className="empty";e.textContent="موردی پیدا نشد؛ عبارت دیگری را جست‌وجو کن."; $("results").appendChild(e)}
}
const filters=$("filters");
["همه",...new Set(entries.map(x=>x.c))].forEach(c=>{const b=document.createElement("button");b.type="button";b.className="chip";b.textContent=c;b.setAttribute("aria-pressed",String(c===active));b.addEventListener("click",()=>{active=c;filters.querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z.textContent===active)));draw()});filters.appendChild(b)});
async function loadMafatihCatalog(){
 try{
  const response=await fetch("/api/duas/catalog?limit=1500",{cache:"no-store"});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"بانک مفاتیح دریافت نشد");
  // Keep the entire Arabic/Persian corpus available for offline reading after the first successful online load.
  fetch("/api/duas/offline-corpus",{cache:"force-cache"}).then(async offlineResponse=>{
   if(!offlineResponse.ok)throw new Error("offline corpus unavailable");
   const offlineBundle=await offlineResponse.json();
   $("status").textContent+=" • نسخه آفلاین "+Number(offlineBundle.total||0).toLocaleString("fa-IR")+" متن کامل نیز ذخیره شد.";
  }).catch(error=>console.warn("Mafatih offline cache could not be prepared:",error.message));
  const normalize=v=>String(v||"").normalize("NFC").toLocaleLowerCase("fa").replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g,"").replace(/[\u200c\u200f\u200e]/g," ").replace(/\s+/g," ").trim();
  const catalogKey=article=>[article.title,article.section,article.chapter].map(normalize).join("|");
  const titleCounts=new Map();
  (data.articles||[]).forEach(article=>{const key=normalize(article.title);titleCounts.set(key,(titleCounts.get(key)||0)+1);});
  const knownCatalog=new Map(entries.filter(item=>item.catalogKey).map(item=>[item.catalogKey,item]));
  const plainByName=new Map(entries.filter(item=>!item.catalogKey).map(item=>[normalize(item.n),item]));
  const usedNames=new Set();
  let added=0,linked=0;
  (data.articles||[]).forEach(article=>{
   const name=String(article.title||"").trim();if(!name)return;
   const nameKey=normalize(name),key=catalogKey(article);
   if(knownCatalog.has(key))return;
   let existing=!usedNames.has(nameKey)?plainByName.get(nameKey):null;
   if(existing&&!existing.href){
    existing.href=article.href;existing.catalogKey=key;existing.catalogTitle=name;existing.c="مفاتیح‌الجنان (متن کامل)";existing.t=name+" "+article.section+" "+article.chapter;existing.d="متن کامل عربی و ترجمه فارسی از بانک دیجیتال مفاتیح‌الجنان؛ برای مشاهده روی دکمه متن کامل بزن.";existing.s="مفاتیح‌الجنان؛ ترجمه فارسی مندرج در منبع: استاد حسین انصاریان";existing.searchText="";existing.searchSnippet="";
    knownCatalog.set(key,existing);usedNames.add(nameKey);linked++;return;
   }
   const displayName=(titleCounts.get(nameKey)||0)>1?name+" — "+String(article.section||"").trim():name;
   const isZiyarat=/زیارت|زيارة/i.test(name+" "+article.section);
   const item={n:displayName,catalogTitle:name,catalogKey:key,k:isZiyarat?"زیارت":"دعا",c:"مفاتیح‌الجنان (متن کامل)",t:name+" "+article.section+" "+article.chapter,d:"متن کامل عربی و ترجمه فارسی از بانک دیجیتال مفاتیح‌الجنان؛ برای مشاهده روی دکمه متن کامل بزن.",s:"مفاتیح‌الجنان؛ ترجمه فارسی مندرج در منبع: استاد حسین انصاریان",href:article.href};
   entries.push(item);knownCatalog.set(key,item);usedNames.add(nameKey);added++;
  });
  if(added){
   const chip=document.createElement("button");chip.type="button";chip.className="chip";chip.textContent="مفاتیح‌الجنان (متن کامل)";chip.setAttribute("aria-pressed","false");
   chip.addEventListener("click",()=>{active=chip.textContent;filters.querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z.textContent===active)));draw()});
   filters.appendChild(chip);
   draw();
   $("status").textContent="بانک مفاتیح‌الجنان بارگذاری شد؛ "+data.total.toLocaleString("fa-IR")+" مدخل کامل در دسترس است، "+added.toLocaleString("fa-IR")+" مدخل تازه و "+linked.toLocaleString("fa-IR")+" مدخل قبلی به متن کامل متصل شد.";
  }else if(linked){$("status").textContent="بانک مفاتیح‌الجنان بارگذاری شد؛ "+data.total.toLocaleString("fa-IR")+" مدخل کامل در دسترس است و "+linked.toLocaleString("fa-IR")+" مدخل به متن اصلی متصل شد.";}
 }catch(error){console.warn("Mafatih catalog unavailable:",error.message)}
}
let mafatihSearchTimer=null,mafatihSearchSequence=0;
function searchMafatihText(){
 clearTimeout(mafatihSearchTimer);
 const query=$("q").value.trim(),sequence=++mafatihSearchSequence;
 if(query.length<2){entries.forEach(item=>{item.searchText="";item.searchSnippet="";});draw();return;}
 mafatihSearchTimer=setTimeout(async()=>{
  try{
   const response=await fetch("/api/duas/catalog?q="+encodeURIComponent(query)+"&limit=1500",{cache:"no-store"});
   const data=await response.json();if(!response.ok)throw new Error(data.error||"جست‌وجوی متن مفاتیح انجام نشد.");
   if(sequence!==mafatihSearchSequence)return;
   entries.forEach(item=>{item.searchText="";item.searchSnippet="";});
   const normalize=v=>String(v||"").replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[\u064B-\u065F\u0670\u06D6-\u06EDـ]/g,"").replace(/\s+/g," ").trim();
   const catalogKey=article=>[article.title,article.section,article.chapter].map(normalize).join("|");
   const titleCounts=new Map();(data.articles||[]).forEach(article=>{const key=normalize(article.title);titleCounts.set(key,(titleCounts.get(key)||0)+1);});
   const knownCatalog=new Map(entries.filter(item=>item.catalogKey).map(item=>[item.catalogKey,item]));
   const plainByName=new Map(entries.filter(item=>!item.catalogKey).map(item=>[normalize(item.n),item]));
   const usedNames=new Set();
   (data.articles||[]).forEach(article=>{
    const name=String(article.title||"").trim();if(!name)return;
    const nameKey=normalize(name),key=catalogKey(article);let item=knownCatalog.get(key);
    if(!item&&!usedNames.has(nameKey)){
     item=plainByName.get(nameKey);
     if(item&&!item.href){item.href=article.href;item.catalogKey=key;item.catalogTitle=name;item.c="مفاتیح‌الجنان (متن کامل)";item.t=name+" "+article.section+" "+article.chapter;item.d="متن کامل عربی و ترجمه فارسی از بانک دیجیتال مفاتیح‌الجنان؛ برای مشاهده روی دکمه متن کامل بزن.";item.s="مفاتیح‌الجنان؛ ترجمه فارسی مندرج در منبع: استاد حسین انصاریان";}
    }
    if(!item){
     const displayName=(titleCounts.get(nameKey)||0)>1?name+" — "+String(article.section||"").trim():name;
     item={n:displayName,catalogTitle:name,catalogKey:key,k:/زیارت|زيارة/i.test(name+" "+article.section)?"زیارت":"دعا",c:"مفاتیح‌الجنان (متن کامل)",t:name+" "+article.section+" "+article.chapter,d:"این مدخل در متن کامل مفاتیح‌الجنان با عبارت جست‌وجوشده تطبیق دارد.",s:"مفاتیح‌الجنان؛ ترجمه فارسی مندرج در منبع: استاد حسین انصاریان"};
     entries.push(item);knownCatalog.set(key,item);
    }
    usedNames.add(nameKey);item.href=article.href;item.searchText=query;item.searchSnippet=article.searchSnippet||"";
   });
   draw();
   $("status").textContent=(data.total||0).toLocaleString("fa-IR")+" نتیجه در متن عربی، ترجمه فارسی و عنوان‌های مفاتیح‌الجنان پیدا شد.";
  }catch(error){if(sequence===mafatihSearchSequence){$("status").textContent=error.message;draw();}}
 },320);
}
$("q").addEventListener("input",()=>{draw();searchMafatihText();});
$("kind").addEventListener("change",draw);
$("clear").addEventListener("click",()=>{$("q").value="";$("kind").value="all";active="همه";filters.querySelectorAll("button").forEach(z=>z.setAttribute("aria-pressed",String(z.textContent===active)));searchMafatihText();draw();$("q").focus()});
$("closeDuaReader").addEventListener("click",()=>{$("duaReader").hidden=true});
draw();
loadMafatihCatalog();
})();

(function () {
  "use strict";
  function init() {
    const surahSelect=document.getElementById("audioSurahSelect");
    const reciterSelect=document.getElementById("audioReciterSelect");
    const playButton=document.getElementById("audioLibraryPlay");
    const pauseButton=document.getElementById("audioLibraryPause");
    const stopButton=document.getElementById("audioLibraryStop");
    const status=document.getElementById("audioLibraryStatus");
    const player=document.getElementById("audioLibraryPlayer");
    if(!surahSelect||!reciterSelect||!playButton||!pauseButton||!stopButton||!status||!player)return;

    const surahs=[
      ["الفاتحة",7],["البقرة",286],["آل‌عمران",200],["نساء",176],["مائده",120],["انعام",165],["اعراف",206],["انفال",75],["توبه",129],["یونس",109],
      ["هود",123],["یوسف",111],["رعد",43],["ابراهیم",52],["حجر",99],["نحل",128],["اسراء",111],["کهف",110],["مریم",98],["طه",135],
      ["انبیاء",112],["حج",78],["مؤمنون",118],["نور",64],["فرقان",77],["شعراء",227],["نمل",93],["قصص",88],["عنکبوت",69],["روم",60],
      ["لقمان",34],["سجده",30],["احزاب",73],["سبأ",54],["فاطر",45],["یس",83],["صافات",182],["ص",88],["زمر",75],["غافر",85],
      ["فصلت",54],["شوری",53],["زخرف",89],["دخان",59],["جاثیه",37],["احقاف",35],["محمد",38],["فتح",29],["حجرات",18],["ق",45],
      ["ذاریات",60],["طور",49],["نجم",62],["قمر",55],["الرحمن",78],["واقعه",96],["حدید",29],["مجادله",22],["حشر",24],["ممتحنه",13],
      ["صف",14],["جمعه",11],["منافقون",11],["تغابن",18],["طلاق",12],["تحریم",12],["ملک",30],["قلم",52],["حاقه",52],["معارج",44],
      ["نوح",28],["جن",28],["مزمل",20],["مدثر",56],["قیامت",40],["انسان",31],["مرسلات",50],["نبأ",40],["نازعات",46],["عبس",42],
      ["تکویر",29],["انفطار",19],["مطففین",36],["انشقاق",25],["بروج",22],["طارق",17],["اعلی",19],["غاشیه",26],["فجر",30],["بلد",20],
      ["شمس",15],["لیل",21],["ضحی",11],["شرح",8],["تین",8],["علق",19],["قدر",5],["بینه",8],["زلزال",8],["عادیات",11],
      ["قارعه",11],["تکاثر",8],["عصر",3],["همزه",9],["فیل",5],["قریش",4],["ماعون",7],["کوثر",3],["کافرون",6],["نصر",3],
      ["مسد",5],["اخلاص",4],["فلق",5],["ناس",6]
    ];
    const toFa=n=>Number(n).toLocaleString("fa-IR");
    if(!surahSelect.options.length)surahs.forEach((s,i)=>{const o=document.createElement("option");o.value=String(i+1);o.textContent=toFa(i+1)+" ـ سوره "+s[0];surahSelect.appendChild(o);});
    let currentSurah=1,currentAyah=1,globalAyah=1,candidates=[],candidateIndex=0,sequence=false,requestToken=0;
    const offsets=[0];for(let i=0;i<surahs.length;i++)offsets.push(offsets[i]+surahs[i][1]);
    function say(t){status.textContent=t;}
    function urls(){
      const file=String(currentSurah).padStart(3,"0")+String(currentAyah).padStart(3,"0")+".mp3";
      if(reciterSelect.value==="parhizgar")return [
        "https://huggingface.co/datasets/maqra-project/parhizgar-48kbps/resolve/main/"+file,
        "https://everyayah.com/data/Parhizgar_48kbps/"+file
      ];
      return [
        "https://huggingface.co/datasets/maqra-project/abdul-basit-murattal-192kbps/resolve/main/"+file,
        "https://cdn.islamic.network/quran/audio/192/ar.abdulbasitmurattal/"+globalAyah+".mp3",
        "https://everyayah.com/data/Abdul_Basit_Murattal_192kbps/"+file
      ];
    }
    function playCandidate(token){
      if(token!==requestToken)return;
      if(candidateIndex>=candidates.length){sequence=false;say("فایل این آیه از منابع فعلی دریافت نشد. اتصال اینترنت را بررسی کن و دوباره بزن.");return;}
      player.src=candidates[candidateIndex];player.load();
      const p=player.play();
      if(p&&typeof p.catch==="function")p.catch(()=>{if(token!==requestToken)return;candidateIndex++;playCandidate(token);});
      say("در حال آماده‌سازی سوره "+surahs[currentSurah-1][0]+"، آیه "+toFa(currentAyah)+"…");
    }
    function playAyah(){
      if(currentAyah>surahs[currentSurah-1][1]){sequence=false;say("ترتیل سوره "+surahs[currentSurah-1][0]+" به پایان رسید.");playButton.textContent="▶ پخش دوباره";return;}
      globalAyah=offsets[currentSurah-1]+currentAyah;
      candidates=urls();candidateIndex=0;requestToken++;playCandidate(requestToken);
    }
    playButton.addEventListener("click",()=>{
      if(player.paused&&player.src&&player.currentTime>0){player.play().then(()=>{sequence=true;say("پخش ادامه یافت.");}).catch(()=>say("پخش انجام نشد؛ دوباره تلاش کن."));return;}
      currentSurah=Number(surahSelect.value)||1;currentAyah=1;sequence=true;playButton.textContent="▶ پخش سوره";playAyah();
    });
    pauseButton.addEventListener("click",()=>{
      if(!player.src){say("ابتدا سوره و قاری را انتخاب و پخش را شروع کن.");return;}
      if(player.paused){player.play().then(()=>{sequence=true;say("پخش ادامه یافت.");}).catch(()=>say("امکان ادامه پخش نیست."));}
      else{player.pause();say("پخش مکث شد.");}
    });
    stopButton.addEventListener("click",()=>{sequence=false;requestToken++;player.pause();player.removeAttribute("src");player.load();currentAyah=1;playButton.textContent="▶ پخش سوره";say("پخش متوقف شد.");});
    player.addEventListener("ended",()=>{if(!sequence)return;currentAyah++;playAyah();});
    player.addEventListener("error",()=>{if(!sequence)return;candidateIndex++;playCandidate(requestToken);});
    surahSelect.addEventListener("change",()=>{if(sequence){sequence=false;requestToken++;player.pause();player.removeAttribute("src");player.load();}say("سوره "+surahs[Number(surahSelect.value)-1][0]+" انتخاب شد. برای شروع، پخش سوره را بزن.");});
    reciterSelect.addEventListener("change",()=>{if(sequence){sequence=false;requestToken++;player.pause();player.removeAttribute("src");player.load();}say("قاری انتخاب شد. برای شروع پخش را بزن.");});
    say("۱۱۴ سوره آماده انتخاب است. قاری را انتخاب کن و «پخش سوره» را بزن. پخش به اینترنت نیاز دارد.");
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();
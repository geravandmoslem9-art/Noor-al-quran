package ir.nooralquran.app;

import android.app.Activity;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.text.Normalizer;
import java.util.Locale;
import java.util.concurrent.*;

public class MainActivity extends Activity {
    private static final String API="https://noor-al-quran.sakooapps.ir";
    private static final int GREEN=Color.rgb(19,63,48), GOLD=Color.rgb(190,157,91), PAPER=Color.rgb(247,246,239), INK=Color.rgb(34,54,44);
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private JSONArray surahs=new JSONArray(); private JSONObject[] chapters=new JSONObject[115]; private JSONObject asbabBank=new JSONObject(), hadithBank=new JSONObject(); private String[] translations=new String[6237];
    private LinearLayout root,body; private String currentTab="home",researchKind="hadith"; private boolean chapterOpen=false;
    private EditText researchInput,questionInput,verseInput; private TextView resultView;

    @Override public void onCreate(Bundle state){super.onCreate(state);getWindow().setStatusBarColor(GREEN);getWindow().setNavigationBarColor(GREEN);loadQuranAssets();showHome();}
    private void loadQuranAssets(){try{surahs=new JSONArray(readAsset("quran/surah.json"));for(int i=1;i<=114;i++)chapters[i]=new JSONObject(readAsset("quran/surah_"+i+".json"));asbabBank=new JSONObject(readAsset("research/asbab.json"));hadithBank=new JSONObject(readAsset("research/hadith.json"));loadPersianTranslation();}catch(Exception e){Toast.makeText(this,"برخی داده‌های آفلاین در بسته برنامه موجود نیست: "+e.getMessage(),Toast.LENGTH_LONG).show();}}
    private String readAsset(String path)throws Exception{InputStream in=getAssets().open(path);ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1)out.write(b,0,n);in.close();return out.toString("UTF-8");}
    private void loadPersianTranslation(){try{String raw=readAsset("translation/fa.fooladvand.txt");String[] lines=raw.split("\\r?\\n");int n=Math.min(6236,lines.length);for(int i=1;i<=n;i++)translations[i]=lines[i-1].trim();if(n!=6236)throw new Exception("تعداد آیات ترجمه "+n+" است، نه ۶۲۳۶");}catch(Exception e){Toast.makeText(this,"ترجمه فارسی در این نسخه کامل بارگذاری نشد: "+e.getMessage(),Toast.LENGTH_LONG).show();}}
    private int globalAyahIndex(int surah,int ayah){int index=ayah;for(int i=1;i<surah;i++)index+=chapters[i]==null?0:chapters[i].optInt("count");return index;}
    private int dp(int x){return (int)(x*getResources().getDisplayMetrics().density+.5f);}
    private GradientDrawable shape(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;}
    private TextView text(String s,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);t.setGravity(Gravity.RIGHT);t.setTextDirection(View.TEXT_DIRECTION_RTL);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);t.setLineSpacing(dp(4),1f);return t;}
    private void shell(String subtitle){root=new LinearLayout(this);root.setOrientation(1);root.setBackgroundColor(PAPER);setContentView(root);LinearLayout h=new LinearLayout(this);h.setOrientation(1);h.setPadding(dp(20),dp(17),dp(20),dp(16));h.setBackgroundColor(GREEN);h.addView(text("☪  نورالقرآن",22,Color.WHITE,true));h.addView(text(subtitle,12,Color.rgb(219,231,218),false));root.addView(h);if(chapterOpen){TextView back=text("‹  بازگشت به فهرست سوره‌ها",13,Color.WHITE,true);back.setPadding(dp(20),dp(8),dp(20),dp(10));back.setOnClickListener(v->showSurahList());root.addView(back);}ScrollView sc=new ScrollView(this);sc.setFillViewport(true);body=new LinearLayout(this);body.setOrientation(1);body.setPadding(dp(16),dp(16),dp(16),dp(20));sc.addView(body);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));LinearLayout nav=new LinearLayout(this);nav.setBackgroundColor(Color.WHITE);String[][] items={{"خانه","home"},{"قرآن","quran"},{"جست‌وجو","search"},{"پژوهش","research"},{"دستیار","ai"}};for(String[] it:items){String key=it[1];TextView t=text(it[0],12,key.equals(currentTab)?GREEN:Color.GRAY,true);t.setGravity(Gravity.CENTER);t.setPadding(dp(7),dp(14),dp(7),dp(14));t.setOnClickListener(v->navigate(key));nav.addView(t,new LinearLayout.LayoutParams(0,-2,1));}root.addView(nav);}
    private void navigate(String k){currentTab=k;if(k.equals("home"))showHome();else if(k.equals("quran"))showSurahList();else if(k.equals("search"))showSearch();else if(k.equals("research"))showResearch();else showAssistant();}
    private void heading(String s){TextView t=text(s,19,INK,true);t.setPadding(0,dp(8),0,dp(10));body.addView(t);}
    private void paragraph(String s){TextView t=text(s,14,INK,false);t.setPadding(0,dp(5),0,dp(9));body.addView(t);}
    private TextView action(String s,Runnable r){TextView t=text(s,14,Color.WHITE,true);t.setGravity(Gravity.CENTER);t.setPadding(dp(14),dp(12),dp(14),dp(12));t.setBackground(shape(GREEN,12));t.setOnClickListener(v->r.run());return t;}
    private void card(View v){LinearLayout c=new LinearLayout(this);c.setPadding(dp(14),dp(12),dp(14),dp(12));c.setBackground(shape(Color.WHITE,15));c.setElevation(dp(2));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);body.addView(c,p);c.addView(v);}
    private EditText field(String hint){EditText e=new EditText(this);e.setTextSize(15);e.setHint(hint);e.setTextDirection(View.TEXT_DIRECTION_RTL);e.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL);e.setPadding(dp(12),dp(8),dp(12),dp(8));e.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);body.addView(e,p);return e;}
    private void showHome(){currentTab="home";shell("دانشنامه پژوهشی قرآن کریم • نسخه بومی اندروید");TextView hero=text("قرآن کریم؛ همراه همیشگی شما",23,GREEN,true);body.addView(hero);paragraph("متن عربی کامل قرآن در خود برنامه قرار می‌گیرد؛ مطالعه و جست‌وجوی آیات بدون اینترنت انجام می‌شود.");card(action("📖  مطالعه قرآن کریم",()->navigate("quran")));card(action("⌕  جست‌وجوی آیات در کل قرآن",()->navigate("search")));card(action("📚  پژوهش، روایات و تفاسیر",()->navigate("research")));card(action("✦  دستیار هوشمند قرآنی",()->navigate("ai")));paragraph("متن قرآن آفلاین است. بانک‌های پژوهشی و دستیار هوشمند در این مرحله از سرور دریافت می‌شوند؛ نتایج قبلی روی دستگاه ذخیره می‌شوند.");}
    private String surahName(int n){try{return surahs.getJSONObject(n-1).optString("titleAr","سوره "+n);}catch(Exception e){return "سوره "+n;}}
    private void showSurahList(){currentTab="quran";chapterOpen=false;shell("۱۱۴ سوره • متن عربی آفلاین");heading("فهرست سوره‌ها");EditText filter=field("نام سوره را جست‌وجو کنید…");LinearLayout list=new LinearLayout(this);list.setOrientation(1);body.addView(list);Runnable fill=()->{list.removeAllViews();String q=normalize(filter.getText().toString());for(int i=1;i<=114;i++){final int no=i;String name=surahName(i);if(!q.isEmpty()&&!normalize(name).contains(q)&&!String.valueOf(i).equals(q))continue;TextView row=text(String.format(Locale.US,"%03d   %s                         %d آیه",i,name,chapters[i]==null?0:chapters[i].optInt("count")),16,INK,true);row.setPadding(dp(12),dp(14),dp(12),dp(14));row.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);list.addView(row,p);row.setOnClickListener(v->showChapter(no));}};filter.addTextChangedListener(new android.text.TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){}public void onTextChanged(CharSequence s,int st,int before,int count){fill.run();}public void afterTextChanged(android.text.Editable e){}});fill.run();}
    private void showChapter(int n){currentTab="quran";chapterOpen=true;shell("سوره "+surahName(n)+" • مطالعه آفلاین");heading("سوره "+surahName(n));JSONObject ch=chapters[n];if(ch==null){paragraph("داده این سوره در بسته فعلی موجود نیست.");return;}JSONObject verses=ch.optJSONObject("verse");if(verses==null)return;if(n!=1&&n!=9){TextView bas=text("بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",23,GOLD,true);bas.setGravity(Gravity.CENTER);body.addView(bas);}for(int a=1;a<=ch.optInt("count");a++){final int ayahNo=a;String ar=verses.optString("verse_"+a,"");if(ar.isEmpty())continue;LinearLayout box=new LinearLayout(this);box.setOrientation(1);box.setPadding(dp(14),dp(14),dp(14),dp(14));box.setBackground(shape(Color.WHITE,14));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(9);body.addView(box,p);box.addView(text("﴿ "+a+" ﴾",12,GOLD,true));TextView verse=text(ar,24,INK,false);verse.setGravity(Gravity.CENTER);verse.setPadding(0,dp(8),0,dp(10));box.addView(verse);String fa=translations[globalAyahIndex(n,a)];if(fa!=null&&!fa.isEmpty()){TextView translation=text(fa,16,Color.rgb(83,91,78),false);translation.setPadding(0,dp(4),0,dp(10));box.addView(translation);}TextView link=text("پرونده پژوهشی این آیه  •  "+n+":"+a,12,GREEN,true);box.addView(link);link.setOnClickListener(v->showResearchWithReference(n+":"+ayahNo));}}
    private String normalize(String s){return Normalizer.normalize(s==null?"":s,Normalizer.Form.NFD).replaceAll("[\\u064B-\\u065F\\u0670\\u0640]","").replace('ي','ی').replace('ك','ک').replace('ة','ه').replaceAll("\\s+","");}
    private void showSearch(){currentTab="search";shell("جست‌وجوی کاملاً آفلاین در متن قرآن");heading("جست‌وجو در متن عربی و ترجمه فارسی قرآن");EditText q=field("واژه یا عبارت فارسی یا عربی را وارد کنید…");TextView count=text("نتایج در دستگاه شما جست‌وجو می‌شوند.",13,INK,false);body.addView(count);LinearLayout results=new LinearLayout(this);results.setOrientation(1);body.addView(results);body.addView(action("جست‌وجو",()->{String term=normalize(q.getText().toString());results.removeAllViews();if(term.length()<2){count.setText("حداقل دو حرف وارد کنید.");return;}int found=0;outer:for(int s=1;s<=114;s++){JSONObject ch=chapters[s];if(ch==null)continue;JSONObject vv=ch.optJSONObject("verse");if(vv==null)continue;for(int a=1;a<=ch.optInt("count");a++){String v=vv.optString("verse_"+a,"");String fa=translations[globalAyahIndex(s,a)];if(normalize(v).contains(term)||(fa!=null&&normalize(fa).contains(term))){final int sn=s;TextView item=text(surahName(s)+" • آیه "+a+"\n"+v+"\n\n"+(fa==null?"":fa),16,INK,false);item.setPadding(dp(12),dp(12),dp(12),dp(12));item.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);results.addView(item,p);item.setOnClickListener(x->showChapter(sn));found++;if(found>=100)break outer;}}}count.setText(found==0?"نتیجه‌ای در متن قرآن پیدا نشد.":found+" نتیجه (حداکثر ۱۰۰ مورد نمایش داده شد).");}));}
    private void showResearch(){showResearchWithReference("");}
    private void showResearchWithReference(String ref){currentTab="research";shell("روایات • شأن نزول • مفسران • تفاسیر");heading("نوع پژوهش را انتخاب کنید");LinearLayout choices=new LinearLayout(this);body.addView(choices);String[][] opts={{"روایات","hadith"},{"شأن نزول","asbab"},{"مفسران","scholars"},{"تفسیر آیه","tafsir"}};for(String[] o:opts){TextView b=text(o[0],12,GREEN,true);b.setGravity(Gravity.CENTER);b.setPadding(dp(7),dp(10),dp(7),dp(10));b.setBackground(shape(Color.WHITE,10));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,-2,1);p.setMargins(dp(2),0,dp(2),dp(8));choices.addView(b,p);b.setOnClickListener(v->{researchKind=o[1];showResearchWithReference(researchInput==null?ref:researchInput.getText().toString());});}paragraph("برای روایات و مفسران نام سوره یا نشانی آیه را وارد کنید. شأن نزول و تفسیر آیه با نشانی دقیق آیه جست‌وجو می‌شوند.");researchInput=field("نام سوره یا نشانی آیه؛ مانند کوثر یا 4:159");if(ref!=null&&!ref.isEmpty())researchInput.setText(ref);resultView=text("نتایج پژوهش پس از بازیابی اینجا نمایش داده می‌شود.",14,INK,false);resultView.setPadding(dp(12),dp(12),dp(12),dp(12));resultView.setBackground(shape(Color.WHITE,12));body.addView(resultView);body.addView(action("بازیابی اطلاعات",()->runResearch()));}
    private void runResearch(){String ref=researchInput.getText().toString().trim();if(ref.isEmpty()){resultView.setText("نام سوره یا نشانی آیه را وارد کنید.");return;}if(researchKind.equals("hadith")||researchKind.equals("asbab")){showLocalResearch(ref);return;}if(researchKind.equals("tafsir")){showOfflineTafsir(ref);return;}JSONObject p=new JSONObject();try{p.put("type",researchKind);p.put("reference",ref);p.put("question","گزارش‌های مستند و منابع ثبت‌شده را نمایش بده.");}catch(Exception ignored){}request("POST","/api/research",p.toString(),"research|"+researchKind+"|"+ref);}
    private void showLocalResearch(String ref){
        StringBuilder out=new StringBuilder();String normalized=normalize(ref.replaceFirst("^سوره\\s*",""));
        int sn=0,ayah=0;java.util.regex.Matcher m=java.util.regex.Pattern.compile("^(\\d+):(\\d+)$").matcher(ref);
        if(m.matches()){sn=Integer.parseInt(m.group(1));ayah=Integer.parseInt(m.group(2));}
        if(sn==0){JSONArray ss=asbabBank.optJSONArray("surahs");if(ss!=null)for(int i=0;i<ss.length();i++){JSONObject s=ss.optJSONObject(i);if(s!=null&&normalize(s.optString("name")).equals(normalized)){sn=s.optInt("number");break;}}}
        if(sn<1||sn>114){resultView.setText("نام سوره در بانک محلی شناخته نشد. نام رایج فارسی سوره یا نشانی آیه مانند 2:189 را وارد کنید.");return;}
        if(researchKind.equals("asbab")){
            if(ayah<1){resultView.setText("برای بازیابی شأن نزول، نشانی دقیق آیه را وارد کنید؛ مانند 2:189.");return;}
            JSONArray ss=asbabBank.optJSONArray("surahs");JSONObject surah=null;if(ss!=null)for(int i=0;i<ss.length();i++){JSONObject s=ss.optJSONObject(i);if(s!=null&&s.optInt("number")==sn){surah=s;break;}}
            JSONArray reports=surah==null?new JSONArray():surah.optJSONArray("reports");int count=0;
            if(reports!=null)for(int i=0;i<reports.length();i++){JSONObject r=reports.optJSONObject(i);String vr=r==null?"":r.optString("verse");java.util.regex.Matcher vm=java.util.regex.Pattern.compile("^(\\d+):(\\d+)(?:-(\\d+))?").matcher(vr);if(vm.find()&&Integer.parseInt(vm.group(1))==sn){int first=Integer.parseInt(vm.group(2)),last=vm.group(3)==null?first:Integer.parseInt(vm.group(3));if(ayah>=first&&ayah<=last){count++;out.append(count).append(") ").append(r.optString("summary")).append("\\nمنبع: ").append(r.optString("source","ثبت نشده")).append("\\nارزیابی: ").append(r.optString("reliability","نیازمند بررسی")).append("\\nدامنه: ").append(r.optString("scope","مشخص نشده")).append("\\n\\n");}}}
            if(count==0)out.append("در بانک فعلی نورالقرآن گزارشی برای این آیه ثبت نشده است. این موضوع به معنی نبود شأن نزول در همه منابع نیست. وضعیت بررسی سوره: ").append(surah==null?"نامشخص":surah.optString("status","نامشخص"));
        }else{
            JSONArray records=hadithBank.optJSONArray("records");int count=0;
            if(records!=null)for(int i=0;i<records.length();i++){JSONObject r=records.optJSONObject(i);if(r==null)continue;String vr=r.optString("verse");java.util.regex.Matcher vm=java.util.regex.Pattern.compile("^(\\d+):(\\d+)(?:-(\\d+))?").matcher(vr);if(!vm.find()||Integer.parseInt(vm.group(1))!=sn)continue;int first=Integer.parseInt(vm.group(2)),last=vm.group(3)==null?first:Integer.parseInt(vm.group(3));if(ayah>0&&(ayah<first||ayah>last))continue;count++;out.append(count).append(") ").append(r.optString("summary")).append("\\nامام/انتساب: ").append(r.optString("imam","ثبت نشده")).append("\\nمنبع: ").append(r.optString("sourceBook","نامشخص")).append("؛ ").append(r.optString("sourceLocator","نشانی ثبت نشده")).append("\\nراویان: ").append(r.optString("narratorChain","ثبت نشده")).append("\\nوضعیت سند: ").append(r.optString("chainStatus","بررسی نشده")).append("\\nیادداشت: ").append(r.optString("researchNote","")).append("\\n\\n");}
            if(count==0)out.append("در بانک روایات فعلی برای این سوره/آیه رکوردی ثبت نشده است؛ این به معنی نبود روایت در منابع نیست.");
            else out.append("\\nتوجه: رکوردهای این بانک نیازمند بررسی سندی‌اند؛ نقل در منبع به‌تنهایی به معنی صحت سند نیست.");
        }
        resultView.setText(out.length()==0?"داده‌ای ثبت نشده است.":out.toString());
    }
    private void showOfflineTafsir(String ref){
        String digits=ref.replace('۰','0').replace('۱','1').replace('۲','2').replace('۳','3').replace('۴','4').replace('۵','5').replace('۶','6').replace('۷','7').replace('۸','8').replace('۹','9').replace('٠','0').replace('١','1').replace('٢','2').replace('٣','3').replace('٤','4').replace('٥','5').replace('٦','6').replace('٧','7').replace('٨','8').replace('٩','9');
        java.util.regex.Matcher m=java.util.regex.Pattern.compile("^(\\d{1,3})\\s*[:：/]\\s*(\\d{1,3})$").matcher(digits);
        if(!m.matches()){resultView.setText("برای تفسیر آفلاین، نشانی دقیق آیه را وارد کنید؛ مانند 2:255.");return;}
        int surah=Integer.parseInt(m.group(1)), ayah=Integer.parseInt(m.group(2));
        if(surah<1||surah>114||ayah<1||chapters[surah]==null||ayah>chapters[surah].optInt("count")){resultView.setText("نشانی آیه معتبر نیست.");return;}
        StringBuilder out=new StringBuilder();
        String[] keys={"mizan","nemuneh","noor"};
        String[] titles={"تفسیر المیزان","تفسیر نمونه","تفسیر نور"};
        String[] authors={"علامه سید محمدحسین طباطبایی؛ ترجمه فارسی سید محمدباقر موسوی همدانی","آیت‌الله ناصر مکارم شیرازی و همکاران","حجت‌الاسلام محسن قرائتی"};
        String[] columns={"content","content","content_fa"};
        int found=0;
        for(int i=0;i<keys.length;i++){
            String folder="tafsir/"+keys[i];
            SQLiteDatabase db=null;
            try{
                String[] files=getAssets().list(folder);
                if(files==null)continue;
                for(String file:files){
                    if(!file.toLowerCase(Locale.ROOT).endsWith(".db"))continue;
                    File targetDir=new File(getFilesDir(),"tafsir/"+keys[i]);
                    if(!targetDir.exists())targetDir.mkdirs();
                    File target=new File(targetDir,file);
                    if(!target.exists()||target.length()==0){
                        try(InputStream in=getAssets().open(folder+"/"+file);FileOutputStream os=new FileOutputStream(target)){
                            byte[] buffer=new byte[16384];int n;while((n=in.read(buffer))!=-1)os.write(buffer,0,n);
                        }
                    }
                    db=SQLiteDatabase.openDatabase(target.getAbsolutePath(),null,SQLiteDatabase.OPEN_READONLY);
                    Cursor cur=db.rawQuery("SELECT c."+columns[i]+" FROM ayah_mapping a JOIN content c ON c.content_id=a.content_id WHERE CAST(a.surah_number AS INTEGER)=? AND CAST(a.ayah_number AS INTEGER)=? LIMIT 5",new String[]{String.valueOf(surah),String.valueOf(ayah)});
                    StringBuilder book=new StringBuilder();
                    while(cur.moveToNext()){String value=cur.getString(0);if(value!=null&&!value.trim().isEmpty()){if(book.length()>0)book.append("\n\n");book.append(value.trim());}}
                    cur.close();db.close();db=null;
                    if(book.length()>0){found++;out.append("📚 ").append(titles[i]).append("\n").append("نویسنده: ").append(authors[i]).append("\n").append("آیه ").append(surah).append(":").append(ayah).append("\n\n").append(book).append("\n\n").append("────────────────────\n\n");break;}
                }
            }catch(Exception e){if(db!=null)try{db.close();}catch(Exception ignored){}}
        }
        if(found==0)out.append("برای این آیه در فایل‌های تفسیریِ همراه این نسخه متنی پیدا نشد. نبود متن در این بانک به معنی نبود تفسیر در منابع دیگر نیست.");
        else out.append("\nمنبع داده: Furqan Apps — quran-app-data\nمجوز داده: CC BY-ND 4.0 (متن منبع بدون تغییر بازنشر شده است).");
        resultView.setText(out.toString());
    }
    private void showAssistant(){currentTab="ai";shell("پاسخ‌گویی پژوهشی با تکیه بر منابع بازیابی‌شده");heading("پرسش قرآنی خود را مطرح کنید");verseInput=field("نشانی آیه اختیاری؛ مانند 2:255");questionInput=field("پرسش خود را بنویسید…");resultView=text("پاسخ دستیار پس از اتصال به سرور نمایش داده می‌شود.",14,INK,false);resultView.setPadding(dp(12),dp(12),dp(12),dp(12));resultView.setBackground(shape(Color.WHITE,12));body.addView(resultView);body.addView(action("ارسال پرسش",()->{String q=questionInput.getText().toString().trim();if(q.isEmpty()){resultView.setText("پرسش خود را وارد کنید.");return;}JSONObject data=new JSONObject();try{data.put("question",q);data.put("verse",verseInput.getText().toString().trim());}catch(Exception ignored){}request("POST","/api/chat",data.toString(),"chat|"+verseInput.getText().toString()+"|"+q);}));paragraph("دستیار هوشمند به اینترنت و فعال بودن سرویس هوش مصنوعی روی سرور نیاز دارد.");}
    private void request(String method,String path,String bodyText,String cacheKey){String cached=getPreferences(0).getString(cacheKey,null);resultView.setText(cached==null?"در حال اتصال و بازیابی منابع…":"نسخه ذخیره‌شده روی دستگاه:\n\n"+formatResponse(cached));worker.execute(()->{String response=null,error=null;try{HttpURLConnection c=(HttpURLConnection)new URL(API+path).openConnection();c.setRequestMethod(method);c.setConnectTimeout(12000);c.setReadTimeout(20000);c.setRequestProperty("Accept","application/json");if(bodyText!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json; charset=utf-8");try(OutputStream os=c.getOutputStream()){os.write(bodyText.getBytes("UTF-8"));}}int code=c.getResponseCode();InputStream in=code<400?c.getInputStream():c.getErrorStream();ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1)out.write(b,0,n);response=out.toString("UTF-8");if(code>=400)error=response;c.disconnect();}catch(Exception e){error=e.getMessage();}final String result=response,err=error;runOnUiThread(()->{if(result!=null&&!result.isEmpty()){getPreferences(0).edit().putString(cacheKey,result).apply();resultView.setText(formatResponse(result));}else if(cached!=null)resultView.setText("اتصال برقرار نشد؛ نسخه ذخیره‌شده نمایش داده می‌شود.\n\n"+formatResponse(cached));else resultView.setText("اتصال برقرار نشد؛ داده‌ای از این درخواست در دستگاه ذخیره نشده است.\n"+(err==null?"":err));});});}
    private String formatResponse(String raw){try{JSONObject j=new JSONObject(raw);StringBuilder b=new StringBuilder(j.optString("answer",""));JSONObject st=j.optJSONObject("sourceTexts");if(st!=null)b.append("\n\nمتون تفسیری:\n").append(st.toString(2));JSONArray records=j.optJSONArray("records");if(records!=null)for(int i=0;i<records.length();i++)b.append("\n\n").append(records.optJSONObject(i).toString(2));return b.length()==0?j.toString(2):b.toString();}catch(Exception e){return raw;}}
    private String enc(String s){try{return URLEncoder.encode(s,"UTF-8");}catch(Exception e){return s;}}
    @Override public void onBackPressed(){if(currentTab.equals("quran"))showSurahList();else if(!currentTab.equals("home"))showHome();else super.onBackPressed();}
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
}
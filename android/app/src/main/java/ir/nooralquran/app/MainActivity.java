package ir.nooralquran.app;

import android.app.Activity;
import android.app.AlertDialog;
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
import java.util.LinkedHashSet;
import java.util.ArrayList;
import java.util.concurrent.*;

public class MainActivity extends Activity {
    private static final String API="https://noor-al-quran.sakooapps.ir";
    private static final int GREEN=Color.rgb(19,63,48), GOLD=Color.rgb(190,157,91), PAPER=Color.rgb(247,246,239), INK=Color.rgb(34,54,44);
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private JSONArray surahs=new JSONArray(); private JSONObject[] chapters=new JSONObject[115]; private JSONObject asbabBank=new JSONObject(), hadithBank=new JSONObject(); private String[] fooladvandTranslations=new String[6237], makaremTranslations=new String[6237]; private String selectedTranslation="fa.fooladvand";
    private LinearLayout root,body; private ScrollView scroller; private String currentTab="home",researchKind="hadith"; private boolean chapterOpen=false;
    private EditText researchInput,questionInput,verseInput; private TextView resultView; private final LinkedHashSet<String> hadithSourceFilters=new LinkedHashSet<>(), hadithCategoryFilters=new LinkedHashSet<>(), hadithImamFilters=new LinkedHashSet<>();

    @Override public void onCreate(Bundle state){super.onCreate(state);getWindow().setStatusBarColor(GREEN);getWindow().setNavigationBarColor(GREEN);showDedicationSplash();}
    private void showDedicationSplash(){
        LinearLayout splash=new LinearLayout(this);splash.setOrientation(1);splash.setGravity(Gravity.CENTER);splash.setPadding(dp(28),dp(32),dp(28),dp(32));
        GradientDrawable bg=new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{Color.rgb(10,55,42),Color.rgb(20,91,65),Color.rgb(111,91,48)});splash.setBackground(bg);
        TextView emblem=text("☪",54,Color.rgb(232,207,143),true);emblem.setGravity(Gravity.CENTER);splash.addView(emblem);
        TextView name=text("نورالقرآن",30,Color.WHITE,true);name.setGravity(Gravity.CENTER);name.setPadding(0,dp(10),0,dp(26));splash.addView(name);
        TextView dedication=text("تقدیم به پیشگاه نورانی\\nحضرت علی‌بن‌موسی‌الرضا (علیه‌السلام)",21,Color.rgb(255,244,218),true);dedication.setGravity(Gravity.CENTER);dedication.setLineSpacing(dp(9),1f);splash.addView(dedication);
        TextView prayer=text("به شوق خدمت به کلام وحی و در سایه مهر اهل‌بیت (ع)",13,Color.rgb(236,225,196),false);prayer.setGravity(Gravity.CENTER);prayer.setPadding(0,dp(20),0,dp(34));splash.addView(prayer);
        TextView enter=text("ورود به نورالقرآن",15,GREEN,true);enter.setGravity(Gravity.CENTER);enter.setPadding(dp(30),dp(13),dp(30),dp(13));enter.setBackground(shape(Color.rgb(241,222,174),24));splash.addView(enter);
        setContentView(splash);
        final boolean[] entered={false};
        Runnable go=()->{if(!entered[0]){entered[0]=true;loadQuranAssets();showHome();}};
        enter.setOnClickListener(v->go.run());splash.setOnClickListener(v->go.run());splash.postDelayed(go,4500);
    }
    private void loadQuranAssets(){try{surahs=new JSONArray(readAsset("quran/surah.json"));for(int i=1;i<=114;i++)chapters[i]=new JSONObject(readAsset("quran/surah_"+i+".json"));asbabBank=new JSONObject(readAsset("research/asbab.json"));hadithBank=new JSONObject(readAsset("research/hadith.json"));loadPersianTranslations();}catch(Exception e){Toast.makeText(this,"برخی داده‌های آفلاین در بسته برنامه موجود نیست: "+e.getMessage(),Toast.LENGTH_LONG).show();}}
    private String readAsset(String path)throws Exception{InputStream in=getAssets().open(path);ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1)out.write(b,0,n);in.close();return out.toString("UTF-8");}
    private void loadPersianTranslations(){loadTranslation("translation/fa.fooladvand.txt",fooladvandTranslations,"فولادوند");loadTranslation("translation/fa.makarem.txt",makaremTranslations,"مکارم شیرازی");selectedTranslation=getPreferences(0).getString("translation_edition","fa.fooladvand");if(!selectedTranslation.equals("fa.makarem"))selectedTranslation="fa.fooladvand";}
    private void loadTranslation(String path,String[] target,String label){try{String raw=readAsset(path);String[] lines=raw.split("\\r?\\n");int n=Math.min(6236,lines.length);for(int i=1;i<=n;i++)target[i]=lines[i-1].trim();if(n!=6236)throw new Exception("تعداد آیات ترجمه "+n+" است، نه ۶۲۳۶");}catch(Exception e){Toast.makeText(this,"ترجمه "+label+" در این نسخه کامل بارگذاری نشد: "+e.getMessage(),Toast.LENGTH_LONG).show();}}
    private String selectedTranslationLabel(){return selectedTranslation.equals("fa.makarem")?"مکارم شیرازی":"فولادوند";}
    private String selectedTranslation(int index){String[] source=selectedTranslation.equals("fa.makarem")?makaremTranslations:fooladvandTranslations;return index>=0&&index<source.length?source[index]:null;}
    private void addTranslationChooser(int surah,int focusAyah){body.addView(action("ترجمه انتخابی: "+selectedTranslationLabel()+"  •  تغییر ترجمه",()->{String[] names={"فولادوند","مکارم شیرازی"};new AlertDialog.Builder(this).setTitle("انتخاب ترجمه قرآن").setItems(names,(dialog,which)->{selectedTranslation=which==1?"fa.makarem":"fa.fooladvand";getPreferences(0).edit().putString("translation_edition",selectedTranslation).apply();if(surah>0)showChapter(surah,focusAyah);else showSearch();}).show();}));}
    private int globalAyahIndex(int surah,int ayah){int index=ayah;for(int i=1;i<surah;i++)index+=chapters[i]==null?0:chapters[i].optInt("count");return index;}
    private int dp(int x){return (int)(x*getResources().getDisplayMetrics().density+.5f);}
    private GradientDrawable shape(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;}
    private TextView text(String s,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);t.setGravity(Gravity.RIGHT);t.setTextDirection(View.TEXT_DIRECTION_RTL);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);t.setLineSpacing(dp(4),1f);return t;}
    private void shell(String subtitle){root=new LinearLayout(this);root.setOrientation(1);root.setBackgroundColor(PAPER);setContentView(root);LinearLayout h=new LinearLayout(this);h.setOrientation(1);h.setPadding(dp(20),dp(17),dp(20),dp(16));h.setBackgroundColor(GREEN);h.addView(text("☪  نورالقرآن",22,Color.WHITE,true));h.addView(text(subtitle,12,Color.rgb(219,231,218),false));root.addView(h);HorizontalScrollView menuScroll=new HorizontalScrollView(this);menuScroll.setHorizontalScrollBarEnabled(false);LinearLayout nav=new LinearLayout(this);nav.setGravity(Gravity.CENTER_VERTICAL);nav.setPadding(dp(8),dp(5),dp(8),dp(5));nav.setBackgroundColor(Color.WHITE);String[][] items={{"⌂ خانه","home"},{"📖 قرآن کریم","quran"},{"📚 کتابخانه تفاسیر","tafsir"},{"🕊 شأن نزول","asbab"},{"🌿 روایات","hadith"},{"🎓 مفسران","scholars"},{"✦ دستیار قرآن","ai"},{"☆ نشانک‌ها","bookmarks"},{"⌕ جست‌وجو","search"}};for(String[] it:items){String key=it[1];TextView t=text(it[0],12,key.equals(currentTab)?Color.WHITE:GREEN,true);t.setGravity(Gravity.CENTER);t.setPadding(dp(12),dp(10),dp(12),dp(10));t.setBackground(shape(key.equals(currentTab)?GREEN:Color.rgb(247,248,243),18));LinearLayout.LayoutParams np=new LinearLayout.LayoutParams(-2,-2);np.setMargins(dp(3),0,dp(3),0);nav.addView(t,np);t.setOnClickListener(v->navigate(key));}menuScroll.addView(nav);root.addView(menuScroll);if(chapterOpen){TextView back=text("‹  بازگشت به فهرست سوره‌ها",13,Color.WHITE,true);back.setPadding(dp(20),dp(8),dp(20),dp(10));back.setOnClickListener(v->showSurahList());root.addView(back);}scroller=new ScrollView(this);scroller.setFillViewport(true);body=new LinearLayout(this);body.setOrientation(1);body.setPadding(dp(16),dp(16),dp(16),dp(20));scroller.addView(body);root.addView(scroller,new LinearLayout.LayoutParams(-1,0,1));}
    private void navigate(String k){currentTab=k;if(k.equals("home"))showHome();else if(k.equals("research"))showResearch();else if(k.equals("quran"))showSurahList();else if(k.equals("search"))showSearch();else if(k.equals("tafsir")){researchKind="tafsir";showResearchWithReference("");}else if(k.equals("asbab")){researchKind="asbab";showResearchWithReference("");}else if(k.equals("hadith")){researchKind="hadith";showResearchWithReference("");}else if(k.equals("scholars")){researchKind="scholars";showResearchWithReference("");}else if(k.equals("bookmarks"))showBookmarks();else showAssistant();}
    private void heading(String s){TextView t=text(s,19,INK,true);t.setPadding(0,dp(8),0,dp(10));body.addView(t);}
    private void paragraph(String s){TextView t=text(s,14,INK,false);t.setPadding(0,dp(5),0,dp(9));body.addView(t);}
    private TextView action(String s,Runnable r){TextView t=text(s,14,Color.WHITE,true);t.setGravity(Gravity.CENTER);t.setPadding(dp(14),dp(12),dp(14),dp(12));t.setBackground(shape(GREEN,12));t.setOnClickListener(v->r.run());return t;}
    private void card(View v){LinearLayout c=new LinearLayout(this);c.setPadding(dp(14),dp(12),dp(14),dp(12));c.setBackground(shape(Color.WHITE,15));c.setElevation(dp(2));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);body.addView(c,p);c.addView(v);}
    private EditText field(String hint){EditText e=new EditText(this);e.setTextSize(15);e.setHint(hint);e.setTextDirection(View.TEXT_DIRECTION_RTL);e.setGravity(Gravity.RIGHT|Gravity.CENTER_VERTICAL);e.setPadding(dp(12),dp(8),dp(12),dp(8));e.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);body.addView(e,p);return e;}
    private View homeTile(String icon,String title,String subtitle,Runnable run){
        LinearLayout tile=new LinearLayout(this);tile.setOrientation(1);tile.setPadding(dp(13),dp(15),dp(13),dp(15));tile.setBackground(shape(Color.WHITE,17));tile.setElevation(dp(2));
        TextView ico=text(icon,25,GOLD,true);ico.setGravity(Gravity.RIGHT);tile.addView(ico);
        TextView name=text(title,15,GREEN,true);name.setPadding(0,dp(7),0,dp(3));tile.addView(name);
        TextView desc=text(subtitle,11,Color.rgb(105,112,101),false);tile.addView(desc);
        tile.setOnClickListener(v->run.run());return tile;
    }
    private void showHome(){
        currentTab="home";chapterOpen=false;shell("دانشنامه هوشمند قرآن کریم");
        LinearLayout hero=new LinearLayout(this);hero.setOrientation(1);hero.setPadding(dp(19),dp(22),dp(19),dp(22));
        GradientDrawable gd=new GradientDrawable(GradientDrawable.Orientation.TL_BR,new int[]{Color.rgb(13,77,56),Color.rgb(32,103,75),Color.rgb(145,117,64)});gd.setCornerRadius(dp(22));hero.setBackground(gd);
        TextView title=text("نورالقرآن",27,Color.WHITE,true);hero.addView(title);
        TextView subtitle=text("همراه پژوهش و تدبر در آیات وحی",14,Color.rgb(246,239,216),false);subtitle.setPadding(0,dp(7),0,0);hero.addView(subtitle);
        TextView offline=text("مطالعه قرآن و منابع ذخیره‌شده بدون اینترنت",12,Color.WHITE,true);offline.setPadding(0,dp(15),0,0);hero.addView(offline);
        LinearLayout.LayoutParams hp=new LinearLayout.LayoutParams(-1,-2);hp.bottomMargin=dp(18);body.addView(hero,hp);
        heading("رفتن مستقیم به آیه");
        EditText quickVerse=field("مثلاً: آیه ۵ سوره بقره یا ۱۰ سوره عادیات");
        body.addView(action("نمایش پرونده کامل آیه",()->{String ref=quickVerse.getText().toString().trim();int[] parsed=parseVerseReference(ref);if(parsed[0]<1||parsed[0]>114||parsed[1]<1||chapters[parsed[0]]==null||parsed[1]>chapters[parsed[0]].optInt("count")){Toast.makeText(this,"نشانی آیه را مانند «آیه ۵ سوره بقره» وارد کنید.",Toast.LENGTH_LONG).show();return;}researchKind="tafsir";showResearchWithReference(ref);runResearch();}));

        heading("دسترسی سریع");
        LinearLayout row1=new LinearLayout(this);row1.setOrientation(0);row1.setGravity(Gravity.CENTER_VERTICAL);
        row1.addView(homeTile("📖","قرآن کریم","۱۱۴ سوره • مطالعه آفلاین",()->navigate("quran")),new LinearLayout.LayoutParams(0,-2,1));
        LinearLayout.LayoutParams gap=new LinearLayout.LayoutParams(0,-2,1);gap.setMargins(dp(8),0,0,0);
        row1.addView(homeTile("⌕","جست‌وجوی آیات","جست‌وجو در عربی و فارسی",()->navigate("search")),gap);body.addView(row1);
        LinearLayout row2=new LinearLayout(this);row2.setOrientation(0);row2.setPadding(0,dp(9),0,0);
        row2.addView(homeTile("📚","کتابخانه تفاسیر","المیزان، نمونه و نور",()->navigate("tafsir")),new LinearLayout.LayoutParams(0,-2,1));
        LinearLayout.LayoutParams gap2=new LinearLayout.LayoutParams(0,-2,1);gap2.setMargins(dp(8),0,0,0);
        row2.addView(homeTile("🌿","روایات و شأن نزول","جست‌وجو با نام سوره یا آیه",()->navigate("research")),gap2);body.addView(row2);
        LinearLayout row3=new LinearLayout(this);row3.setOrientation(0);row3.setPadding(0,dp(9),0,0);
        row3.addView(homeTile("🎓","مفسران","آشنایی با آثار تفسیری",()->navigate("scholars")),new LinearLayout.LayoutParams(0,-2,1));
        LinearLayout.LayoutParams gap3=new LinearLayout.LayoutParams(0,-2,1);gap3.setMargins(dp(8),0,0,0);
        row3.addView(homeTile("✦","دستیار هوشمند","پاسخ‌گویی با اتصال اینترنت",()->navigate("ai")),gap3);body.addView(row3);
        String last=getPreferences(0).getString("last_read",null);
        if(last!=null){String[] p=last.split(":");if(p.length==2)try{int sn=Integer.parseInt(p[0]),an=Integer.parseInt(p[1]);LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.topMargin=dp(16);body.addView(action("▶  ادامه مطالعه • "+surahName(sn)+"، آیه "+an,()->showChapter(sn,an)),lp);}catch(Exception ignored){}}
        paragraph("منابع تفسیری آفلاین همراه برنامه: المیزان، نمونه و نور. بانک‌های روایات و شأن نزول هنوز در حال تکمیل منبع‌محورند؛ نبود یک گزارش در بانک به معنی نبود آن در منابع نیست.");
    }

    private String surahName(int n){try{return surahs.getJSONObject(n-1).optString("titleAr","سوره "+n);}catch(Exception e){return "سوره "+n;}}
    private void showSurahList(){currentTab="quran";chapterOpen=false;shell("۱۱۴ سوره • متن عربی آفلاین");heading("فهرست سوره‌ها");EditText filter=field("نام سوره را جست‌وجو کنید…");LinearLayout list=new LinearLayout(this);list.setOrientation(1);body.addView(list);Runnable fill=()->{list.removeAllViews();String q=normalize(filter.getText().toString());for(int i=1;i<=114;i++){final int no=i;String name=surahName(i);if(!q.isEmpty()&&!normalize(name).contains(q)&&!String.valueOf(i).equals(q))continue;TextView row=text(String.format(Locale.US,"%03d   %s                         %d آیه",i,name,chapters[i]==null?0:chapters[i].optInt("count")),16,INK,true);row.setPadding(dp(12),dp(14),dp(12),dp(14));row.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);list.addView(row,p);row.setOnClickListener(v->showChapter(no));}};filter.addTextChangedListener(new android.text.TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){}public void onTextChanged(CharSequence s,int st,int before,int count){fill.run();}public void afterTextChanged(android.text.Editable e){}});fill.run();}
    private void showChapter(int n){showChapter(n,0);}
    private void showChapter(int n,int focusAyah){
        currentTab="quran";chapterOpen=true;getPreferences(0).edit().putString("last_read",n+":"+Math.max(1,focusAyah)).apply();
        JSONObject ch=chapters[n];shell("سوره "+surahName(n)+" • مطالعه آفلاین");
        heading("سوره "+surahName(n));
        addTranslationChooser(n,focusAyah);
        if(ch==null){paragraph("داده این سوره در بسته فعلی موجود نیست.");return;}
        int total=ch.optInt("count");int start=focusAyah>0?((focusAyah-1)/40)*40+1:1;
        if(n!=1&&n!=9){TextView bas=text("بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",23,GOLD,true);bas.setGravity(Gravity.CENTER);body.addView(bas);}
        appendChapterVerses(n,start,40,focusAyah);
    }
    private void appendChapterVerses(int n,int start,int limit,int focusAyah){
        JSONObject ch=chapters[n];if(ch==null)return;JSONObject verses=ch.optJSONObject("verse");if(verses==null)return;
        int total=ch.optInt("count"),end=Math.min(total,start+limit-1);
        paragraph("نمایش آیات "+start+" تا "+end+" از "+total);
        for(int a=start;a<=end;a++){
            final int ayahNo=a;String ar=verses.optString("verse_"+a,"");if(ar.isEmpty())continue;
            LinearLayout box=new LinearLayout(this);box.setOrientation(1);box.setPadding(dp(14),dp(14),dp(14),dp(14));box.setBackground(shape(Color.WHITE,14));box.setTag("verse-"+a);
            LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(9);body.addView(box,p);
            box.addView(text("﴿ "+a+" ﴾",12,GOLD,true));
            TextView verse=text(ar,24,INK,false);verse.setGravity(Gravity.CENTER);verse.setPadding(0,dp(8),0,dp(10));box.addView(verse);
            String fa=selectedTranslation(globalAyahIndex(n,a));if(fa!=null&&!fa.isEmpty()){TextView translation=text(fa,16,Color.rgb(83,91,78),false);translation.setPadding(0,dp(4),0,dp(10));box.addView(translation);}
            TextView link=text("پرونده پژوهشی این آیه  •  "+n+":"+a,12,GREEN,true);box.addView(link);link.setOnClickListener(v->{researchKind="tafsir";showResearchWithReference(n+":"+ayahNo);});
            LinearLayout tools=new LinearLayout(this);tools.setGravity(Gravity.RIGHT);
            TextView mark=text(isBookmarked(n,a)?"★ نشان‌شده":"☆ افزودن نشانک",12,GREEN,true);mark.setPadding(dp(8),dp(8),dp(8),dp(8));mark.setOnClickListener(v->{toggleBookmark(n,ayahNo);mark.setText(isBookmarked(n,ayahNo)?"★ نشان‌شده":"☆ افزودن نشانک");});
            TextView note=text("✎ یادداشت",12,GREEN,true);note.setPadding(dp(8),dp(8),dp(8),dp(8));note.setOnClickListener(v->editNote(n,ayahNo));tools.addView(mark);tools.addView(note);box.addView(tools);
        }
        LinearLayout pager=new LinearLayout(this);pager.setOrientation(0);pager.setPadding(0,dp(8),0,dp(12));
        if(start>1){TextView prev=action("آیات قبلی",()->showChapter(n,Math.max(1,start-40)));pager.addView(prev,new LinearLayout.LayoutParams(0,-2,1));}
        if(end<total){TextView next=action("آیات بعدی",()->showChapter(n,end+1));LinearLayout.LayoutParams np=new LinearLayout.LayoutParams(0,-2,1);if(start>1)np.setMargins(dp(8),0,0,0);pager.addView(next,np);}
        if(pager.getChildCount()>0)body.addView(pager);
        if(focusAyah>0){final int target=focusAyah;body.post(()->{for(int i=0;i<body.getChildCount();i++){View v=body.getChildAt(i);if(("verse-"+target).equals(v.getTag())){scroller.smoothScrollTo(0,v.getTop());break;}}});}
    }
    private String normalizeDigits(String s){if(s==null)return "";StringBuilder b=new StringBuilder();for(int i=0;i<s.length();i++){char c=s.charAt(i);if(c>='۰'&&c<='۹')c=(char)('0'+c-'۰');else if(c>='٠'&&c<='٩')c=(char)('0'+c-'٠');b.append(c);}return b.toString();}
    private String canonicalSurahName(String value){String n=normalize(value==null?"":value.replaceFirst("^سوره\\s*","").replace("سورهٔ","").trim());if(n.startsWith("ال")&&n.length()>2)n=n.substring(2);return n;}
    private int findSurahNumberByName(String value){String target=canonicalSurahName(value);JSONArray ss=asbabBank.optJSONArray("surahs");if(ss!=null)for(int i=0;i<ss.length();i++){JSONObject x=ss.optJSONObject(i);if(x!=null&&canonicalSurahName(x.optString("name")).equals(target))return x.optInt("number");}for(int i=1;i<=114;i++){try{JSONObject x=surahs.getJSONObject(i-1);if(canonicalSurahName(x.optString("titleAr")).equals(target)||canonicalSurahName(x.optString("title")).equals(target)||canonicalSurahName(x.optString("name")).equals(target))return i;}catch(Exception ignored){}}return 0;}
    private String normalize(String s){
        String value=Normalizer.normalize(s==null?"":s,Normalizer.Form.NFD)
            .replaceAll("[\\u064B-\\u065F\\u0670\\u06D6-\\u06ED\\u0640]","");
        return value.replace('ي','ی').replace('ى','ی').replace('ك','ک').replace('ة','ه')
            .replace('أ','ا').replace('إ','ا').replace('آ','ا').replace('ٱ','ا')
            .replaceAll("[\\u200c\\s]+","");
    }
    private void showSearch(){currentTab="search";shell("جست‌وجوی آیات و پرونده تفسیری آفلاین");heading("جست‌وجوی آیه یا واژه در قرآن");addTranslationChooser(0,0);EditText q=field("مثلاً: آیه ۵ سوره بقره، ۱۰ سوره عادیات، 2:5 یا واژه‌ای از آیه");TextView count=text("می‌توانید نشانی آیه را طبیعی بنویسید یا واژه‌ای عربی و فارسی جست‌وجو کنید.",13,INK,false);body.addView(count);LinearLayout results=new LinearLayout(this);results.setOrientation(1);body.addView(results);body.addView(action("جست‌وجو",()->{String raw=q.getText().toString().trim();int[] ref=parseVerseReference(raw);if(ref[0]>=1&&ref[0]<=114&&ref[1]>=1&&chapters[ref[0]]!=null&&ref[1]<=chapters[ref[0]].optInt("count")){researchKind="tafsir";showResearchWithReference(raw);runResearch();return;}String term=normalize(raw);results.removeAllViews();if(term.length()<2){count.setText("نام سوره و شماره آیه یا حداقل دو حرف از متن آیه را وارد کنید.");return;}int found=0;outer:for(int s=1;s<=114;s++){JSONObject ch=chapters[s];if(ch==null)continue;JSONObject vv=ch.optJSONObject("verse");if(vv==null)continue;for(int a=1;a<=ch.optInt("count");a++){String v=vv.optString("verse_"+a,"");String fa=selectedTranslation(globalAyahIndex(s,a));if(normalize(v).contains(term)||(fa!=null&&normalize(fa).contains(term))){final int sn=s,sa=a;TextView item=text(surahName(s)+" • آیه "+a+"\n"+v+"\n\n"+(fa==null?"":fa)+"\n\nبازکردن پرونده کامل آیه ←",16,INK,false);item.setPadding(dp(12),dp(12),dp(12),dp(12));item.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);results.addView(item,p);item.setOnClickListener(x->{researchKind="tafsir";showResearchWithReference(sn+":"+sa);runResearch();});found++;if(found>=100)break outer;}}}count.setText(found==0?"نتیجه‌ای در متن قرآن پیدا نشد.":found+" نتیجه؛ برای دیدن تفسیر و پرونده پژوهشی هر آیه روی آن بزنید.");}));}
    private void showResearch(){showResearchWithReference("");}
    private void showResearchWithReference(String ref){
        currentTab=researchKind;
        shell("کتابخانه پژوهشی آفلاین • روایات • شأن نزول • تفاسیر");
        heading("نوع پژوهش را انتخاب کنید");
        LinearLayout choices=new LinearLayout(this);
        body.addView(choices);
        String[][] opts={{"روایات","hadith"},{"شأن نزول","asbab"},{"مفسران","scholars"},{"تفسیر آیه","tafsir"}};
        for(String[] o:opts){
            TextView b=text(o[0],12,GREEN,true);b.setGravity(Gravity.CENTER);b.setPadding(dp(7),dp(10),dp(7),dp(10));b.setBackground(shape(Color.WHITE,10));
            LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,-2,1);p.setMargins(dp(2),0,dp(2),dp(8));choices.addView(b,p);
            b.setOnClickListener(v->{researchKind=o[1];showResearchWithReference(researchInput==null?ref:researchInput.getText().toString());});
        }
        if(researchKind.equals("tafsir"))paragraph("برای تفسیر، عبارت طبیعی وارد کن؛ مثل «بقره آیه ۵» یا «2:5». متن تفاسیر آفلاین بازیابی می‌شود.");
        else if(researchKind.equals("hadith"))paragraph("کتابخانه روایات به‌صورت آفلاین در دسترس است. می‌توانی همه نقل‌ها را ببینی، بر اساس کتاب منبع محدود کنی یا نام سوره و نشانی آیه را جست‌وجو کنی.");
        else if(researchKind.equals("asbab"))paragraph("نام سوره را برای دیدن گزارش‌های شأن نزول ثبت‌شده همان سوره وارد کن؛ شماره آیه هم اختیاری است.");
        else paragraph("نام مفسر یا عنوان کتاب را برای جست‌وجو در فهرست وارد کن.");
        String hint=researchKind.equals("tafsir")?"تفسیر آیه ۵ سوره عادیات یا بقره آیه ۵":researchKind.equals("scholars")?"نام مفسر یا کتاب":"نام سوره یا نشانی آیه؛ مانند کوثر یا 4:159";
        researchInput=field(hint);
        if(ref!=null&&!ref.isEmpty())researchInput.setText(ref);
        resultView=text("یک گزینه از کتابخانه را انتخاب کن یا نام سوره/آیه را وارد کن.",14,INK,false);
        resultView.setPadding(dp(12),dp(12),dp(12),dp(12));resultView.setBackground(shape(Color.WHITE,12));body.addView(resultView);
        if(researchKind.equals("hadith")){
            heading("فیلترهای انتخابی کتابخانه آفلاین");
            paragraph("می‌توانی چند گزینه را هم‌زمان انتخاب کنی. فهرست‌ها فقط از رکوردهای واقعاً موجود در بسته آفلاین ساخته می‌شوند.");
            body.addView(action("۱) انتخاب دسته‌بندی روایت‌ها",()->chooseHadithFilters("category")));
            body.addView(action("۲) انتخاب کتاب یا مأخذ",()->chooseHadithFilters("source")));
            body.addView(action("۳) انتخاب امام یا انتساب",()->chooseHadithFilters("imam")));
            body.addView(action("پاک‌کردن همه فیلترها",()->{hadithSourceFilters.clear();hadithCategoryFilters.clear();hadithImamFilters.clear();showOfflineHadithLibrary();}));
            body.addView(action("نمایش نتایج مطابق انتخاب‌ها",()->showOfflineHadithLibrary()));
            paragraph("توجه: کتاب‌هایی که متن یا رکوردشان در بسته فعلی نیست، به‌عنوان منبع آفلاین قابل انتخاب نمایش داده نمی‌شوند؛ بانک فعلی گزیده پژوهشی است و جامع نیست.");
        }
        body.addView(action("جست‌وجو و بازیابی",()->runResearch()));
    }
    private boolean matchesHadithSource(String source,String filter){
        if(filter==null||filter.isEmpty())return true;
        String s=source==null?"":source;
        if(filter.equals("قمی"))return s.contains("قمی")||s.contains("القمي")||s.contains("علی بن ابراهیم");
        if(filter.equals("عیاشی"))return s.contains("عیاشی")||s.contains("العياشي");
        if(filter.equals("تأویل"))return s.contains("تأویل")||s.contains("تأويل");
        if(filter.equals("مجمع"))return s.contains("مجمع")||s.contains("مجمع البيان");
        if(filter.equals("مفید"))return s.contains("مفید")||s.contains("المفيد");
        if(filter.equals("طوسی"))return s.contains("طوسی")||s.contains("الطوسي");
        if(filter.equals("توحید"))return s.contains("توحید")||s.contains("التوحيد");
        if(filter.equals("احتجاج"))return s.contains("احتجاج")||s.contains("الاحتجاج");
        if(filter.equals("معانی"))return s.contains("معانی")||s.contains("معاني الأخبار");
        if(filter.equals("الکافی"))return s.contains("الکافی")||s.contains("الكافي");
        return s.contains(filter);
    }
    private void chooseHadithFilters(String type){
        JSONArray records=hadithBank.optJSONArray("records");
        LinkedHashSet<String> available=new LinkedHashSet<>();
        if(records!=null)for(int i=0;i<records.length();i++){
            JSONObject r=records.optJSONObject(i);if(r==null)continue;
            String value=type.equals("source")?r.optString("sourceBook",""):type.equals("imam")?r.optString("imam",""):r.optString("category","");
            if(!value.trim().isEmpty())available.add(value.trim());
        }
        ArrayList<String> values=new ArrayList<>(available);
        String[] labels=new String[values.size()];boolean[] checked=new boolean[values.size()];
        LinkedHashSet<String> selected=type.equals("source")?hadithSourceFilters:type.equals("imam")?hadithImamFilters:hadithCategoryFilters;
        for(int i=0;i<values.size();i++){String v=values.get(i);labels[i]=type.equals("category")?(v.equals("tafsir_narration")?"روایات تفسیری":v.equals("asbab_al_nuzul")?"گزارش‌های شأن نزول":v):v;checked[i]=selected.contains(v);}
        String title=type.equals("source")?"انتخاب کتاب‌ها و مأخذهای موجود":type.equals("imam")?"انتخاب امام یا انتساب‌های ثبت‌شده":"انتخاب دسته‌بندی‌ها";
        new AlertDialog.Builder(this).setTitle(title).setMultiChoiceItems(labels,checked,(d,which,isChecked)->{String value=values.get(which);if(isChecked)selected.add(value);else selected.remove(value);})
            .setPositiveButton("اعمال انتخاب‌ها",(d,w)->showOfflineHadithLibrary())
            .setNeutralButton("پاک‌کردن این فیلتر",(d,w)->{selected.clear();showOfflineHadithLibrary();})
            .setNegativeButton("انصراف",null).show();
    }
    private void showOfflineHadithLibrary(String sourceFilter,String categoryFilter){
        hadithSourceFilters.clear();hadithCategoryFilters.clear();hadithImamFilters.clear();
        if(sourceFilter!=null&&!sourceFilter.isEmpty())hadithSourceFilters.add(sourceFilter);
        if(categoryFilter!=null&&!categoryFilter.isEmpty())hadithCategoryFilters.add(categoryFilter);
        showOfflineHadithLibrary();
    }
    private void showOfflineHadithLibrary(){
        JSONArray records=hadithBank.optJSONArray("records");
        StringBuilder out=new StringBuilder("کتابخانه روایات و گزارش‌های ثبت‌شده در بسته آفلاین نورالقرآن\\n");
        int count=0;
        if(records!=null)for(int i=0;i<records.length();i++){
            JSONObject r=records.optJSONObject(i);if(r==null)continue;
            String source=r.optString("sourceBook",""),category=r.optString("category",""),imam=r.optString("imam","");
            boolean sourceMatch=hadithSourceFilters.isEmpty(),categoryMatch=hadithCategoryFilters.isEmpty(),imamMatch=hadithImamFilters.isEmpty();
            for(String filter:hadithSourceFilters)if(matchesHadithSource(source,filter)){sourceMatch=true;break;}
            for(String filter:hadithCategoryFilters)if(category.equals(filter)){categoryMatch=true;break;}
            for(String filter:hadithImamFilters)if(imam.equals(filter)){imamMatch=true;break;}
            if(!sourceMatch||!categoryMatch||!imamMatch)continue;
            count++;
            out.append("\\n════════════════════════════════\\n").append(count).append(") ").append(r.optString("verse","نشانی آیه ثبت نشده")).append(" • ").append(category).append("\\n\\n");
            out.append(r.optString("summary","خلاصه‌ای ثبت نشده است.")).append("\\nانتساب: ").append(imam).append("\\nمنبع: ").append(source).append("؛ ").append(r.optString("sourceLocator","نشانی ثبت نشده")).append("\\nراویان: ").append(r.optString("narratorChain","در بانک ثبت نشده")).append("\\nوضعیت سند: ").append(r.optString("chainStatus","بررسی نشده")).append("\\nوضعیت بررسی: ").append(r.optString("verificationStatus","ثبت نشده")).append("\\n");
            if(!r.optString("researchNote","").isEmpty())out.append("یادداشت پژوهشی: ").append(r.optString("researchNote")).append("\\n");
            if(!r.optString("sourceUrl","").isEmpty())out.append("پیوند منبع: ").append(r.optString("sourceUrl")).append("\\n");
        }
        out.insert(0,"فیلترها: "+(hadithCategoryFilters.isEmpty()?"همه دسته‌ها":hadithCategoryFilters.size()+" دسته")+" • "+(hadithSourceFilters.isEmpty()?"همه منابع":hadithSourceFilters.size()+" منبع")+" • "+(hadithImamFilters.isEmpty()?"همه انتساب‌ها":hadithImamFilters.size()+" انتساب")+"\\n");
        if(count==0)out.append("\\nدر بانک آفلاین برای ترکیب انتخاب‌شده موردی ثبت نشده است؛ این به معنی نبود روایت در منابع نیست.");
        else out.append("\\n\\nتعداد موارد نمایش‌داده‌شده: ").append(count).append("\\nیادآوری: وجود نقل در یک منبع به‌تنهایی به معنی صحت سند نیست. بانک فعلی گزیده پژوهشی است، نه ادعای جامع‌بودن همه روایات شیعه.");
        resultView.setText(out.toString());
        android.text.util.Linkify.addLinks(resultView,android.text.util.Linkify.WEB_URLS);
        resultView.setMovementMethod(android.text.method.LinkMovementMethod.getInstance());
    }
    private void runResearch(){String ref=researchInput.getText().toString().trim();if(ref.isEmpty()){resultView.setText("نام سوره یا نشانی آیه را وارد کنید.");return;}if(researchKind.equals("hadith")||researchKind.equals("asbab")){showLocalResearch(ref);return;}if(researchKind.equals("tafsir")){showOfflineTafsir(ref);return;}if(researchKind.equals("scholars")){showOfflineScholars(ref);return;}JSONObject p=new JSONObject();try{p.put("type",researchKind);p.put("reference",ref);p.put("question","گزارش‌های مستند و منابع ثبت‌شده را نمایش بده.");}catch(Exception ignored){}request("POST","/api/research",p.toString(),"research|"+researchKind+"|"+ref);}
    private void showLocalResearch(String ref){
        StringBuilder out=new StringBuilder();int[] parsed=parseVerseReference(ref);int sn=parsed[0],ayah=parsed[1];
        if(sn<1||sn>114){resultView.setText("نام سوره در بانک محلی شناخته نشد. نام رایج فارسی سوره یا نشانی آیه مانند 2:189 را وارد کنید.");return;}
        if(researchKind.equals("asbab")){
            // نام سوره به‌تنهایی یعنی نمایش همه گزارش‌های ثبت‌شده آن سوره؛ شماره آیه اختیاری است.
            if(ayah<0){resultView.setText("نام سوره یا نشانی آیه را وارد کنید؛ مانند بقره یا 2:189.");return;}
            JSONArray ss=asbabBank.optJSONArray("surahs");JSONObject surah=null;if(ss!=null)for(int i=0;i<ss.length();i++){JSONObject s=ss.optJSONObject(i);if(s!=null&&s.optInt("number")==sn){surah=s;break;}}
            JSONArray reports=surah==null?new JSONArray():surah.optJSONArray("reports");int count=0;
            if(reports!=null)for(int i=0;i<reports.length();i++){JSONObject r=reports.optJSONObject(i);String vr=r==null?"":r.optString("verse");if(verseRangeMatchesSurah(vr,sn)&&(ayah==0||verseRangeMatches(vr,sn,ayah))){count++;out.append(count).append(") ").append(r.optString("summary")).append("\nمنبع: ").append(r.optString("source","ثبت نشده")).append("\nارزیابی: ").append(r.optString("reliability","نیازمند بررسی")).append("\nدامنه: ").append(r.optString("scope","مشخص نشده")).append("\n\n");}}
            if(count==0)out.append("در بانک فعلی نورالقرآن گزارشی برای این آیه ثبت نشده است. این موضوع به معنی نبود شأن نزول در همه منابع نیست. وضعیت بررسی سوره: ").append(surah==null?"نامشخص":surah.optString("status","نامشخص"));
        }else{
            JSONArray records=hadithBank.optJSONArray("records");int count=0;
            if(records!=null)for(int i=0;i<records.length();i++){JSONObject r=records.optJSONObject(i);if(r==null)continue;String vr=r.optString("verse");if(!verseRangeMatchesSurah(vr,sn)||(ayah>0&&!verseRangeMatches(vr,sn,ayah)))continue;count++;out.append(count).append(") ").append(r.optString("summary")).append("\nامام/انتساب: ").append(r.optString("imam","ثبت نشده")).append("\nدسته‌بندی: ").append(r.optString("category","ثبت نشده")).append("\nمنبع: ").append(r.optString("sourceBook","نامشخص")).append("؛ ").append(r.optString("sourceLocator","نشانی ثبت نشده")).append("\nراویان: ").append(r.optString("narratorChain","ثبت نشده")).append("\nوضعیت سند: ").append(r.optString("chainStatus","بررسی نشده")).append("\nوضعیت بررسی: ").append(r.optString("verificationStatus","ثبت نشده")).append("\nپیوند منبع: ").append(r.optString("sourceUrl","ثبت نشده")).append("\nیادداشت: ").append(r.optString("researchNote","")).append("\n\n");}
            if(count==0)out.append("در بانک روایات فعلی برای این سوره/آیه رکوردی ثبت نشده است؛ این به معنی نبود روایت در منابع نیست.");
            else out.append("\nتوجه: رکوردهای این بانک نیازمند بررسی سندی‌اند؛ نقل در منبع به‌تنهایی به معنی صحت سند نیست.");
        }
        resultView.setText(out.length()==0?"داده‌ای ثبت نشده است.":out.toString());
    }
    private int[] parseVerseReference(String input){
        String t=normalizeDigits(input==null?"":input).trim();
        t=t.replace("تفسیر"," ").replace("قرآن کریم"," ").replace("قرآن"," ").replace("سورهٔ"," ").replace("سوره"," ").replace("آیهٔ"," ").replace("آیه"," ").replace("از"," ").replace("،"," ").replace(","," ").trim().replaceAll("\\s+"," ");
        java.util.regex.Matcher m=java.util.regex.Pattern.compile("^(\\d{1,3})\\s*[:：/]\\s*(\\d{1,3})$").matcher(t);
        if(m.matches())return new int[]{Integer.parseInt(m.group(1)),Integer.parseInt(m.group(2))};
        m=java.util.regex.Pattern.compile("^(.+?)\\s*[:：/]\\s*(\\d{1,3})$").matcher(t);
        if(m.matches())return new int[]{findSurahNumberByName(m.group(1)),Integer.parseInt(m.group(2))};
        m=java.util.regex.Pattern.compile("^(\\d{1,3})\\s+(.+)$").matcher(t);
        if(m.matches())return new int[]{findSurahNumberByName(m.group(2)),Integer.parseInt(m.group(1))};
        m=java.util.regex.Pattern.compile("^(.+?)\\s+(\\d{1,3})$").matcher(t);
        if(m.matches())return new int[]{findSurahNumberByName(m.group(1)),Integer.parseInt(m.group(2))};
        int onlySurah=findSurahNumberByName(t);if(onlySurah>0)return new int[]{onlySurah,0};
        return new int[]{0,0};
    }
    private boolean verseRangeMatches(String value,int surah,int ayah){if(value==null)return false;for(String part:value.split(";")){java.util.regex.Matcher m=java.util.regex.Pattern.compile("^(\\d+):(\\d+)(?:-(\\d+))?$").matcher(part.trim());if(m.find()&&Integer.parseInt(m.group(1))==surah){int first=Integer.parseInt(m.group(2)),last=m.group(3)==null?first:Integer.parseInt(m.group(3));if(ayah>=first&&ayah<=last)return true;}}return false;}
    private boolean verseRangeMatchesSurah(String value,int surah){if(value==null)return false;for(String part:value.split(";")){java.util.regex.Matcher m=java.util.regex.Pattern.compile("^(\\d+):(\\d+)(?:-(\\d+))?$").matcher(part.trim());if(m.find()&&Integer.parseInt(m.group(1))==surah)return true;}return false;}

    private void appendRelatedResearch(StringBuilder target,int surah,int ayah){
        target.append("\n\n════════════════════════════════\n🕊 شأن نزول و گزارش‌های تاریخی ثبت‌شده\n");
        int asbabCount=0;JSONArray ss=asbabBank.optJSONArray("surahs");if(ss!=null)for(int i=0;i<ss.length();i++){JSONObject s=ss.optJSONObject(i);if(s==null||s.optInt("number")!=surah)continue;JSONArray reports=s.optJSONArray("reports");if(reports!=null)for(int j=0;j<reports.length();j++){JSONObject r=reports.optJSONObject(j);if(r!=null&&verseRangeMatches(r.optString("verse"),surah,ayah)){asbabCount++;target.append("\n").append(asbabCount).append(") ").append(r.optString("summary","گزارش بدون خلاصه")).append("\nمنبع: ").append(r.optString("source","ثبت نشده")).append("\nارزیابی: ").append(r.optString("reliability","نیازمند بررسی")).append("\nدامنه گزارش: ").append(r.optString("scope","مشخص نشده")).append("\n");if(r.has("sourceUrl")&&!r.optString("sourceUrl").isEmpty())target.append("پیوند دیجیتال منبع: ").append(r.optString("sourceUrl")).append("\n");}}}
        if(asbabCount==0)target.append("در بانک فعلی برای این آیه گزارش شأن نزول ثبت نشده است؛ این به معنی نبود گزارش در همه منابع نیست.\n");
        target.append("\n🌿 روایات تفسیری مرتبط\n");int hadithCount=0;JSONArray records=hadithBank.optJSONArray("records");if(records!=null)for(int i=0;i<records.length();i++){JSONObject r=records.optJSONObject(i);if(r!=null&&verseRangeMatches(r.optString("verse"),surah,ayah)){hadithCount++;target.append("\n").append(hadithCount).append(") ").append(r.optString("summary","")).append("\nانتساب: ").append(r.optString("imam","ثبت نشده")).append("\nمنبع: ").append(r.optString("sourceBook","نامشخص")).append("؛ ").append(r.optString("sourceLocator","نشانی ثبت نشده")).append("\nوضعیت سند: ").append(r.optString("chainStatus","بررسی نشده")).append("\nوضعیت بررسی: ").append(r.optString("verificationStatus","ثبت نشده")).append("\nنشانی منبع: ").append(r.optString("sourceUrl","ثبت نشده")).append("\n");}}
        if(hadithCount==0)target.append("در بانک فعلی برای این آیه روایت ثبت نشده است؛ این به معنی نبود روایت در منابع نیست.\n");else target.append("\nتوجه: ثبت منبع به‌تنهایی به معنی تصحیح سند نیست؛ وضعیت هر نقل جداگانه باید بررسی شود.\n");
    }
    private void showOfflineTafsir(String ref){
        int[] parsed=parseVerseReference(ref);int surah=parsed[0],ayah=parsed[1];
        if(surah<1||surah>114||ayah<1||chapters[surah]==null||ayah>chapters[surah].optInt("count")){
            resultView.setText("نشانی آیه را به شکل «تفسیر آیه ۵ سوره عادیات»، «بقره آیه ۵» یا «2:5» وارد کنید.");return;
        }
        final int fs=surah,fa=ayah;
        String ar=chapters[fs].optJSONObject("verse").optString("verse_"+fa,"");
        String tr=selectedTranslation(globalAyahIndex(fs,fa));
        resultView.setText("در حال آماده‌سازی متن تفاسیر برای "+surahName(fs)+"، آیه "+fa+"…\nاین کار در پس‌زمینه انجام می‌شود تا برنامه هنگ نکند.");
        worker.execute(()->{
            StringBuilder out=new StringBuilder();
            String[] keys={"noor","nemuneh","mizan"};
            String[] titles={"تفسیر نور","تفسیر نمونه","المیزان"};
            String[] authors={"حجت‌الاسلام محسن قرائتی","آیت‌الله ناصر مکارم شیرازی و همکاران","علامه سید محمدحسین طباطبایی؛ ترجمه فارسی سید محمدباقر موسوی همدانی"};
            String[] columns={"content_fa","content","content"};
            int found=0;
            JSONObject comparisonSources=new JSONObject();
            for(int i=0;i<keys.length;i++){
                String folder="tafsir/"+keys[i];SQLiteDatabase db=null;
                try{
                    String[] files=getAssets().list(folder);if(files==null)continue;
                    java.util.Arrays.sort(files);
                    for(String file:files){
                        if(!file.toLowerCase(Locale.ROOT).endsWith(".db")&&!file.toLowerCase(Locale.ROOT).endsWith(".sqlite")&&!file.toLowerCase(Locale.ROOT).endsWith(".sqlite3"))continue;
                        File targetDir=new File(getFilesDir(),"tafsir/"+keys[i]);if(!targetDir.exists())targetDir.mkdirs();
                        File target=new File(targetDir,file);
                        if(!target.exists()||target.length()==0){
                            try(InputStream in=getAssets().open(folder+"/"+file);FileOutputStream os=new FileOutputStream(target)){
                                byte[] buffer=new byte[32768];int n;while((n=in.read(buffer))!=-1)os.write(buffer,0,n);os.getFD().sync();
                            }
                        }
                        db=SQLiteDatabase.openDatabase(target.getAbsolutePath(),null,SQLiteDatabase.OPEN_READONLY);
                        Cursor cur=db.rawQuery("SELECT DISTINCT c."+columns[i]+" FROM ayah_mapping a JOIN content c ON c.content_id=a.content_id WHERE CAST(a.surah_number AS INTEGER)=? AND CAST(a.ayah_number AS INTEGER)=? LIMIT 8",new String[]{String.valueOf(fs),String.valueOf(fa)});
                        StringBuilder book=new StringBuilder();
                        while(cur.moveToNext()){String value=cur.getString(0);if(value!=null&&!value.trim().isEmpty()){if(book.length()>0)book.append("\n\n");book.append(value.trim());}}
                        cur.close();db.close();db=null;
                        if(book.length()>0){found++;comparisonSources.put(titles[i],book.toString());out.append("📚 ").append(titles[i]).append("\n").append("نویسنده: ").append(authors[i]).append("\n\n").append(book).append("\n\n────────────────────────\n\n");break;}
                    }
                }catch(Exception e){if(db!=null)try{db.close();}catch(Exception ignored){}out.append(titles[i]).append(": خطا در خواندن پایگاه داده (").append(e.getClass().getSimpleName()).append(")\n\n");}
            }
            String comparison=found>=2?compareTafsirOnline(fs,fa,comparisonSources):null;
            StringBuilder finalOut=new StringBuilder();
            finalOut.append("سوره ").append(surahName(fs)).append(" • آیه ").append(fa).append("\n\n");
            if(!ar.isEmpty())finalOut.append("﴿ ").append(ar).append(" ﴾\n\n");
            if(tr!=null&&!tr.isEmpty())finalOut.append("ترجمه ").append(selectedTranslationLabel()).append(": ").append(tr).append("\n\n");
            finalOut.append("📚 تحلیل تطبیقی دیدگاه مفسران\n\n");
            if(comparison!=null&&!comparison.trim().isEmpty())finalOut.append(comparison).append("\n\n════════════════════════════════\nمتن اصلی منابع برای مراجعه و سنجش مستقل\n\n");
            else finalOut.append("تحلیل هوشمند در این نوبت در دسترس نبود؛ متن منابع آفلاین در ادامه بدون تغییر نمایش داده می‌شود. برای تحلیل تطبیقی آنلاین، اتصال اینترنت و تنظیم بودن سرویس هوش مصنوعی سرور لازم است.\n\n");
            finalOut.append(out);
            appendRelatedResearch(finalOut,fs,fa);
            if(found==0)finalOut.append("برای این آیه در پایگاه‌های تفسیری همراه برنامه متن قابل بازیابی پیدا نشد. این به معنی نبود تفسیر در منابع دیگر نیست.\n");
            else finalOut.append("\nمنابع داده: Furqan Apps — quran-app-data؛ متن‌های اصلی بدون تغییر. مجوز: CC BY-ND 4.0.");
            finalOut.append("\n\nتعداد کتاب‌های دارای متن بازیابی‌شده: ").append(found).append(" از ۳");
            runOnUiThread(()->{if(resultView!=null){resultView.setText(finalOut.toString());android.text.util.Linkify.addLinks(resultView,android.text.util.Linkify.WEB_URLS);resultView.setMovementMethod(android.text.method.LinkMovementMethod.getInstance());}});
        });
    }

    private String compareTafsirOnline(int surah,int ayah,JSONObject sources){
        HttpURLConnection connection=null;
        try{
            JSONObject payload=new JSONObject();
            payload.put("verse",surah+":"+ayah);
            payload.put("sources",sources);
            connection=(HttpURLConnection)new URL(API+"/api/compare").openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(100000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Accept","application/json");
            connection.setRequestProperty("Content-Type","application/json; charset=utf-8");
            try(OutputStream os=connection.getOutputStream()){os.write(payload.toString().getBytes("UTF-8"));}
            int code=connection.getResponseCode();
            InputStream stream=code<400?connection.getInputStream():connection.getErrorStream();
            if(stream==null)return null;
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();byte[] buffer=new byte[4096];int n;
            while((n=stream.read(buffer))!=-1)bytes.write(buffer,0,n);
            stream.close();
            JSONObject response=new JSONObject(bytes.toString("UTF-8"));
            if(code>=400)return null;
            String answer=response.optString("answer","").trim();
            return answer.isEmpty()?null:answer;
        }catch(Exception e){return null;}
        finally{if(connection!=null)connection.disconnect();}
    }

    private java.util.Set<String> bookmarkSet(){java.util.Set<String> saved=getPreferences(0).getStringSet("offline_bookmarks",new java.util.HashSet<String>());return new java.util.HashSet<>(saved);}
    private boolean isBookmarked(int surah,int ayah){return bookmarkSet().contains(surah+":"+ayah);}
    private void toggleBookmark(int surah,int ayah){java.util.Set<String> saved=bookmarkSet();String key=surah+":"+ayah;if(saved.contains(key))saved.remove(key);else saved.add(key);getPreferences(0).edit().putStringSet("offline_bookmarks",saved).apply();Toast.makeText(this,saved.contains(key)?"آیه به نشانک‌ها افزوده شد":"نشانک آیه حذف شد",Toast.LENGTH_SHORT).show();}
    private String noteKey(int surah,int ayah){return "offline_note_"+surah+"_"+ayah;}
    private void editNote(int surah,int ayah){EditText input=new EditText(this);input.setMinLines(3);input.setGravity(Gravity.TOP|Gravity.RIGHT);input.setTextDirection(View.TEXT_DIRECTION_RTL);input.setHint("یادداشت شخصی درباره این آیه…");input.setText(getPreferences(0).getString(noteKey(surah,ayah),""));new AlertDialog.Builder(this).setTitle("یادداشت آیه "+surah+":"+ayah).setView(input).setPositiveButton("ذخیره",(d,w)->{getPreferences(0).edit().putString(noteKey(surah,ayah),input.getText().toString().trim()).apply();Toast.makeText(this,"یادداشت روی گوشی ذخیره شد",Toast.LENGTH_SHORT).show();}).setNegativeButton("انصراف",null).setNeutralButton("حذف یادداشت",(d,w)->getPreferences(0).edit().remove(noteKey(surah,ayah)).apply()).show();}
    private void showBookmarks(){currentTab="bookmarks";chapterOpen=false;shell("نشانک‌ها و یادداشت‌های ذخیره‌شده روی دستگاه");heading("آیات نشان‌شده");java.util.Set<String> saved=bookmarkSet();if(saved.isEmpty())paragraph("هنوز آیه‌ای نشان نشده است. هنگام مطالعه قرآن، گزینه افزودن نشانک را بزنید.");for(String key:saved){String[] p=key.split(":");if(p.length!=2)continue;try{int sn=Integer.parseInt(p[0]),an=Integer.parseInt(p[1]);if(sn<1||sn>114)continue;TextView row=text(surahName(sn)+" • آیه "+an,15,INK,true);row.setPadding(dp(12),dp(12),dp(12),dp(12));row.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(7);body.addView(row,lp);row.setOnClickListener(v->showChapter(sn,an));}catch(Exception ignored){}}
        heading("یادداشت‌های شخصی");boolean any=false;for(int sn=1;sn<=114;sn++){for(int an=1;chapters[sn]!=null&&an<=chapters[sn].optInt("count");an++){String note=getPreferences(0).getString(noteKey(sn,an),null);if(note!=null&&!note.isEmpty()){any=true;final int fs=sn,fa=an;TextView row=text(surahName(sn)+" • "+sn+":"+an+"\n"+note,14,INK,false);row.setPadding(dp(12),dp(12),dp(12),dp(12));row.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(7);body.addView(row,lp);row.setOnClickListener(v->showChapter(fs,fa));}}}if(!any)paragraph("یادداشتی ثبت نشده است.");}
    private void showOfflineScholars(String query){heading("فهرست مفسران و آثار تفسیری شیعه");String[][] scholars={{"شیخ طوسی","التبیان فی تفسیر القرآن","از تفاسیر کهن و جامع شیعه"},{"فضل بن حسن طبرسی","مجمع‌البیان فی تفسیر القرآن","تفسیر جامع با مباحث ادبی، قرائات و نقل اقوال"},{"علامه سید محمدحسین طباطبایی","المیزان فی تفسیر القرآن","تفسیر قرآن به قرآن و مباحث روایی و فلسفی"},{"آیت‌الله ناصر مکارم شیرازی و همکاران","تفسیر نمونه","تفسیر فارسی معاصر"},{"حجت‌الاسلام محسن قرائتی","تفسیر نور","تفسیر آموزشی و نکته‌محور"},{"ملا محسن فیض کاشانی","تفسیر الصافی","تفسیر روایی شیعه"},{"سید هاشم بحرانی","البرهان فی تفسیر القرآن","تفسیر روایی"}};
        String q=normalize(query);int count=0;for(String[] item:scholars){String hay=normalize(item[0]+item[1]+item[2]);if(!q.isEmpty()&&!hay.contains(q))continue;count++;LinearLayout card=new LinearLayout(this);card.setOrientation(1);card.setPadding(dp(12),dp(12),dp(12),dp(12));card.setBackground(shape(Color.WHITE,12));LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(8);body.addView(card,lp);card.addView(text(item[0],16,GREEN,true));card.addView(text(item[1],15,INK,true));card.addView(text(item[2],13,INK,false));}if(count==0)paragraph("در فهرست آفلاین نام یا اثر منطبق پیدا نشد.");paragraph("این بخش فهرست راهنمای مفسران و آثار است؛ وجود نام در فهرست به معنی همراه بودن متن کامل همه آثار در این نسخه نیست.");}
    private void showAssistant(){currentTab="ai";shell("پاسخ‌گویی پژوهشی با تکیه بر منابع بازیابی‌شده");heading("پرسش قرآنی خود را مطرح کنید");verseInput=field("نشانی آیه اختیاری؛ مانند 2:255");questionInput=field("پرسش خود را بنویسید…");resultView=text("پاسخ دستیار پس از اتصال به سرور نمایش داده می‌شود.",14,INK,false);resultView.setPadding(dp(12),dp(12),dp(12),dp(12));resultView.setBackground(shape(Color.WHITE,12));body.addView(resultView);body.addView(action("ارسال پرسش",()->{String q=questionInput.getText().toString().trim();if(q.isEmpty()){resultView.setText("پرسش خود را وارد کنید.");return;}JSONObject data=new JSONObject();try{data.put("question",q);data.put("verse",verseInput.getText().toString().trim());}catch(Exception ignored){}request("POST","/api/chat",data.toString(),"chat|"+verseInput.getText().toString()+"|"+q);}));paragraph("دستیار هوشمند به اینترنت و فعال بودن سرویس هوش مصنوعی روی سرور نیاز دارد.");}
    private void request(String method,String path,String bodyText,String cacheKey){String cached=getPreferences(0).getString(cacheKey,null);resultView.setText(cached==null?"در حال اتصال و بازیابی منابع…":"نسخه ذخیره‌شده روی دستگاه:\n\n"+formatResponse(cached));worker.execute(()->{String response=null,error=null;try{HttpURLConnection c=(HttpURLConnection)new URL(API+path).openConnection();c.setRequestMethod(method);c.setConnectTimeout(12000);c.setReadTimeout(20000);c.setRequestProperty("Accept","application/json");if(bodyText!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json; charset=utf-8");try(OutputStream os=c.getOutputStream()){os.write(bodyText.getBytes("UTF-8"));}}int code=c.getResponseCode();InputStream in=code<400?c.getInputStream():c.getErrorStream();ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1)out.write(b,0,n);response=out.toString("UTF-8");if(code>=400)error=response;c.disconnect();}catch(Exception e){error=e.getMessage();}final String result=response,err=error;runOnUiThread(()->{if(result!=null&&!result.isEmpty()){getPreferences(0).edit().putString(cacheKey,result).apply();resultView.setText(formatResponse(result));}else if(cached!=null)resultView.setText("اتصال برقرار نشد؛ نسخه ذخیره‌شده نمایش داده می‌شود.\n\n"+formatResponse(cached));else resultView.setText("اتصال برقرار نشد؛ داده‌ای از این درخواست در دستگاه ذخیره نشده است.\n"+(err==null?"":err));});});}
    private String formatResponse(String raw){
        try{
            JSONObject j=new JSONObject(raw);
            StringBuilder b=new StringBuilder();
            String status=j.optString("analysisStatus","");
            if("unavailable".equals(status))b.append("وضعیت: تحلیل هوشمند در دسترس نبود؛ متن زیر پاسخ ماشینی تأییدشده نیست.\n\n");
            String answer=j.optString("answer","").trim();
            if(!answer.isEmpty())b.append(answer);
            JSONObject context=j.optJSONObject("context");
            if(context!=null){
                String reference=context.optString("reference","");
                if(!reference.isEmpty())b.append("\n\nارجاع بررسی‌شده: ").append(reference);
                b.append("\nمنابع تفسیری بازیابی‌شده: ").append(context.optJSONArray("tafsirSources")==null?"۰":context.optJSONArray("tafsirSources").length());
                b.append(" • گزارش شأن نزول: ").append(context.optInt("asbabCount"));
                b.append(" • نقل روایی: ").append(context.optInt("hadithCount"));
            }
            JSONObject st=j.optJSONObject("sourceTexts");
            if(st!=null&&st.length()>0)b.append("\n\nمتون تفسیری بازیابی‌شده:\n").append(st.toString(2));
            String sourceContext=j.optString("sourceContext","").trim();
            if(!sourceContext.isEmpty())b.append("\n\nپشتوانه پژوهشی و جزئیات منابع:\n").append(sourceContext);
            JSONArray records=j.optJSONArray("records");
            if(records!=null)for(int i=0;i<records.length();i++)b.append("\n\n").append(records.optJSONObject(i).toString(2));
            return b.length()==0?j.toString(2):b.toString();
        }catch(Exception e){return raw;}
    }
    private String enc(String s){try{return URLEncoder.encode(s,"UTF-8");}catch(Exception e){return s;}}
    @Override public void onBackPressed(){if(currentTab.equals("quran"))showSurahList();else if(!currentTab.equals("home"))showHome();else super.onBackPressed();}
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
}
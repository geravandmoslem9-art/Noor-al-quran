package ir.nooralquran.app;

import android.app.Activity;
import android.app.AlarmManager;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.content.pm.PackageManager;
import android.webkit.JavascriptInterface;
import android.app.DownloadManager;
import android.content.Intent;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.GeomagneticField;
import android.view.Surface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.DownloadListener;
import android.webkit.SafeBrowsingResponse;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerClient;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String HOME = "https://noor-al-quran.sakooapps.ir/";
    private static final String HOST = "noor-al-quran.sakooapps.ir";
    private static final int GREEN = Color.rgb(19, 63, 48);
    private WebView webView;
    private FrameLayout container;
    private ProgressBar progress;
    private TextView errorText;
    private static final int REQUEST_PRAYER_NOTIFICATIONS = 7412;
    private static final int REQUEST_ADHAN_AUDIO = 7413;
    private static final int REQUEST_LOCATION = 7414;
    private static final String PENDING_ALARM_ID = "pending_alarm_id";
    private static final String PENDING_ALARM_LABEL = "pending_alarm_label";
    private static final String PENDING_ALARM_HOUR = "pending_alarm_hour";
    private static final String PENDING_ALARM_MINUTE = "pending_alarm_minute";
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private boolean exactAlarmSettingsOpened;
    private SensorManager compassManager;
    private SensorEventListener compassListener;
    private float compassLatitude = 35.69f, compassLongitude = 51.39f;
    private int pendingAdhanPrayerId = 1;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(GREEN);
        getWindow().setNavigationBarColor(GREEN);
        CookieManager.getInstance().setAcceptCookie(true);
        showDedication();
    }

    private void showDedication() {
        LinearLayout splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setPadding(36, 36, 36, 36);
        splash.setBackgroundColor(GREEN);

        TextView emblem = new TextView(this);
        emblem.setText("☪");
        emblem.setTextSize(54);
        emblem.setTextColor(Color.rgb(232, 207, 143));
        emblem.setGravity(Gravity.CENTER);
        splash.addView(emblem);

        TextView title = new TextView(this);
        title.setText("نورالقرآن");
        title.setTextSize(30);
        title.setTextColor(Color.WHITE);
        title.setGravity(Gravity.CENTER);
        splash.addView(title);

        TextView dedication = new TextView(this);
        dedication.setText("تقدیم به پیشگاه نورانی\nحضرت علی‌بن‌موسی‌الرضا (علیه‌السلام)");
        dedication.setTextSize(19);
        dedication.setTextColor(Color.rgb(255, 244, 218));
        dedication.setGravity(Gravity.CENTER);
        dedication.setPadding(0, 28, 0, 32);
        splash.addView(dedication);

        Button enter = new Button(this);
        enter.setText("ورود به نسخه کامل نورالقرآن");
        enter.setTextColor(GREEN);
        enter.setOnClickListener(v -> openWebApp());
        splash.addView(enter);
        splash.setOnClickListener(v -> openWebApp());
        setContentView(splash);
    }

    private void openWebApp() {
        if (webView != null && webView.getParent() != null) return;
        container = new FrameLayout(this);
        webView = new WebView(this);
        webView.addJavascriptInterface(new PrayerBridge(), "NoorPrayer");
        webView.addJavascriptInterface(new CompassBridge(), "NoorCompass");
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, 6, Gravity.TOP);
        container.addView(webView, new FrameLayout.LayoutParams(-1, -1));
        container.addView(progress, progressParams);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                Uri requested = Uri.parse(origin);
                if (!"https".equalsIgnoreCase(requested.getScheme()) || !HOST.equalsIgnoreCase(requested.getHost())) {
                    callback.invoke(origin, false, false);
                    return;
                }
                boolean fine = checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") == PackageManager.PERMISSION_GRANTED;
                boolean coarse = checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION") == PackageManager.PERMISSION_GRANTED;
                if (fine || coarse) {
                    callback.invoke(origin, true, false);
                    return;
                }
                pendingGeoOrigin = origin;
                pendingGeoCallback = callback;
                requestPermissions(new String[]{
                    "android.permission.ACCESS_FINE_LOCATION",
                    "android.permission.ACCESS_COARSE_LOCATION"
                }, REQUEST_LOCATION);
            }
            @Override public void onProgressChanged(WebView view, int value) {
                progress.setProgress(value);
                progress.setVisibility(value >= 100 ? View.GONE : View.VISIBLE);
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return routeUrl(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return routeUrl(Uri.parse(url));
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this, "اتصال به نورالقرآن برقرار نشد؛ اینترنت را بررسی و صفحه را دوباره بارگذاری کن.", Toast.LENGTH_LONG).show();
                }
            }
        });
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                String filename = android.webkit.URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                request.setMimeType(mimeType);
                request.addRequestHeader("User-Agent", userAgent);
                request.setTitle(filename);
                request.setDescription("دریافت از نورالقرآن");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(request);
                Toast.makeText(this, "دانلود آغاز شد؛ پوشه دریافت‌ها را بررسی کن.", Toast.LENGTH_LONG).show();
            } catch (Exception e) {
                Toast.makeText(this, "دانلود انجام نشد: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        });

        setContentView(container);
        webView.loadUrl(HOME);
    }


    @Override protected void onResume() {
        super.onResume();
        resumePendingPrayerAlarm();
    }

    private void savePendingPrayerAlarm(int id, String label, int hour, int minute) {
        getSharedPreferences("noor_prayer_alarms", MODE_PRIVATE).edit().putInt(PENDING_ALARM_ID, id).putString(PENDING_ALARM_LABEL, label).putInt(PENDING_ALARM_HOUR, hour).putInt(PENDING_ALARM_MINUTE, minute).apply();
    }
    private void clearPendingPrayerAlarm() {
        getSharedPreferences("noor_prayer_alarms", MODE_PRIVATE).edit().remove(PENDING_ALARM_ID).remove(PENDING_ALARM_LABEL).remove(PENDING_ALARM_HOUR).remove(PENDING_ALARM_MINUTE).apply();
    }
    private void reportAlarmResult(int id, boolean enabled, boolean success, String message) {
        if (webView != null) {
            String js = "window.NoorAdhan && window.NoorAdhan.onAlarmResult && window.NoorAdhan.onAlarmResult(" + id + "," + enabled + "," + success + "," + org.json.JSONObject.quote(message) + ")";
            webView.post(() -> webView.evaluateJavascript(js, null));
        }
    }
    private void resumePendingPrayerAlarm() {
        SharedPreferences p = getSharedPreferences("noor_prayer_alarms", MODE_PRIVATE);
        if (!p.contains(PENDING_ALARM_ID)) return;
        int id = p.getInt(PENDING_ALARM_ID, -1), hour = p.getInt(PENDING_ALARM_HOUR, -1), minute = p.getInt(PENDING_ALARM_MINUTE, -1);
        String label = p.getString(PENDING_ALARM_LABEL, "نماز");
        if (id < 0 || hour < 0 || minute < 0) { clearPendingPrayerAlarm(); return; }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) return;
        AlarmManager alarms = (AlarmManager) getSystemService(ALARM_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && alarms != null && !alarms.canScheduleExactAlarms()) {
            if (exactAlarmSettingsOpened) {
                exactAlarmSettingsOpened = false;
                clearPendingPrayerAlarm();
                reportAlarmResult(id, false, false, "اجازه هشدار دقیق فعال نشد.");
                return;
            }
            try {
                exactAlarmSettingsOpened = true;
                Toast.makeText(this, "برای یادآور دقیق، اجازه هشدار را در تنظیمات فعال کن.", Toast.LENGTH_LONG).show();
                startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {
                exactAlarmSettingsOpened = false;
                Toast.makeText(this, "اجازه هشدار دقیق از تنظیمات برنامه فعال شود.", Toast.LENGTH_LONG).show();
            }
            return;
        }
        exactAlarmSettingsOpened = false;
        boolean ok = PrayerAlarmScheduler.setDaily(this, id, label, hour, minute, true);
        clearPendingPrayerAlarm();
        reportAlarmResult(id, true, ok, ok ? "یادآور روزانه فعال شد." : "ثبت هشدار ناموفق بود.");
        Toast.makeText(this, ok ? "یادآور نماز فعال شد." : "ثبت یادآور انجام نشد.", Toast.LENGTH_LONG).show();
    }
    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_PRAYER_NOTIFICATIONS) {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED) {
                resumePendingPrayerAlarm();
            } else {
                int id = getSharedPreferences("noor_prayer_alarms", MODE_PRIVATE).getInt(PENDING_ALARM_ID, -1);
                clearPendingPrayerAlarm();
                reportAlarmResult(id, false, false, "اجازه اعلان داده نشد.");
            }
        }
        if (requestCode == REQUEST_LOCATION && pendingGeoCallback != null) {
            boolean granted = checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission("android.permission.ACCESS_COARSE_LOCATION") == PackageManager.PERMISSION_GRANTED;
            pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
            Toast.makeText(this, granted ? "دسترسی مکان برای مسیریاب نور فعال شد." : "برای مسیریابی زنده باید اجازه مکان را فعال کنید.", Toast.LENGTH_LONG).show();
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_ADHAN_AUDIO && resultCode == RESULT_OK && data != null && data.getData() != null) {
            Uri uri = data.getData();
            try { getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { }
            String audioKey = pendingAdhanPrayerId == 1 ? "adhan_audio_uri_fajr" : "adhan_audio_uri_other";
            getSharedPreferences("noor_prayer_alarms", MODE_PRIVATE).edit().putString(audioKey, uri.toString()).apply();
            if (webView != null) webView.evaluateJavascript("window.NoorAdhan && window.NoorAdhan.onPicked(" + pendingAdhanPrayerId + "," + org.json.JSONObject.quote(uri.toString()) + ")", null);
            Toast.makeText(this, pendingAdhanPrayerId == 1 ? "صدای اذان صبح ذخیره شد." : "صدای اذان سایر نمازها ذخیره شد.", Toast.LENGTH_LONG).show();
        }
    }

    private final class CompassBridge {
        @JavascriptInterface
        public void startCompass(double latitude, double longitude) {
            runOnUiThread(() -> startNativeCompass(latitude, longitude));
        }
        @JavascriptInterface
        public void stopCompass() {
            runOnUiThread(() -> stopNativeCompass());
        }
    }

    private void startNativeCompass(double latitude, double longitude) {
        stopNativeCompass();
        compassLatitude = (float) Math.max(-90, Math.min(90, latitude));
        compassLongitude = (float) Math.max(-180, Math.min(180, longitude));
        compassManager = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (compassManager == null) { compassError("مدیریت حسگر قطب‌نما در دسترس نیست."); return; }
        Sensor rotation = compassManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        if (rotation == null) { compassError("حسگر چرخش گوشی موجود نیست؛ از قطب‌نمای وب استفاده کن."); return; }
        compassListener = new SensorEventListener() {
            @Override public void onSensorChanged(SensorEvent event) {
                if (event.sensor.getType() != Sensor.TYPE_ROTATION_VECTOR || webView == null) return;
                float[] matrix = new float[9], adjusted = new float[9], orientation = new float[3];
                SensorManager.getRotationMatrixFromVector(matrix, event.values);
                int x = SensorManager.AXIS_X, y = SensorManager.AXIS_Y;
                int rotation = getWindowManager().getDefaultDisplay().getRotation();
                if (rotation == Surface.ROTATION_90) { x = SensorManager.AXIS_Y; y = SensorManager.AXIS_MINUS_X; }
                else if (rotation == Surface.ROTATION_180) { x = SensorManager.AXIS_MINUS_X; y = SensorManager.AXIS_MINUS_Y; }
                else if (rotation == Surface.ROTATION_270) { x = SensorManager.AXIS_MINUS_Y; y = SensorManager.AXIS_X; }
                SensorManager.remapCoordinateSystem(matrix, x, y, adjusted);
                SensorManager.getOrientation(adjusted, orientation);
                double magnetic = Math.toDegrees(orientation[0]);
                GeomagneticField field = new GeomagneticField(compassLatitude, compassLongitude, 0,
                    System.currentTimeMillis());
                double trueHeading = (magnetic + field.getDeclination() + 360.0) % 360.0;
                int accuracy = event.accuracy;
                webView.post(() -> webView.evaluateJavascript(
                    "window.NoorCompass && window.NoorCompass.onHeading(" + trueHeading + "," + accuracy + ")", null));
            }
            @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {
                if (webView != null) webView.post(() -> webView.evaluateJavascript(
                    "window.NoorCompass && window.NoorCompass.onAccuracy(" + accuracy + ")", null));
            }
        };
        boolean registered = compassManager.registerListener(compassListener, rotation, SensorManager.SENSOR_DELAY_GAME);
        if (!registered) { stopNativeCompass(); compassError("حسگر قطب‌نما فعال نشد؛ از قطب‌نمای مرورگر استفاده کن."); return; }
        if (webView != null) webView.evaluateJavascript(
            "window.NoorCompass && window.NoorCompass.onStarted()", null);
    }

    private void compassError(String message) {
        if (webView != null) webView.evaluateJavascript(
            "window.NoorCompass && window.NoorCompass.onError(" + org.json.JSONObject.quote(message) + ")", null);
    }

    private void stopNativeCompass() {
        if (compassManager != null && compassListener != null) compassManager.unregisterListener(compassListener);
        compassListener = null;
        compassManager = null;
    }

    private final class PrayerBridge {
        @JavascriptInterface
        public void chooseAdhanAudio(int prayerId) {
            runOnUiThread(() -> {
                pendingAdhanPrayerId = prayerId == 1 ? 1 : 2;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("audio/*");
                pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try { startActivityForResult(pick, REQUEST_ADHAN_AUDIO); }
                catch (Exception e) { Toast.makeText(MainActivity.this, "انتخاب فایل صوتی ممکن نشد.", Toast.LENGTH_LONG).show(); }
            });
        }
        @JavascriptInterface
        public void setDailyPrayerAlarm(int id, String label, int hour, int minute, boolean enabled) {
            runOnUiThread(() -> {
                if (!enabled) {
                    clearPendingPrayerAlarm();
                    boolean cancelled = PrayerAlarmScheduler.setDaily(MainActivity.this, id, label, hour, minute, false);
                    reportAlarmResult(id, false, cancelled, "یادآوری خاموش شد.");
                    Toast.makeText(MainActivity.this, "یادآوری این نماز خاموش شد.", Toast.LENGTH_SHORT).show();
                    return;
                }
                savePendingPrayerAlarm(id, label, hour, minute);
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQUEST_PRAYER_NOTIFICATIONS);
                    Toast.makeText(MainActivity.this, "برای فعال‌سازی یادآور، اجازه اعلان را صادر کن.", Toast.LENGTH_LONG).show();
                    return;
                }
                AlarmManager alarms = (AlarmManager) getSystemService(ALARM_SERVICE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && alarms != null && !alarms.canScheduleExactAlarms()) {
                    try {
                        startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + getPackageName())));
                        Toast.makeText(MainActivity.this, "اجازه هشدار دقیق را فعال کن؛ پس از بازگشت، یادآور خودکار ثبت می‌شود.", Toast.LENGTH_LONG).show();
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "اجازه هشدار دقیق از تنظیمات برنامه فعال شود.", Toast.LENGTH_LONG).show();
                    }
                    return;
                }
                boolean ok = PrayerAlarmScheduler.setDaily(MainActivity.this, id, label, hour, minute, true);
                if (ok) clearPendingPrayerAlarm();
                reportAlarmResult(id, true, ok, ok ? "یادآور روزانه فعال شد." : "ثبت یادآور انجام نشد.");
                Toast.makeText(MainActivity.this, ok ? "یادآوری روزانه " + label + " فعال شد." : "ثبت یادآوری انجام نشد.", Toast.LENGTH_LONG).show();
            });
        }
    }

    private boolean routeUrl(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        if ((scheme.equals("https") || scheme.equals("http")) && host.equalsIgnoreCase(HOST)) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception e) {
            Toast.makeText(this, "امکان باز کردن این پیوند وجود ندارد.", Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override protected void onPause() {
        stopNativeCompass();
        super.onPause();
    }

    @Override protected void onDestroy() {
        stopNativeCompass();
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
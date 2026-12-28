package ir.nooralquran.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import java.util.Calendar;
import java.util.Map;

public final class PrayerAlarmScheduler {
    private static final String PREFS = "noor_prayer_alarms";
    private PrayerAlarmScheduler() {}

    public static boolean setDaily(Context context, int id, String label, int hour, int minute, boolean enabled) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String key = "prayer_" + id;
        if (!enabled) {
            prefs.edit().remove(key).apply();
            cancel(context, id);
            return true;
        }
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return false;
        prefs.edit().putString(key, label + "|" + hour + "|" + minute).apply();
        return scheduleNext(context, id, label, hour, minute);
    }

    public static boolean scheduleNext(Context context, int id, String label, int hour, int minute) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !manager.canScheduleExactAlarms()) return false;
        Calendar when = Calendar.getInstance();
        when.set(Calendar.HOUR_OF_DAY, hour);
        when.set(Calendar.MINUTE, minute);
        when.set(Calendar.SECOND, 0);
        when.set(Calendar.MILLISECOND, 0);
        if (when.getTimeInMillis() <= System.currentTimeMillis()) when.add(Calendar.DAY_OF_YEAR, 1);
        Intent intent = new Intent(context, PrayerAlarmReceiver.class);
        intent.putExtra("prayer_id", id);
        intent.putExtra("prayer_label", label);
        PendingIntent pi = PendingIntent.getBroadcast(context, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when.getTimeInMillis(), pi);
        } else {
            manager.setExact(AlarmManager.RTC_WAKEUP, when.getTimeInMillis(), pi);
        }
        return true;
    }

    public static void cancel(Context context, int id) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        Intent intent = new Intent(context, PrayerAlarmReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(context, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (manager != null) manager.cancel(pi);
        pi.cancel();
    }

    public static void restoreAll(Context context) {
        Map<String, ?> all = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getAll();
        for (Map.Entry<String, ?> entry : all.entrySet()) {
            if (!entry.getKey().startsWith("prayer_") || !(entry.getValue() instanceof String)) continue;
            try {
                int id = Integer.parseInt(entry.getKey().substring(7));
                String[] parts = ((String) entry.getValue()).split("\\|", 3);
                if (parts.length == 3) scheduleNext(context, id, parts[0],
                    Integer.parseInt(parts[1]), Integer.parseInt(parts[2]));
            } catch (Exception ignored) { }
        }
    }
}
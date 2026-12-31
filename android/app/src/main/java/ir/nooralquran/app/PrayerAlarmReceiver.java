package ir.nooralquran.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

public class PrayerAlarmReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "noor_prayer_times";
    @Override public void onReceive(Context context, Intent intent) {
        int id = intent.getIntExtra("prayer_id", 0);
        String label = intent.getStringExtra("prayer_label");
        if (label == null) label = "وقت نماز";
        try {
            Intent play = new Intent(context, AdhanPlaybackService.class);
            play.setAction(AdhanPlaybackService.ACTION_PLAY);
            play.putExtra("prayer_id", id);
            play.putExtra("prayer_label", label);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(play);
            else context.startService(play);
        } catch (Exception playbackError) {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                String channelId = CHANNEL + "_fallback";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    NotificationChannel channel = new NotificationChannel(channelId, "یادآوری اوقات نماز", NotificationManager.IMPORTANCE_HIGH);
                    channel.setDescription("اعلان جایگزین در صورت خطای پخش اذان");
                    channel.setSound(sound, Notification.AUDIO_ATTRIBUTES_DEFAULT);
                    manager.createNotificationChannel(channel);
                }
                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, channelId) : new Notification.Builder(context);
                builder.setSmallIcon(context.getApplicationInfo().icon)
                    .setContentTitle("نورالقرآن")
                    .setContentText("اکنون زمان " + label + " است")
                    .setAutoCancel(true)
                    .setCategory(Notification.CATEGORY_ALARM)
                    .setSound(sound);
                manager.notify(2000 + id, builder.build());
            }
        }
        String stored = context.getSharedPreferences("noor_prayer_alarms", Context.MODE_PRIVATE)
            .getString("prayer_" + id, null);
        if (stored != null) {
            try {
                String[] p = stored.split("\\|", 3);
                if (p.length == 3) PrayerAlarmScheduler.scheduleNext(context, id, p[0],
                    Integer.parseInt(p[1]), Integer.parseInt(p[2]));
            } catch (Exception ignored) { }
        }
    }
}
package ir.nooralquran.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.Context;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

public class AdhanPlaybackService extends Service {
    public static final String ACTION_PLAY = "ir.nooralquran.app.action.PLAY_ADHAN";
    public static final String ACTION_STOP = "ir.nooralquran.app.action.STOP_ADHAN";
    private static final String CHANNEL = "noor_adhan_playback";
    private static final int NOTIFICATION_ID = 4810;
    private MediaPlayer player;

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopPlayback();
            return START_NOT_STICKY;
        }
        int prayerId = intent == null ? 0 : intent.getIntExtra("prayer_id", 0);
        String label = intent == null ? "اذان" : intent.getStringExtra("prayer_label");
        if (label == null) label = "اذان";
        createChannel();
        Notification notification = buildNotification(label);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            startAudio(prayerId);
        } catch (Exception error) {
            stopPlayback();
        }
        return START_NOT_STICKY;
    }

    private void startAudio(int prayerId) throws Exception {
        if (player != null) {
            player.release();
            player = null;
        }
        String key = prayerId == 1 ? "adhan_audio_uri_fajr" : "adhan_audio_uri_other";
        String selected = getSharedPreferences("noor_prayer_alarms", MODE_PRIVATE).getString(key, null);
        Uri audio = selected == null ? RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) : Uri.parse(selected);
        if (audio == null) audio = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        player = new MediaPlayer();
        player.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
        player.setAudioAttributes(new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build());
        player.setDataSource(this, audio);
        player.setOnCompletionListener(mp -> stopPlayback());
        player.setOnErrorListener((mp, what, extra) -> { stopPlayback(); return true; });
        player.prepare();
        player.start();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null && manager.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel channel = new NotificationChannel(CHANNEL, "پخش اذان نور", NotificationManager.IMPORTANCE_LOW);
                channel.setDescription("پخش مستقل صدای اذان در زمان نماز");
                channel.setSound(null, null);
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String label) {
        Intent stop = new Intent(this, AdhanPlaybackService.class).setAction(ACTION_STOP);
        PendingIntent stopIntent = PendingIntent.getService(this, 4811, stop,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent openIntent = open == null ? null : PendingIntent.getActivity(this, 4812, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        builder.setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("نورالقرآن — پخش اذان")
            .setContentText("در حال پخش: " + label)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "توقف", stopIntent);
        if (openIntent != null) builder.setContentIntent(openIntent);
        return builder.build();
    }

    private void stopPlayback() {
        if (player != null) {
            try { if (player.isPlaying()) player.stop(); } catch (Exception ignored) { }
            player.release();
            player = null;
        }
        try { stopForeground(true); } catch (Exception ignored) { }
        stopSelf();
    }

    @Override public void onDestroy() {
        if (player != null) {
            try { if (player.isPlaying()) player.stop(); } catch (Exception ignored) { }
            player.release();
            player = null;
        }
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
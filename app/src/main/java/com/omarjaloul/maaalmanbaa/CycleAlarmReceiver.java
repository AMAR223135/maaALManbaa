package com.omarjaloul.maaalmanbaa;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class CycleAlarmReceiver extends BroadcastReceiver {
    public static final String EXTRA_TARGET_TIME = "target_time";
    public static final String EXTRA_IS_SNOOZE = "is_snooze";
    public static final String CHANNEL_ID = "cycle_alarm_v2";
    public static final int NOTIFICATION_ID = 2001;
    private static final int REQUEST_MAIN = 1001;
    private static final int REQUEST_SNOOZE = 1002;
    private static final long EARLY_MINUTES = 15L;
    private static final long SNOOZE_MINUTES = 5L;

    @Override public void onReceive(Context context, Intent intent) {
        long target = intent != null ? intent.getLongExtra(EXTRA_TARGET_TIME, 0L) : 0L;
        boolean snooze = intent != null && intent.getBooleanExtra(EXTRA_IS_SNOOZE, false);
        if (target <= 0L) target = nextCycle(context);

        createChannel(context);
        showAlarmNotification(context, target, snooze);

        // بعد إطلاق التنبيه الحالي، جدولة التنبيه الذي يخص الدورة التي تليه.
        // لا نعيد جدولة دورة جديدة عند تنبيه التأجيل.
        if (!snooze) {
            long duration = context.getSharedPreferences(MainActivity.PREF, Context.MODE_PRIVATE)
                    .getLong("duration", MainActivity.DEFAULT_DURATION);
            if (duration > 0L) scheduleForTarget(context, target + duration);
        }
    }

    public static void scheduleForTarget(Context context, long targetTime) {
        long triggerAt = targetTime - EARLY_MINUTES * 60_000L;
        if (triggerAt <= System.currentTimeMillis()) return;
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms()) return;

        Intent alarmIntent = new Intent(context, CycleAlarmReceiver.class);
        alarmIntent.putExtra(EXTRA_TARGET_TIME, targetTime);
        alarmIntent.putExtra(EXTRA_IS_SNOOZE, false);
        PendingIntent pending = PendingIntent.getBroadcast(context, REQUEST_MAIN, alarmIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (Build.VERSION.SDK_INT >= 23) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending);
        } else {
            manager.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pending);
        }
    }

    public static void scheduleNext(Context context) {
        long target = nextCycle(context);
        scheduleForTarget(context, target);
    }

    private static long nextCycle(Context context) {
        android.content.SharedPreferences prefs = context.getSharedPreferences(MainActivity.PREF, Context.MODE_PRIVATE);
        long start = prefs.getLong("start", MainActivity.DEFAULT_START);
        long duration = prefs.getLong("duration", MainActivity.DEFAULT_DURATION);
        long now = System.currentTimeMillis();
        if (duration <= 0L || now < start) return start;
        return start + (((now - start) / duration) + 1L) * duration;
    }

    public static void scheduleSnooze(Context context, long targetTime) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms()) return;
        Intent intent = new Intent(context, CycleAlarmReceiver.class);
        intent.putExtra(EXTRA_TARGET_TIME, targetTime);
        intent.putExtra(EXTRA_IS_SNOOZE, true);
        PendingIntent pending = PendingIntent.getBroadcast(context, REQUEST_SNOOZE, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        long at = System.currentTimeMillis() + SNOOZE_MINUTES * 60_000L;
        if (Build.VERSION.SDK_INT >= 23) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
        else manager.setExact(AlarmManager.RTC_WAKEUP, at, pending);
    }

    private void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmSound == null) alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes audio = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "منبّه موعد الدور", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("تنبيه صوتي قبل موعد دورة المياه بـ 15 دقيقة");
        channel.setSound(alarmSound, audio);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 700, 400, 700, 400});
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    private void showAlarmNotification(Context context, long target, boolean snooze) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        Intent screen = new Intent(context, AlarmActivity.class);
        screen.putExtra(EXTRA_TARGET_TIME, target);
        screen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent fullScreen = PendingIntent.getActivity(context, 2002, screen,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String date = new SimpleDateFormat("EEEE dd/MM/yyyy - hh:mm a", new Locale("ar")).format(new Date(target));
        String title = snooze ? "تذكير مؤجل - عين المقطع" : "حان وقت الاستعداد للدور - عين المقطع";
        String message = (snooze ? "تم تأجيل التنبيه. " : "بقي 15 دقيقة على الدور القادم. ") + date;

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(context, CHANNEL_ID)
                : new Notification.Builder(context);
        if (Build.VERSION.SDK_INT < 26) {
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            builder.setSound(sound).setVibrate(new long[]{0, 700, 400, 700, 400});
        }
        builder.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(new Notification.BigTextStyle().bigText(message))
                .setCategory(Notification.CATEGORY_ALARM)
                .setPriority(Notification.PRIORITY_MAX)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(fullScreen)
                .setFullScreenIntent(fullScreen, true);
        manager.notify(NOTIFICATION_ID, builder.build());
    }
}

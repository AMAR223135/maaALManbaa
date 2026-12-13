import fs from 'node:fs';
import path from 'node:path';

const projectRoot = process.cwd();
const androidRoot = path.resolve(projectRoot, 'android');
const manifestPath = path.join(androidRoot, 'app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  throw new Error('لم يتم العثور على AndroidManifest.xml. نفّذ npx cap add android أولاً.');
}

const appId = 'dz.omardjaloul.alain';
const javaRoot = path.join(androidRoot, 'app/src/main/java');
const packageDir = path.join(javaRoot, ...appId.split('.'));
const alarmDir = path.join(packageDir, 'alarm');
fs.mkdirSync(alarmDir, { recursive: true });

const files = {
  'CycleAlarmPlugin.java': String.raw`package dz.omardjaloul.alain;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.CapacitorPlugin;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;

import dz.omardjaloul.alain.alarm.AlarmScheduler;

@CapacitorPlugin(name = "CycleAlarm")
public class CycleAlarmPlugin extends Plugin {

    @PluginMethod
    public void checkAccess(PluginCall call) {
        Context context = getContext();
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        NotificationManager notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);

        boolean notificationsGranted = Build.VERSION.SDK_INT < 33
            || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        boolean exactAlarmGranted = Build.VERSION.SDK_INT < 31
            || (alarmManager != null && alarmManager.canScheduleExactAlarms());
        boolean fullScreenGranted = Build.VERSION.SDK_INT < 34
            || (notificationManager != null && notificationManager.canUseFullScreenIntent());

        JSObject result = new JSObject();
        result.put("notificationsGranted", notificationsGranted);
        result.put("exactAlarmGranted", exactAlarmGranted);
        result.put("fullScreenGranted", fullScreenGranted);
        call.resolve(result);
    }

    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 31) {
            Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(intent);
                call.resolve();
            } catch (Exception error) {
                call.reject("تعذر فتح إعداد المنبهات والتذكيرات.", error);
            }
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(intent);
                call.resolve();
            } catch (Exception error) {
                call.reject("تعذر فتح إعداد العرض بملء الشاشة.", error);
            }
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        JSArray alarms = call.getArray("alarms");
        if (alarms == null) {
            call.reject("لم تصل قائمة مواعيد المنبه.");
            return;
        }
        try {
            long intervalMs = call.getData().optLong("intervalMs", 0L);
            AlarmScheduler.replace(getContext(), alarms, intervalMs);
            JSObject result = new JSObject();
            result.put("scheduled", alarms.length());
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject("يلزم السماح للتطبيق باستخدام المنبهات والتذكيرات.", error);
        } catch (Exception error) {
            call.reject("تعذر جدولة المنبهات.", error);
        }
    }

    @PluginMethod
    public void cancelAll(PluginCall call) {
        try {
            AlarmScheduler.cancelAll(getContext());
            call.resolve();
        } catch (Exception error) {
            call.reject("تعذر إلغاء المنبهات السابقة.", error);
        }
    }
}
`,
  'AlarmScheduler.java': String.raw`package dz.omardjaloul.alain.alarm;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import dz.omardjaloul.alain.MainActivity;
import com.getcapacitor.JSArray;

import org.json.JSONArray;
import org.json.JSONObject;

public final class AlarmScheduler {
    static final String PREFS = "ain_moqta_alarms";
    static final String PREFS_KEY = "scheduled_alarms";
    static final String PREFS_INTERVAL_KEY = "cycle_interval_ms";
    static final String PREFS_SNOOZE_KEY = "snooze_alarm";
    static final String EXTRA_ID = "alarm_id";
    static final String EXTRA_TITLE = "alarm_title";
    static final String EXTRA_BODY = "alarm_body";

    private AlarmScheduler() { }

    public static synchronized void replace(Context context, JSArray alarms, long intervalMs) throws Exception {
        cancelStored(context, true);
        cancelSnooze(context, true);
        JSONArray copy = new JSONArray();
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject item = alarms.getJSONObject(i);
            copy.put(item);
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(PREFS_KEY, copy.toString())
            .putLong(PREFS_INTERVAL_KEY, intervalMs)
            .apply();
        for (int i = 0; i < copy.length(); i++) {
            scheduleFromJson(context, copy.getJSONObject(i));
        }
    }

    public static synchronized void cancelAll(Context context) {
        cancelStored(context, true);
        cancelSnooze(context, true);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().remove(PREFS_KEY).remove(PREFS_INTERVAL_KEY).apply();
    }

    private static void cancelStored(Context context, boolean cancelNotifications) {
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREFS_KEY, "[]");
        try {
            JSONArray alarms = new JSONArray(saved);
            AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            for (int i = 0; i < alarms.length(); i++) {
                JSONObject item = alarms.optJSONObject(i);
                if (item == null) continue;
                int id = item.optInt("id", -1);
                if (id >= 0) {
                    PendingIntent pending = alarmPendingIntent(context, id, "", "", PendingIntent.FLAG_NO_CREATE);
                    if (pending != null && manager != null) {
                        manager.cancel(pending);
                        pending.cancel();
                    }
                    if (cancelNotifications) {
                        android.app.NotificationManager notifications =
                            (android.app.NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                        if (notifications != null) notifications.cancel(id);
                    }
                }
            }
        } catch (Exception ignored) { }
    }

    public static void rescheduleStored(Context context) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms()) return;
        cancelStored(context, false);
        cancelSnooze(context, false);
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREFS_KEY, "[]");
        try {
            JSONArray alarms = new JSONArray(saved);
            for (int i = 0; i < alarms.length(); i++) {
                JSONObject item = alarms.optJSONObject(i);
                if (item != null) scheduleFromJson(context, item);
            }
            String snooze = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(PREFS_SNOOZE_KEY, null);
            if (snooze != null) scheduleFromJson(context, new JSONObject(snooze));
        } catch (Exception ignored) { }
    }

    public static void scheduleSnooze(Context context, int id, String title, String body) {
        long at = System.currentTimeMillis() + (5L * 60L * 1000L);
        try {
            JSONObject snooze = new JSONObject();
            snooze.put("id", id);
            snooze.put("at", at);
            snooze.put("title", title);
            snooze.put("body", body);
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(PREFS_SNOOZE_KEY, snooze.toString()).apply();
        } catch (Exception ignored) { }
        scheduleOne(context, id, at, title, body);
    }

    public static void clearSnoozeIfMatches(Context context, int id) {
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREFS_SNOOZE_KEY, null);
        if (saved == null) return;
        try {
            JSONObject snooze = new JSONObject(saved);
            if (snooze.optInt("id", -1) == id) {
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit().remove(PREFS_SNOOZE_KEY).apply();
            }
        } catch (Exception ignored) { }
    }

    private static void cancelSnooze(Context context, boolean clearStored) {
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREFS_SNOOZE_KEY, null);
        if (saved != null) {
            try {
                JSONObject snooze = new JSONObject(saved);
                int id = snooze.optInt("id", -1);
                if (id >= 0) {
                    PendingIntent pending = alarmPendingIntent(context, id, "", "", PendingIntent.FLAG_NO_CREATE);
                    AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
                    if (pending != null && manager != null) {
                        manager.cancel(pending);
                        pending.cancel();
                    }
                    if (clearStored) {
                        android.app.NotificationManager notifications =
                            (android.app.NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                        if (notifications != null) notifications.cancel(id);
                    }
                }
            } catch (Exception ignored) { }
        }
        if (clearStored) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().remove(PREFS_SNOOZE_KEY).apply();
        }
    }

    public static void advanceAfterTrigger(Context context, int triggeredId) {
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREFS_KEY, "[]");
        long interval = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getLong(PREFS_INTERVAL_KEY, 0L);
        if (interval <= 0) return;
        try {
            JSONArray oldList = new JSONArray(saved);
            JSONArray nextList = new JSONArray();
            boolean found = false;
            int newestId = -1;
            long newestAt = Long.MIN_VALUE;
            for (int i = 0; i < oldList.length(); i++) {
                JSONObject item = oldList.optJSONObject(i);
                if (item == null) continue;
                int id = item.optInt("id", -1);
                long at = item.optLong("at", 0L);
                if (id == triggeredId) {
                    found = true;
                    continue;
                }
                nextList.put(item);
                if (at > newestAt) {
                    newestAt = at;
                    newestId = id;
                }
            }
            if (!found || newestId < 0 || newestAt == Long.MIN_VALUE) return;
            JSONObject newest = oldList.optJSONObject(oldList.length() - 1);
            String title = newest == null ? "عين المقطع – عمر جلول" : newest.optString("title", "عين المقطع – عمر جلول");
            String body = newest == null ? "حان موعد الاستعداد للدور!" : newest.optString("body", "حان موعد الاستعداد للدور!");
            int newId = newestId + 1;
            long newAt = newestAt + interval;
            JSONObject added = new JSONObject();
            added.put("id", newId);
            added.put("at", newAt);
            added.put("title", title);
            added.put("body", body);
            nextList.put(added);
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(PREFS_KEY, nextList.toString()).apply();
            scheduleOne(context, newId, newAt, title, body);
        } catch (Exception ignored) { }
    }

    private static void scheduleFromJson(Context context, JSONObject item) {
        int id = item.optInt("id", -1);
        long at = item.optLong("at", 0L);
        String title = item.optString("title", "عين المقطع – عمر جلول");
        String body = item.optString("body", "حان موعد الاستعداد للدور.");
        if (id >= 0) scheduleOne(context, id, at, title, body);
    }

    private static void scheduleOne(Context context, int id, long at, String title, String body) {
        if (at <= System.currentTimeMillis()) return;
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        Intent receiver = new Intent(context, AlarmReceiver.class);
        receiver.putExtra(EXTRA_ID, id);
        receiver.putExtra(EXTRA_TITLE, title);
        receiver.putExtra(EXTRA_BODY, body);
        PendingIntent pending = PendingIntent.getBroadcast(
            context, id, receiver,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Intent showApp = new Intent(context, MainActivity.class);
        PendingIntent showIntent = PendingIntent.getActivity(
            context, id + 1000000, showApp,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        AlarmManager.AlarmClockInfo alarmClockInfo = new AlarmManager.AlarmClockInfo(at, showIntent);
        manager.setAlarmClock(alarmClockInfo, pending);
    }

    private static PendingIntent alarmPendingIntent(Context context, int id, String title, String body, int extraFlags) {
        Intent receiver = new Intent(context, AlarmReceiver.class);
        receiver.putExtra(EXTRA_ID, id);
        receiver.putExtra(EXTRA_TITLE, title);
        receiver.putExtra(EXTRA_BODY, body);
        int flags = extraFlags;
        if (extraFlags != PendingIntent.FLAG_NO_CREATE) {
            flags |= PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, id, receiver, flags);
    }
}
`,
  'AlarmReceiver.java': String.raw`package dz.omardjaloul.alain.alarm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.app.KeyguardManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import dz.omardjaloul.alain.R;

public class AlarmReceiver extends BroadcastReceiver {
    public static final String CHANNEL_ID = "ain-alarm-channel-v1";
    public static final String ACTION_STOP = "dz.omardjaloul.alain.action.STOP_ALARM";
    public static final String ACTION_SNOOZE = "dz.omardjaloul.alain.action.SNOOZE_ALARM";

    @Override
    public void onReceive(Context context, Intent intent) {
        int id = intent.getIntExtra(AlarmScheduler.EXTRA_ID, 730000);
        String title = intent.getStringExtra(AlarmScheduler.EXTRA_TITLE);
        String body = intent.getStringExtra(AlarmScheduler.EXTRA_BODY);
        if (title == null) title = "عين المقطع – عمر جلول";
        if (body == null) body = "حان موعد الاستعداد للدور!";
        AlarmScheduler.clearSnoozeIfMatches(context, id);
        AlarmScheduler.advanceAfterTrigger(context, id);

        createChannel(context);

        Intent screen = new Intent(context, AlarmActivity.class);
        screen.putExtra(AlarmScheduler.EXTRA_ID, id);
        screen.putExtra(AlarmScheduler.EXTRA_TITLE, title);
        screen.putExtra(AlarmScheduler.EXTRA_BODY, body);
        screen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent fullScreen = PendingIntent.getActivity(
            context, id, screen,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent stop = actionPendingIntent(context, id, title, body, ACTION_STOP, id * 10 + 1);
        PendingIntent snooze = actionPendingIntent(context, id, title, body, ACTION_SNOOZE, id * 10 + 2);

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(context, CHANNEL_ID)
            : new Notification.Builder(context);
        KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        boolean deviceLocked = keyguard != null && keyguard.isKeyguardLocked();
        NotificationManager notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean fullScreenAllowed = Build.VERSION.SDK_INT < 34 ||
            (notificationManager != null && notificationManager.canUseFullScreenIntent());

        builder.setSmallIcon(R.drawable.ic_stat_icon)
            .setContentTitle("عين المقطع – عمر جلول")
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setPriority(Notification.PRIORITY_MAX)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(fullScreen)
            .setFullScreenIntent(fullScreen, true)
            .setSilent(deviceLocked && fullScreenAllowed)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "إيقاف", stop)
            .addAction(android.R.drawable.ic_lock_idle_alarm, "تأجيل 5 دقائق", snooze);

        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(id, builder.build());
    }

    private static PendingIntent actionPendingIntent(Context context, int alarmId, String title,
                                                     String body, String action, int requestCode) {
        Intent intent = new Intent(context, AlarmActionReceiver.class);
        intent.setAction(action);
        intent.putExtra(AlarmScheduler.EXTRA_ID, alarmId);
        intent.putExtra(AlarmScheduler.EXTRA_TITLE, title);
        intent.putExtra(AlarmScheduler.EXTRA_BODY, body);
        return PendingIntent.getBroadcast(context, requestCode, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "منبّه عين المقطع", NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("منبّه صوتي قبل موعد دورة المياه بخمس عشرة دقيقة");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 800, 400, 800, 400, 1200});
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmSound == null) alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(alarmSound, attributes);
        manager.createNotificationChannel(channel);
    }
}
`,
  'AlarmActionReceiver.java': String.raw`package dz.omardjaloul.alain.alarm;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class AlarmActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        int id = intent.getIntExtra(AlarmScheduler.EXTRA_ID, 730000);
        String title = intent.getStringExtra(AlarmScheduler.EXTRA_TITLE);
        String body = intent.getStringExtra(AlarmScheduler.EXTRA_BODY);
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(id);
        if (AlarmReceiver.ACTION_SNOOZE.equals(intent.getAction())) {
            AlarmScheduler.scheduleSnooze(context, id,
                title == null ? "عين المقطع – عمر جلول" : title,
                body == null ? "حان موعد الاستعداد للدور!" : body);
        }
    }
}
`,
  'BootReceiver.java': String.raw`package dz.omardjaloul.alain.alarm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? "" : intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || Intent.ACTION_TIME_CHANGED.equals(action)
            || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
            || "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED".equals(action)) {
            AlarmScheduler.rescheduleStored(context);
        }
    }
}
`,
  'AlarmActivity.java': String.raw`package dz.omardjaloul.alain.alarm;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.graphics.Color;
import android.graphics.Typeface;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class AlarmActivity extends Activity {
    private MediaPlayer player;
    private int alarmId;
    private String alarmTitle;
    private String alarmBody;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        alarmId = getIntent().getIntExtra(AlarmScheduler.EXTRA_ID, 730000);
        alarmTitle = getIntent().getStringExtra(AlarmScheduler.EXTRA_TITLE);
        alarmBody = getIntent().getStringExtra(AlarmScheduler.EXTRA_BODY);
        if (alarmTitle == null) alarmTitle = "عين المقطع – عمر جلول";
        if (alarmBody == null) alarmBody = "حان موعد الاستعداد للدور!";

        AlarmReceiver.createChannel(this);
        buildScreen();
        startAlarmSound();
    }

    private void buildScreen() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(28), dp(30), dp(28), dp(30));
        root.setBackgroundColor(Color.rgb(4, 49, 78));

        TextView brand = new TextView(this);
        brand.setText("💧  عين المقطع");
        brand.setTextColor(Color.WHITE);
        brand.setTextSize(28);
        brand.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        brand.setGravity(Gravity.CENTER);
        root.addView(brand, matchWrap());

        TextView owner = new TextView(this);
        owner.setText("عمر جلول");
        owner.setTextColor(Color.rgb(173, 224, 246));
        owner.setTextSize(16);
        owner.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams ownerParams = matchWrap();
        ownerParams.bottomMargin = dp(48);
        root.addView(owner, ownerParams);

        TextView heading = new TextView(this);
        heading.setText("حان موعد الاستعداد للدور!");
        heading.setTextColor(Color.WHITE);
        heading.setTextSize(25);
        heading.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        heading.setGravity(Gravity.CENTER);
        root.addView(heading, matchWrap());

        TextView detail = new TextView(this);
        detail.setText(alarmBody);
        detail.setTextColor(Color.rgb(211, 239, 250));
        detail.setTextSize(17);
        detail.setGravity(Gravity.CENTER);
        detail.setPadding(0, dp(18), 0, dp(38));
        root.addView(detail, matchWrap());

        Button stop = new Button(this);
        stop.setText("إيقاف المنبّه");
        stop.setTextSize(18);
        stop.setOnClickListener(v -> stopAndFinish());
        root.addView(stop, buttonParams());

        Button snooze = new Button(this);
        snooze.setText("تأجيل 5 دقائق");
        snooze.setTextSize(16);
        snooze.setOnClickListener(v -> snoozeAndFinish());
        LinearLayout.LayoutParams snoozeParams = buttonParams();
        snoozeParams.topMargin = dp(14);
        root.addView(snooze, snoozeParams);

        TextView time = new TextView(this);
        time.setText(new SimpleDateFormat("HH:mm", Locale.getDefault()).format(new Date()));
        time.setTextColor(Color.rgb(173, 224, 246));
        time.setTextSize(16);
        time.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams timeParams = matchWrap();
        timeParams.topMargin = dp(36);
        root.addView(time, timeParams);

        setContentView(root);
    }

    private void startAlarmSound() {
        try {
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            player = new MediaPlayer();
            player.setDataSource(this, sound);
            player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            player.setLooping(true);
            player.prepare();
            player.start();
        } catch (Exception error) {
            stopPlayer();
        }
    }

    private void stopAndFinish() {
        stopPlayer();
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(alarmId);
        finish();
    }

    private void snoozeAndFinish() {
        stopPlayer();
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(alarmId);
        AlarmScheduler.scheduleSnooze(this, alarmId, alarmTitle, alarmBody);
        finish();
    }

    private void stopPlayer() {
        if (player != null) {
            try { if (player.isPlaying()) player.stop(); } catch (Exception ignored) { }
            player.release();
            player = null;
        }
    }

    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private LinearLayout.LayoutParams buttonParams() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(58));
        return params;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        stopPlayer();
        super.onDestroy();
    }
}
`
};

for (const [name, contents] of Object.entries(files)) {
  fs.writeFileSync(path.join(packageDir, name), contents, 'utf8');
}

// Register the Capacitor bridge plugin in the generated MainActivity.
const mainActivityPath = path.join(packageDir, 'MainActivity.java');
if (!fs.existsSync(mainActivityPath)) {
  throw new Error('لم يتم العثور على MainActivity.java في حزمة Android المولدة.');
}
let mainActivity = fs.readFileSync(mainActivityPath, 'utf8');
if (!mainActivity.includes('registerPlugin(CycleAlarmPlugin.class)')) {
  if (!mainActivity.includes('import android.os.Bundle;')) {
    mainActivity = mainActivity.replace(/(package [^;]+;\s*)/, `$1\nimport android.os.Bundle;\n`);
  }
  if (!mainActivity.includes('import dz.omardjaloul.alain.CycleAlarmPlugin;')) {
    mainActivity = mainActivity.replace(/(package [^;]+;\s*)/, `$1\nimport dz.omardjaloul.alain.CycleAlarmPlugin;\n`);
  }
  if (/public void onCreate\(Bundle savedInstanceState\)/.test(mainActivity)) {
    mainActivity = mainActivity.replace(/(public void onCreate\(Bundle savedInstanceState\)\s*\{)/,
      '$1\n        registerPlugin(CycleAlarmPlugin.class);');
  } else {
    mainActivity = mainActivity.replace(/}\s*$/, `
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CycleAlarmPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`);
  }
  fs.writeFileSync(mainActivityPath, mainActivity, 'utf8');
}

// Add required permissions and Android components to the generated manifest.
const manifestPermissions = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK'
];
let xml = fs.readFileSync(manifestPath, 'utf8');
for (const permission of manifestPermissions) {
  if (!xml.includes(permission)) {
    xml = xml.replace(/<application\b/, `    <uses-permission android:name="${permission}" />\n    <application`);
  }
}
const componentBlock = `
        <activity
            android:name="dz.omardjaloul.alain.alarm.AlarmActivity"
            android:exported="false"
            android:excludeFromRecents="true"
            android:launchMode="singleTop"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:theme="@android:style/Theme.Material.Light.NoActionBar" />
        <receiver
            android:name="dz.omardjaloul.alain.alarm.AlarmReceiver"
            android:enabled="true"
            android:exported="false" />
        <receiver
            android:name="dz.omardjaloul.alain.alarm.AlarmActionReceiver"
            android:enabled="true"
            android:exported="false" />
        <receiver
            android:name="dz.omardjaloul.alain.alarm.BootReceiver"
            android:enabled="true"
            android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>
`;
if (!xml.includes('dz.omardjaloul.alain.alarm.AlarmActivity')) {
  xml = xml.replace(/<application\b[^>]*>/, (match) => `${match}${componentBlock}`);
}
fs.writeFileSync(manifestPath, xml, 'utf8');

// Ensure a valid white monochrome status-bar icon exists for the alarm notification.
const drawableDir = path.resolve(androidRoot, 'app/src/main/res/drawable');
fs.mkdirSync(drawableDir, { recursive: true });
const icon = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF"
        android:pathData="M12,2 C9,7 5,10.5 5,15 C5,19.1 8.1,22 12,22 C15.9,22 19,19.1 19,15 C19,10.5 15,7 12,2 Z" />
</vector>`;
fs.writeFileSync(path.join(drawableDir, 'ic_stat_icon.xml'), icon, 'utf8');
console.log('تم إنشاء المنبّه الأصلي: شاشة كاملة، صوت متكرر، إيقاف، تأجيل، وإعادة الجدولة بعد إعادة تشغيل الهاتف.');

package com.omarjaloul.maaalmanbaa;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class AlarmActivity extends Activity {
    private MediaPlayer player;
    private Vibrator vibrator;
    private long targetTime;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        showOverLockScreen();
        targetTime = getIntent().getLongExtra(CycleAlarmReceiver.EXTRA_TARGET_TIME, 0L);
        buildScreen();
        startAlarmSound();
        startVibration();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        targetTime = intent.getLongExtra(CycleAlarmReceiver.EXTRA_TARGET_TIME, targetTime);
    }

    private void showOverLockScreen() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
    }

    private void buildScreen() {
        int blue = Color.rgb(5, 72, 125);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(24), dp(24), dp(24), dp(24));
        root.setBackgroundColor(Color.rgb(7, 55, 91));

        TextView title = label("عين المقطع", 28, Color.WHITE, true);
        root.addView(title, new LinearLayout.LayoutParams(-1, dp(58)));
        TextView alarm = label("حان وقت الاستعداد للدور!", 23, Color.WHITE, true);
        root.addView(alarm, new LinearLayout.LayoutParams(-1, dp(64)));
        TextView lead = label("بقي 15 دقيقة على موعد الدور", 18, Color.rgb(151, 222, 255), true);
        root.addView(lead, new LinearLayout.LayoutParams(-1, dp(52)));
        String date = targetTime > 0
                ? new SimpleDateFormat("EEEE dd/MM/yyyy - hh:mm a", new Locale("fr")).format(new Date(targetTime))
                : "موعد الدورة القادمة";
        TextView dateView = label(date, 17, Color.WHITE, false);
        root.addView(dateView, new LinearLayout.LayoutParams(-1, dp(64)));

        Button stop = new Button(this);
        stop.setText("إيقاف المنبّه");
        stop.setTextSize(19);
        stop.setOnClickListener(v -> stopAlarmAndClose());
        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(-1, dp(58));
        buttonParams.topMargin = dp(24);
        root.addView(stop, buttonParams);

        Button snooze = new Button(this);
        snooze.setText("تأجيل 5 دقائق");
        snooze.setTextSize(17);
        snooze.setOnClickListener(v -> snoozeAndClose());
        LinearLayout.LayoutParams snoozeParams = new LinearLayout.LayoutParams(-1, dp(54));
        snoozeParams.topMargin = dp(12);
        root.addView(snooze, snoozeParams);

        TextView owner = label("إعداد وتطوير: عمر جلول", 14, Color.rgb(190, 215, 230), false);
        LinearLayout.LayoutParams ownerParams = new LinearLayout.LayoutParams(-1, dp(44));
        ownerParams.topMargin = dp(28);
        root.addView(owner, ownerParams);
        setContentView(root);
    }

    private TextView label(String value, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        if (bold) view.setTypeface(null, Typeface.BOLD);
        return view;
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private void startAlarmSound() {
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        try {
            player = new MediaPlayer();
            player.setDataSource(this, sound);
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            player.setLooping(true);
            player.setVolume(1f, 1f);
            player.prepare();
            player.start();
        } catch (IOException | RuntimeException ex) {
            releasePlayer();
        }
    }

    private void startVibration() {
        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long[] pattern = {0, 700, 400, 700, 400};
            if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            else vibrator.vibrate(pattern, 0);
        } catch (Exception ignored) { }
    }

    private void stopSoundAndVibration() {
        releasePlayer();
        if (vibrator != null) vibrator.cancel();
    }

    private void releasePlayer() {
        if (player != null) {
            try { if (player.isPlaying()) player.stop(); } catch (Exception ignored) { }
            try { player.release(); } catch (Exception ignored) { }
            player = null;
        }
    }

    private void stopAlarmAndClose() {
        stopSoundAndVibration();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(CycleAlarmReceiver.NOTIFICATION_ID);
        finish();
    }

    private void snoozeAndClose() {
        stopSoundAndVibration();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(CycleAlarmReceiver.NOTIFICATION_ID);
        CycleAlarmReceiver.scheduleSnooze(this, targetTime);
        finish();
    }

    @Override protected void onDestroy() {
        stopSoundAndVibration();
        super.onDestroy();
    }
}

package chat.veyra.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.graphics.drawable.IconCompat;
import org.json.JSONObject;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// Foreground service that owns the native incoming-call experience while the
// app is backgrounded or killed: looping ringtone, vibration pattern, and a
// NotificationCompat.CallStyle notification with native Accept/Decline
// actions plus a full-screen intent into IncomingCallActivity.
public class IncomingCallService extends Service {
    public static final String ACTION_START = "chat.veyra.mobile.INCOMING_CALL_START";
    public static final String ACTION_DISMISS = "chat.veyra.mobile.INCOMING_CALL_DISMISS";
    public static final String EXTRA_CALL_JSON = "call_json";
    public static final String EXTRA_CALL_ID = "call_id";

    static final String CHANNEL_CALLS = "veyra_incoming_calls";
    static final String CHANNEL_ONGOING = "veyra_ongoing_calls";
    static final int NOTIFICATION_ID = 4101;
    static final int ONGOING_NOTIFICATION_ID = 4102;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Ringtone ringtone;
    private Vibrator vibrator;
    private JSONObject call;
    private String callId;
    private boolean ringing;

    // Live instance (same process as manager/Telecom): lets settle paths
    // stop the ring directly instead of relying on startService, which
    // Android may reject from background contexts.
    private static volatile IncomingCallService activeInstance;

    static boolean stopActiveRing(String forCallId) {
        IncomingCallService instance = activeInstance;
        if (instance == null) return false;
        if (forCallId != null && instance.callId != null && !forCallId.equals(instance.callId)) return false;
        instance.stopRingingAndSelf();
        return true;
    }

    private final Runnable ringLoop = new Runnable() {
        @Override public void run() {
            if (!ringing || ringtone == null) return;
            try {
                ringtone.play();
            } catch (Exception ignored) {}
            handler.postDelayed(this, 26000);
        }
    };

    private final Runnable ringTimeout = new Runnable() {
        @Override public void run() {
            if (!ringing) return;
            // Local timeout: record a missed call server-side, then stop.
            final JSONObject c = call;
            new Thread(() -> CallActions.expire(getApplicationContext(), c)).start();
            stopRingingAndSelf();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { emergencyForegroundAndStop(); return START_NOT_STICKY; }
        String action = intent.getAction();
        if (ACTION_DISMISS.equals(action)) {
            // Fresh instance created by a stray dismiss (e.g. the invite
            // path's defensive stop): it owns no ring — stop WITHOUT
            // clearing pending state, which may already hold the new call.
            if (!ringing) { stopSelf(); return START_NOT_STICKY; }
            String id = intent.getStringExtra(EXTRA_CALL_ID);
            if (id == null) {
                JSONObject pending = IncomingCallManager.get(this).pendingCall();
                if (pending != null) id = pending.optString("call_id", null);
            }
            // A dismiss for a different call must not kill an active ring.
            if (id != null && callId != null && !id.equals(callId)) {
                return START_NOT_STICKY;
            }
            stopRingingAndSelf();
            return START_NOT_STICKY;
        }
        if (!ACTION_START.equals(action)) { emergencyForegroundAndStop(); return START_NOT_STICKY; }

        // Satisfy the startForegroundService contract FIRST. Android crashes
        // the process if startForeground() isn't called within ~5s of
        // startForegroundService() (ForegroundServiceDidNotStartInTime —
        // the intermittent cold-start "Veyra has stopped"), and main-thread
        // queue delays before this point are exactly what made it racy.
        // Post the bare notification now; the full CallStyle one below
        // replaces it moments later via a second startForeground() call.
        try {
            startForegroundBare();
        } catch (Throwable t) {
            Log.e("VeyraCall", "early startForeground failed", t);
        }

        try {
        stopRinging();
        String json = intent.getStringExtra(EXTRA_CALL_JSON);
        try { call = new JSONObject(json == null ? "{}" : json); }
        catch (Exception e) { call = new JSONObject(); }
        callId = call.optString("call_id", null);

        // Stale start (the call already settled on another surface before
        // this intent was delivered): never resurrect the ring. Pending
        // state is set before any presentation and cleared on settle.
        // This service was started via startForegroundService, so it MUST
        // call startForeground() before stopping — stopSelf() first crashes
        // the app (ForegroundServiceDidNotStartInTimeException).
        if (callId != null && !IncomingCallManager.get(this).isCallRinging(callId)) {
            if (callId != null) IncomingCallManager.get(this).clearPendingCall(callId);
            emergencyForegroundAndStop();
            return START_NOT_STICKY;
        }

        Notification notification;
        try {
            notification = buildIncomingNotification(call, null);
        } catch (Throwable t) {
            Log.e("VeyraCall", "buildIncomingNotification failed", t);
            emergencyForegroundAndStop();
            return START_NOT_STICKY;
        }
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification,
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            // FGS start rejected (rare on aggressive OEMs): still post the
            // notification so Accept/Decline remain reachable.
            NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification);
        }

        startRinging();
        long ttl = 40000;
        try { ttl = Long.parseLong(call.optString("ring_ttl_ms", "40000")); } catch (Exception ignored) {}
        handler.postDelayed(ringTimeout, Math.max(5000, ttl));

        // Avatar fetch is network I/O — never on the main thread (it threw
        // NetworkOnMainThreadException here and silently produced no avatar).
        // Post the notification immediately, then re-post with the bitmap.
        // Spawned after startRinging() so the captured ringing state is set.
        final JSONObject avatarCall = call;
        final String avatarCallId = callId;
        new Thread(() -> {
            try {
                Bitmap avatar = fetchAvatar(avatarCall.optString("avatar_url", ""));
                if (avatar == null || !ringing || avatarCallId == null || !avatarCallId.equals(callId)) return;
                try {
                    NotificationManagerCompat.from(this).notify(NOTIFICATION_ID,
                        buildIncomingNotification(avatarCall, avatar));
                } catch (Exception ignored) {}
            } catch (Throwable t) {
                // Errors (OOM etc.) in a bare thread still crash the process.
                Log.e("VeyraCall", "avatar fetch failed", t);
            }
        }).start();
        } catch (Throwable t) {
            // Armor: any failure in START processing degrades to the
            // emergency foreground-then-stop path, never a process crash.
            Log.e("VeyraCall", "onStartCommand START failed", t);
            emergencyForegroundAndStop();
        }
        return START_NOT_STICKY;
    }

    private void startRinging() {
        if (ringing) return;
        ringing = true;
        // Single ring owner: if the Telecom connection already claimed the
        // audible ring for this call, the service only owns UI/lifecycle —
        // sounding a second ringtone+vibration is the double-ring bug.
        if (VeyraConnectionService.isRingingFor(callId)) return;
        IncomingCallManager.markServiceRinging(callId);
        try {
            Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            ringtone = RingtoneManager.getRingtone(this, ringtoneUri);
            if (ringtone != null) {
                ringtone.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            }
        } catch (Exception ignored) {}
        handler.post(ringLoop);
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                android.os.VibratorManager vm = (android.os.VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = {0, 1000, 1000};
                if (Build.VERSION.SDK_INT >= 26) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private void stopRinging() {
        ringing = false;
        IncomingCallManager.clearServiceRinging(callId);
        handler.removeCallbacks(ringLoop);
        handler.removeCallbacks(ringTimeout);
        try { if (ringtone != null) { ringtone.stop(); ringtone = null; } } catch (Exception ignored) {}
        try { if (vibrator != null) { vibrator.cancel(); vibrator = null; } } catch (Exception ignored) {}
    }

    private void stopRingingAndSelf() {
        stopRinging();
        if (callId != null) IncomingCallManager.get(this).clearPendingCall(callId);
        NotificationManagerCompat.from(this).cancel(NOTIFICATION_ID);
        stopForeground(true);
        stopSelf();
    }

    // A service started via startForegroundService MUST call
    // startForeground() promptly, even when the intent turns out stale —
    // stopping first crashes the process (ForegroundServiceDidNotStartInTime).
    // Post a minimal foreground notification, then tear down immediately.
    // Bare notification (no CallStyle/Person/PendingIntents): the smallest
    // possible throw surface. Always typed mediaPlayback on API 29+ —
    // the untyped overload throws MissingForegroundServiceTypeException
    // on Android 14+ when the manifest declares a type, which would leave
    // the FGS-start contract unsatisfied and crash the process anyway.
    private Notification buildBareNotification() {
        return new NotificationCompat.Builder(this, CHANNEL_CALLS)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("Incoming call")
            .setContentText("Tap to answer")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .build();
    }

    private void startForegroundBare() {
        Notification bare = buildBareNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, bare,
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, bare);
        }
    }

    private void emergencyForegroundAndStop() {
        try {
            startForegroundBare();
        } catch (Throwable t) {
            Log.e("VeyraCall", "emergencyForegroundAndStop failed", t);
        }
        stopRinging();
        try { stopForeground(true); } catch (Exception ignored) {}
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) activeInstance = null;
        stopRinging();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private void createChannels() {
        ensureChannels(this);
    }

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel calls = new NotificationChannel(CHANNEL_CALLS, "Incoming calls",
            NotificationManager.IMPORTANCE_HIGH);
        calls.setDescription("Incoming voice and video calls");
        calls.setSound(null, null);
        calls.enableVibration(true);
        calls.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(calls);
        NotificationChannel ongoing = new NotificationChannel(CHANNEL_ONGOING, "Ongoing calls",
            NotificationManager.IMPORTANCE_LOW);
        ongoing.setDescription("Calls in progress");
        nm.createNotificationChannel(ongoing);
    }

    // Package-visible so IncomingCallActivity can reuse it for the avatar.
    // The URL is caller-controlled (profiles.avatar_url is owner-writable
    // and merely relayed by the server), so treat it as untrusted input:
    // https-only, no redirects, capped download, sampled decode.
    static Bitmap fetchAvatar(String url) {
        if (url == null || !url.startsWith("https://")) return null;
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            URL u = new URL(url);
            conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(1500);
            conn.setReadTimeout(1500);
            conn.setInstanceFollowRedirects(false);
            conn.connect();
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
            in = conn.getInputStream();
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(buf)) != -1) {
                total += read;
                if (total > 2 * 1024 * 1024) return null;
                out.write(buf, 0, read);
            }
            byte[] bytes = out.toByteArray();
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            int sample = 1;
            while (bounds.outWidth / (sample * 2) >= 512 && bounds.outHeight / (sample * 2) >= 512) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        } catch (Exception e) {
            return null;
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            if (conn != null) conn.disconnect();
        }
    }

    Notification buildIncomingNotification(JSONObject call, Bitmap avatar) {
        String callerName = call.optString("caller_name", "Someone");
        boolean video = call.optBoolean("video", false);
        String json = call.toString();

        Intent fullscreen = new Intent(this, IncomingCallActivity.class)
            .putExtra(IncomingCallActivity.EXTRA_CALL_JSON, json)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent fullScreenPi = PendingIntent.getActivity(this, 1001, fullscreen,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent declineIntent = new Intent(this, IncomingCallActivity.class)
            .putExtra(IncomingCallActivity.EXTRA_CALL_JSON, json)
            .putExtra(IncomingCallActivity.EXTRA_ACTION, "decline")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent declinePi = PendingIntent.getActivity(this, 1002, declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent answerIntent = new Intent(this, IncomingCallActivity.class)
            .putExtra(IncomingCallActivity.EXTRA_CALL_JSON, json)
            .putExtra(IncomingCallActivity.EXTRA_ACTION, "accept")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent answerPi = PendingIntent.getActivity(this, 1003, answerIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Person.Builder personBuilder = new Person.Builder()
            .setName(callerName)
            .setImportant(true);
        if (avatar != null) personBuilder.setIcon(IconCompat.createWithBitmap(avatar));
        Person caller = personBuilder.build();

        NotificationCompat.CallStyle callStyle = NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, answerPi);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_CALLS)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(callerName)
            .setContentText(video ? "Incoming video call" : "Incoming voice call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setStyle(callStyle)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true);
        if (avatar != null) builder.setLargeIcon(avatar);

        // Android 14+ may deny full-screen presentation; the high-importance
        // heads-up + ringtone remains the fallback automatically.
        return builder.build();
    }

    // Fallback when the foreground-service start is rejected: a plain
    // high-priority notification that still opens the call screen.
    static void postFallbackNotification(Context context, JSONObject call) {
        try {
            ensureChannels(context);
        } catch (Exception ignored) {}
        String json = call.toString();
        Intent open = new Intent(context, IncomingCallActivity.class)
            .putExtra(IncomingCallActivity.EXTRA_CALL_JSON, json)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(context, 1004, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String name = call.optString("caller_name", "Someone");
        Notification n = new NotificationCompat.Builder(context, CHANNEL_CALLS)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(name)
            .setContentText(call.optBoolean("video") ? "Incoming video call" : "Incoming voice call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setContentIntent(pi)
            .setFullScreenIntent(pi, true)
            .build();
        NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, n);
    }

    // ---- Ongoing-call notification (persistent "return to call" card) ----

    public static void showOngoingCall(Context context, String title, boolean video) {
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm != null && Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ONGOING, "Ongoing calls",
                    NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Calls in progress");
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(context, 1005, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification n = new NotificationCompat.Builder(context, CHANNEL_ONGOING)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle("Ongoing call")
                .setContentText(title)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi)
                .build();
            NotificationManagerCompat.from(context).notify(ONGOING_NOTIFICATION_ID, n);
        } catch (Exception ignored) {}
    }

    public static void clearOngoingCall(Context context) {
        try {
            NotificationManagerCompat.from(context).cancel(ONGOING_NOTIFICATION_ID);
        } catch (Exception ignored) {}
    }
}

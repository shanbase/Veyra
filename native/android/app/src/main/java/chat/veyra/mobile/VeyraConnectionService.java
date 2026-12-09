package chat.veyra.mobile;

import android.content.ComponentName;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import org.json.JSONObject;

// Self-managed Telecom ConnectionService — the same mechanism WhatsApp and
// Messenger use. When an FCM call invite arrives, the system binds this
// service and shows the REAL native incoming-call UI (answer/reject) over
// the lockscreen, on Android 8 through 16, with no full-screen-intent
// permission needed. The app owns ringtone/vibration and the backend
// accept/decline handshake.
public class VeyraConnectionService extends ConnectionService {
    private static final String ACCOUNT_ID = "veyra";
    private static VeyraConnection activeConnection;

    public static PhoneAccountHandle phoneAccountHandle(Context context) {
        return new PhoneAccountHandle(new ComponentName(context, VeyraConnectionService.class), ACCOUNT_ID);
    }

    // Registers the self-managed phone account. Idempotent — safe to call on
    // every process start (including FCM-woken ones).
    public static void ensurePhoneAccount(Context context) {
        try {
            TelecomManager tm = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return;
            PhoneAccountHandle handle = phoneAccountHandle(context);
            PhoneAccount account = PhoneAccount.builder(handle, "Veyra")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .build();
            tm.registerPhoneAccount(account);
        } catch (Throwable ignored) {}
    }

    // Returns true when the system accepted the incoming call — the native
    // Telecom UI is now responsible for answer/reject. Self-managed calling
    // requires Android 10+; older devices use the notification fallback.
    public static boolean presentIncomingCall(Context context, JSONObject call) {
        if (android.os.Build.VERSION.SDK_INT < 29) return false;
        try {
            ensurePhoneAccount(context);
            TelecomManager tm = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return false;
            Bundle extras = new Bundle();
            extras.putString("call_json", call.toString());
            tm.addNewIncomingCall(phoneAccountHandle(context), extras);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // Ends the system call UI for a call (answered elsewhere, declined,
    // cancelled, expired).
    public static void endCall(String callId) {
        if (callId == null) { endAllCalls(); return; }
        VeyraConnection conn = activeConnection;
        if (conn == null || conn.callId() == null || !conn.callId().equals(callId)) return;
        try {
            conn.setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
            conn.destroy();
        } catch (Exception ignored) {}
        activeConnection = null;
    }

    public static void endAllCalls() {
        VeyraConnection conn = activeConnection;
        activeConnection = null;
        if (conn == null) return;
        try {
            conn.setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
            conn.destroy();
        } catch (Exception ignored) {}
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        Bundle extras = request.getExtras();
        String json = extras != null ? extras.getString("call_json", "{}") : "{}";
        JSONObject call;
        try { call = new JSONObject(json); }
        catch (Exception e) { call = new JSONObject(); }
        VeyraConnection conn = new VeyraConnection(getApplicationContext(), call);
        activeConnection = conn;
        return conn;
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        // Telecom refused the call — fall back to the CallStyle notification
        // + full-screen intent path so the ring is never silently lost.
        Bundle extras = request.getExtras();
        String json = extras != null ? extras.getString("call_json", null) : null;
        if (json == null) return;
        IncomingCallManager.get(this).presentNotificationFallback(json);
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.ERROR));
    }

    static class VeyraConnection extends Connection {
        private final Context appContext;
        private final JSONObject call;
        private final Handler handler = new Handler(Looper.getMainLooper());
        private Ringtone ringtone;
        private Vibrator vibrator;
        private boolean settled;

        VeyraConnection(Context context, JSONObject call) {
            this.appContext = context;
            this.call = call;
            String name = call.optString("caller_name", "Someone");
            try {
                setCallerDisplayName(name, TelecomManager.PRESENTATION_ALLOWED);
            } catch (Exception ignored) {}
            setInitializing();
            setInitialized();
            setRinging();
            startRinging();
            long ttl = 40000;
            try { ttl = Long.parseLong(call.optString("ring_ttl_ms", "40000")); } catch (Exception ignored) {}
            handler.postDelayed(this::onRingTimeout, Math.max(5000, ttl));
        }

        String callId() {
            return call.optString("call_id", null);
        }

        private void startRinging() {
            try {
                Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
                ringtone = RingtoneManager.getRingtone(appContext, uri);
                if (ringtone != null) {
                    ringtone.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                    ringtone.play();
                }
            } catch (Exception ignored) {}
            try {
                vibrator = (Vibrator) appContext.getSystemService(Context.VIBRATOR_SERVICE);
                if (vibrator != null && vibrator.hasVibrator()) {
                    long[] pattern = {0, 1000, 1000};
                    if (android.os.Build.VERSION.SDK_INT >= 26) {
                        vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                    } else {
                        vibrator.vibrate(pattern, 0);
                    }
                }
            } catch (Exception ignored) {}
            handler.postDelayed(this::restartRingtone, 26000);
        }

        private void restartRingtone() {
            if (settled) return;
            try { if (ringtone != null) ringtone.play(); } catch (Exception ignored) {}
            handler.postDelayed(this::restartRingtone, 26000);
        }

        private void stopRinging() {
            settled = true;
            handler.removeCallbacksAndMessages(null);
            try { if (ringtone != null) { ringtone.stop(); ringtone = null; } } catch (Exception ignored) {}
            try { if (vibrator != null) { vibrator.cancel(); vibrator = null; } } catch (Exception ignored) {}
        }

        private void onRingTimeout() {
            if (settled) return;
            stopRinging();
            new Thread(() -> CallActions.expire(appContext, call)).start();
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.REJECTED));
                destroy();
            } catch (Exception ignored) {}
            if (activeConnection == this) activeConnection = null;
        }

        @Override
        public void onAnswer(int videoState) {
            stopRinging();
            setActive();
            // Keep activeConnection set: endCall(callId) must still be able
            // to disconnect the system-side call record when the user later
            // hangs up inside the app.
            new Thread(() -> CallActions.answerSystem(appContext, call)).start();
        }

        @Override
        public void onReject() {
            stopRinging();
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.REJECTED));
                destroy();
            } catch (Exception ignored) {}
            if (activeConnection == this) activeConnection = null;
            new Thread(() -> CallActions.decline(appContext, call)).start();
        }

        @Override
        public void onDisconnect() {
            stopRinging();
            try {
                setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
                destroy();
            } catch (Exception ignored) {}
            if (activeConnection == this) activeConnection = null;
            IncomingCallManager.get(appContext).dismiss(callId());
        }

        @Override
        public void onAbort() {
            onDisconnect();
        }
    }
}

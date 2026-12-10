package chat.veyra.mobile;

import android.content.ComponentName;
import android.content.Context;
import android.graphics.drawable.Icon;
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
import android.telecom.VideoProfile;
import android.util.Log;
import org.json.JSONObject;
import java.util.Arrays;

// Self-managed Telecom ConnectionService — the same mechanism WhatsApp and
// Messenger use for the system ongoing-call UI (quick-settings chip, audio
// routing). It is NOT the only incoming-call surface: many OEM default
// dialers render no UI at all for self-managed connections, so
// IncomingCallManager always also presents our own full-screen
// IncomingCallActivity (the Messenger pattern). Ringing (ringtone +
// vibration) has exactly one owner at a time — whichever of this service
// or IncomingCallService starts first claims it; every settle path stops
// both. The app owns the backend accept/decline handshake.
public class VeyraConnectionService extends ConnectionService {
    private static final String ACCOUNT_ID = "veyra";
    private static VeyraConnection activeConnection;
    // Call id this service currently owns the audible ring for (null = the
    // fallback service owns it, or nothing is ringing). IncomingCallService
    // checks this to avoid double ringtone/vibration.
    private static volatile String ringingCallId;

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
            // supportedUriSchemes("tel") + an address + video capability are
            // required by several OEM InCallUIs to present a self-managed
            // incoming call at all; without them the connection rings
            // invisibly (vibration with no answer/decline UI anywhere).
            PhoneAccount account = PhoneAccount.builder(handle, "Veyra")
                .setAddress(Uri.fromParts(PhoneAccount.SCHEME_TEL, "veyra", null))
                .setSupportedUriSchemes(Arrays.asList(PhoneAccount.SCHEME_TEL))
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED
                    | PhoneAccount.CAPABILITY_VIDEO_CALLING)
                .setIcon(Icon.createWithResource(context, android.R.drawable.sym_call_incoming))
                .build();
            tm.registerPhoneAccount(account);
        } catch (Throwable ignored) {}
    }

    // Returns true when the system accepted the incoming call — the native
    // Telecom UI is now responsible for answer/reject. Self-managed calling
    // requires Android 10+; older devices use the notification fallback.
    // Runs on a background thread: addNewIncomingCall is a synchronous
    // binder call that can block the main thread for seconds cold, which
    // delays IncomingCallService's startForeground() past the system's
    // ~5s ForegroundServiceDidNotStartInTime deadline (the cold-start
    // "Veyra has stopped" crash). Fire-and-forget: the notification
    // surface is presented unconditionally by the manager anyway.
    public static void presentIncomingCall(Context context, JSONObject call) {
        if (android.os.Build.VERSION.SDK_INT < 29) return;
        final Context appContext = context.getApplicationContext();
        final String callJson = call.toString();
        new Thread(() -> {
            try {
                ensurePhoneAccount(appContext);
                TelecomManager tm = (TelecomManager) appContext.getSystemService(Context.TELECOM_SERVICE);
                if (tm == null) return;
                Bundle extras = new Bundle();
                extras.putString("call_json", callJson);
                tm.addNewIncomingCall(phoneAccountHandle(appContext), extras);
            } catch (Exception e) {
                Log.e("VeyraCall", "presentIncomingCall failed", e);
            }
        }).start();
    }

    // Ends the system call UI for a call (answered elsewhere, declined,
    // cancelled, expired). stopRinging MUST run first: Connection.destroy()
    // does not call back into onDisconnect, so without it the repeating
    // vibration waveform and ringtone-restart loop leak forever (the
    // "keeps vibrating after decline/accept" bug).
    public static void endCall(String callId) {
        if (callId == null) { endAllCalls(); return; }
        VeyraConnection conn = activeConnection;
        if (conn == null || conn.callId() == null || !conn.callId().equals(callId)) return;
        try {
            conn.stopRinging();
            conn.setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
            conn.destroy();
        } catch (Exception ignored) {}
        if (activeConnection == conn) activeConnection = null;
    }

    public static void endAllCalls() {
        VeyraConnection conn = activeConnection;
        activeConnection = null;
        if (conn == null) return;
        try {
            conn.stopRinging();
            conn.setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
            conn.destroy();
        } catch (Exception ignored) {}
    }

    // True while this service owns the audible ring for the given call.
    // IncomingCallService consults it so only one component ever vibrates.
    public static boolean isRingingFor(String callId) {
        return callId != null && callId.equals(ringingCallId);
    }

    // Answer/reject routed from the in-app full-screen activity (or the
    // CallStyle notification) into the live Telecom connection, so every
    // surface settles through the same code path. Returns false when no
    // Telecom connection exists (caller falls back to CallActions).
    public static boolean answerActive() {
        VeyraConnection conn = activeConnection;
        if (conn == null || conn.getState() != Connection.STATE_RINGING) return false;
        try {
            conn.onAnswer(conn.call.optBoolean("video", false)
                ? VideoProfile.STATE_BIDIRECTIONAL : VideoProfile.STATE_AUDIO_ONLY);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean rejectActive() {
        VeyraConnection conn = activeConnection;
        if (conn == null || conn.getState() != Connection.STATE_RINGING) return false;
        try {
            conn.onReject();
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle connectionManagerPhoneAccount, ConnectionRequest request) {
        // Armor: never crash the process from a Telecom callback; a failed
        // connection routes to onCreateIncomingConnectionFailed, which
        // presents the notification fallback (already presenting anyway).
        try {
            Bundle extras = request.getExtras();
            String json = extras != null ? extras.getString("call_json", "{}") : "{}";
            JSONObject call;
            try { call = new JSONObject(json); }
            catch (Exception e) { call = new JSONObject(); }
        // Stale presentation: Telecom binding is async — if the user already
        // settled this call on the in-app activity/notification, pending
        // state is gone. Return a silently-disconnected connection (never
        // ring, never the failed-connection path, which would re-present
        // the ring via the fallback) and don't touch activeConnection.
        boolean stale = !IncomingCallManager.get(this).isCallRinging(call.optString("call_id", null));
        VeyraConnection conn = new VeyraConnection(getApplicationContext(), call, stale);
        if (stale) return conn;
        VeyraConnection previous = activeConnection;
        activeConnection = conn;
        if (previous != null && previous != conn) {
            // A new ring supersedes any leaked previous connection: stop its
            // ring before destroying it, or its vibrator runs forever.
            try {
                previous.stopRinging();
                previous.setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
                previous.destroy();
            } catch (Exception ignored) {}
        }
            return conn;
        } catch (Throwable t) {
            Log.e("VeyraCall", "onCreateIncomingConnection failed", t);
            return Connection.createFailedConnection(new DisconnectCause(DisconnectCause.ERROR));
        }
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
            this(context, call, false);
        }

        VeyraConnection(Context context, JSONObject call, boolean stale) {
            this.appContext = context;
            this.call = call;
            String name = call.optString("caller_name", "Someone");
            try {
                setCallerDisplayName(name, TelecomManager.PRESENTATION_ALLOWED);
            } catch (Exception ignored) {}
            try {
                setConnectionCapabilities(Connection.CAPABILITY_MUTE
                    | Connection.CAPABILITY_HOLD);
                setVideoState(call.optBoolean("video", false)
                    ? VideoProfile.STATE_BIDIRECTIONAL : VideoProfile.STATE_AUDIO_ONLY);
            } catch (Exception ignored) {}
            setInitializing();
            setInitialized();
            if (stale) {
                // Already settled elsewhere: never ring; disconnect quietly
                // once Telecom has registered the returned connection.
                settled = true;
                try { setDisconnected(new DisconnectCause(DisconnectCause.REJECTED)); } catch (Exception ignored) {}
                handler.postDelayed(() -> {
                    try { destroy(); } catch (Exception ignored) {}
                }, 0);
                return;
            }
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
            // Single ring owner: if IncomingCallService claimed the ring
            // first, stay silent here (Telecom state still rings so system
            // UI/audio routing work). Claim the flag only when we actually
            // sound the ringtone/vibration.
            if (IncomingCallManager.get(appContext).isServiceRinging(callId())) return;
            ringingCallId = callId();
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

        // Package-visible: static end/teardown paths must be able to stop
        // the ring (destroy() alone never re-enters onDisconnect).
        void stopRinging() {
            settled = true;
            if (callId() != null && callId().equals(ringingCallId)) ringingCallId = null;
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
            IncomingCallManager.get(appContext).onConnectionSettled(callId());
        }

        @Override
        public void onAnswer(int videoState) {
            stopRinging();
            setActive();
            // Stop the fallback service ring + full-screen activity: the
            // connection stays alive (system ongoing-call UI), the other
            // surfaces must not keep ringing/showing.
            IncomingCallManager.get(appContext).onConnectionSettled(callId());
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
            IncomingCallManager.get(appContext).onConnectionSettled(callId());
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

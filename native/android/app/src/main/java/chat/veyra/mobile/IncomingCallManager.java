package chat.veyra.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.Intent;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Map;

// Owns the pending incoming call and the accepted-call handoff between the
// native layer and the Capacitor WebView. State is persisted in
// SharedPreferences so an Accept survives a cold app start.
public class IncomingCallManager {
    private static final String PREFS = "veyra_call_state";
    private static final String KEY_PENDING = "pending_call";
    private static final String KEY_ACCEPTED = "accepted_call";
    private static IncomingCallManager instance;

    private final Context appContext;
    private String activeCallId;

    private IncomingCallManager(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public static synchronized IncomingCallManager get(Context context) {
        if (instance == null) instance = new IncomingCallManager(context);
        return instance;
    }

    public boolean hasActiveCall() {
        return activeCallId != null;
    }

    public String activeCallId() {
        return activeCallId;
    }

    private SharedPreferences prefs() {
        return appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public void onCallInvite(Map<String, String> data) {
        // Foreground: the React incoming-call screen owns the UX (and the
        // ringtone) — the call_sessions broadcast reaches it directly.
        if (VeyraApp.isAppForeground()) return;
        String callId = data.get("call_id");
        if (callId == null || callId.isEmpty()) return;
        if (callId.equals(activeCallId)) return; // duplicate FCM delivery

        stopRinging();
        JSONObject call = new JSONObject();
        try {
            call.put("call_id", callId);
            call.put("conversation_id", data.get("conversation_id"));
            call.put("video", "true".equals(data.get("video")));
            call.put("caller_id", data.get("caller_id"));
            call.put("callee_id", data.get("callee_id"));
            call.put("caller_name", data.get("caller_name"));
            call.put("avatar_url", data.get("avatar_url"));
            call.put("action_token", data.get("action_token"));
            call.put("api_url", data.get("api_url"));
            call.put("ring_ttl_ms", data.getOrDefault("ring_ttl_ms", "40000"));
        } catch (Exception ignored) {}

        prefs().edit().putString(KEY_PENDING, call.toString()).apply();
        activeCallId = callId;

        // Preferred path: the system Telecom UI (same mechanism as
        // WhatsApp/Messenger) — real native call screen over the lockscreen.
        // Falls back to our CallStyle notification + full-screen intent when
        // Telecom refuses (missing phone account, OEM restriction).
        if (VeyraConnectionService.presentIncomingCall(appContext, call)) {
            return;
        }

        presentNotificationFallback(call.toString());
    }

    // CallStyle notification + full-screen intent ring, used when the
    // Telecom path is unavailable or refused the call.
    public void presentNotificationFallback(String callJson) {
        JSONObject call;
        try { call = new JSONObject(callJson); }
        catch (Exception e) { return; }
        String callId = call.optString("call_id", null);
        if (callId == null || callId.isEmpty()) return;
        if (!callId.equals(activeCallId)) {
            if (activeCallId != null) stopRinging();
            activeCallId = callId;
            prefs().edit().putString(KEY_PENDING, call.toString()).apply();
        }
        Intent service = new Intent(appContext, IncomingCallService.class)
            .setAction(IncomingCallService.ACTION_START)
            .putExtra(IncomingCallService.EXTRA_CALL_JSON, call.toString());
        try {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                appContext.startForegroundService(service);
            } else {
                appContext.startService(service);
            }
        } catch (Exception e) {
            IncomingCallService.postFallbackNotification(appContext, call);
        }
    }

    public void onCallUpdate(Map<String, String> data) {
        String callId = data.get("call_id");
        if (callId == null) return;
        if (!callId.equals(activeCallId) && !callId.equals(pendingCallId())) return;
        dismiss(callId);
    }

    public void dismiss(String callId) {
        if (callId != null && activeCallId != null && !callId.equals(activeCallId)) return;
        VeyraConnectionService.endCall(callId);
        try {
            appContext.startService(new Intent(appContext, IncomingCallService.class)
                .setAction(IncomingCallService.ACTION_DISMISS));
        } catch (Exception ignored) {}
        activeCallId = null;
        prefs().edit().remove(KEY_PENDING).apply();
    }

    private String pendingCallId() {
        String json = prefs().getString(KEY_PENDING, null);
        if (json == null) return null;
        try { return new JSONObject(json).optString("call_id", null); } catch (Exception e) { return null; }
    }

    public JSONObject pendingCall() {
        String json = prefs().getString(KEY_PENDING, null);
        if (json == null) return null;
        try { return new JSONObject(json); } catch (Exception e) { return null; }
    }

    public void clearPendingCall(String callId) {
        String current = prefs().getString(KEY_PENDING, null);
        if (current == null) return;
        try {
            JSONObject call = new JSONObject(current);
            if (callId == null || callId.equals(call.optString("call_id"))) {
                prefs().edit().remove(KEY_PENDING).apply();
            }
        } catch (Exception ignored) {}
    }

    // Accepted-call handoff: written by CallActions after the backend confirms
    // the accept; consumed once by the JS layer after Capacitor starts.
    public void saveAcceptedCall(JSONObject call) {
        try {
            JSONObject slim = new JSONObject();
            slim.put("call_id", call.optString("call_id"));
            slim.put("conversation_id", call.optString("conversation_id"));
            slim.put("video", call.optString("video", "false").equals("true") || call.optBoolean("video"));
            slim.put("caller_name", call.optString("caller_name"));
            prefs().edit().putString(KEY_ACCEPTED, slim.toString()).apply();
        } catch (Exception ignored) {}
    }

    public JSONObject consumeAcceptedCall() {
        String json = prefs().getString(KEY_ACCEPTED, null);
        if (json == null) return null;
        prefs().edit().remove(KEY_ACCEPTED).apply();
        try { return new JSONObject(json); } catch (Exception e) { return null; }
    }

    public void stopRinging() {
        activeCallId = null;
        VeyraConnectionService.endAllCalls();
        try {
            appContext.startService(new Intent(appContext, IncomingCallService.class)
                .setAction(IncomingCallService.ACTION_DISMISS));
        } catch (Exception ignored) {}
    }
}

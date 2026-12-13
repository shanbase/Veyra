package chat.veyra.mobile;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.Intent;
import org.json.JSONObject;
import java.lang.ref.WeakReference;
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

    // Single ring owner arbitration: exactly one of VeyraConnectionService
    // or IncomingCallService sounds ringtone+vibration per call. Each sets
    // its claim on start and clears it on stop; the other checks before
    // claiming. Static because the two components meet only via process-wide
    // state (same app process).
    private static volatile String serviceRingingCallId;
    private WeakReference<Activity> activeCallUi;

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

    // --- Ring ownership + full-screen UI coordination (same package) ---

    public static void markServiceRinging(String callId) {
        serviceRingingCallId = callId;
    }

    public static void clearServiceRinging(String callId) {
        if (callId != null && callId.equals(serviceRingingCallId)) serviceRingingCallId = null;
    }

    public boolean isServiceRinging(String callId) {
        return callId != null && callId.equals(serviceRingingCallId);
    }

    public void setActiveCallUi(Activity activity) {
        activeCallUi = activity != null ? new WeakReference<>(activity) : null;
    }

    public void clearActiveCallUi(Activity activity) {
        if (activeCallUi != null && activeCallUi.get() == activity) activeCallUi = null;
    }

    public void closeActiveCallUi() {
        Activity activity = activeCallUi != null ? activeCallUi.get() : null;
        activeCallUi = null;
        if (activity != null) {
            try { activity.runOnUiThread(activity::finish); } catch (Exception ignored) {}
        }
    }

    // A Telecom connection settled (answered/rejected/timed out): stop the
    // fallback service's ring and close the full-screen activity WITHOUT
    // tearing down the connection itself (an answered connection must stay
    // active for the system ongoing-call UI). Deliberately separate from
    // dismiss(), which ends the Telecom connection too.
    public void onConnectionSettled(String callId) {
        stopServiceRing(callId);
        closeActiveCallUi();
    }

    // True while this call is still awaiting an answer on some surface.
    // Pending prefs are the source of truth: written before any surface is
    // presented, cleared on every settle path. Telecom binds and service
    // starts are async — late arrivals MUST consult this so a call the user
    // already answered/declined elsewhere cannot resurrect its ring.
    public boolean isCallRinging(String callId) {
        return callId != null && callId.equals(pendingCallId());
    }

    // Stop the fallback service's ring via the live instance only. A
    // startService(ACTION_DISMISS) backstop used to create a fresh service
    // instance just to stop it — that instance then raced the real START
    // intent for the new call. Same-process components share the static
    // instance, so no intent is ever needed here.
    private void stopServiceRing(String callId) {
        IncomingCallService.stopActiveRing(callId);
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
            call.put("ring_ttl_ms", data.getOrDefault("ring_ttl_ms", "45000"));
        } catch (Exception ignored) {}

        prefs().edit().putString(KEY_PENDING, call.toString()).apply();
        activeCallId = callId;

        // Present BOTH surfaces, every time (Messenger pattern):
        // 1. Our own CallStyle notification + full-screen IncomingCallActivity
        //    via IncomingCallService — guaranteed answer/decline UI wherever
        //    Android grants the full-screen intent (and a tappable heads-up
        //    everywhere else).
        // 2. Telecom self-managed connection — system ongoing-call UI
        //    (quick-settings chip, audio routing) on devices whose dialer
        //    supports it.
        // Telecom acceptance alone is NOT sufficient: many OEM dialers
        // render no UI for self-managed connections, leaving the phone
        // ringing invisibly. Ringing audio has a single owner (see
        // markServiceRinging / VeyraConnectionService.isRingingFor), and
        // every settle path stops both surfaces.
        presentNotificationFallback(call.toString());
        VeyraConnectionService.presentIncomingCall(appContext, call);
    }

    // CallStyle notification + full-screen intent ring. Presented on every
    // invite alongside the Telecom connection (see onCallInvite).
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
        closeActiveCallUi();
        stopServiceRing(callId);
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
            slim.put("caller_id", call.optString("caller_id"));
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
        // Clear pending prefs for the ring being stopped: previously this
        // only happened via the service instance's stopRingingAndSelf, so a
        // stop with no live service instance (React decline via the bridge)
        // left stale pending state behind.
        String callId = activeCallId;
        activeCallId = null;
        if (callId != null) clearPendingCall(callId);
        VeyraConnectionService.endAllCalls();
        closeActiveCallUi();
        stopServiceRing(null);
    }
}

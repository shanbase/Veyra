package chat.veyra.mobile;

import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

// Shared Accept/Decline logic used by the notification actions, the
// full-screen IncomingCallActivity, and the ring timeout. All backend calls
// are authenticated with the per-call HMAC action_token — no session needed.
public class CallActions {
    private static final int TIMEOUT_MS = 8000;

    public static void answer(Context context, JSONObject call) {
        // Settle LOCALLY first, synchronously: saving the handoff and
        // dismissing stops the ringtone + repeating vibration immediately.
        // Deferring dismiss to the HTTP callback kept the phone ringing for
        // up to the full request timeout after the user tapped Accept.
        // The backend accept is fire-and-forget afterwards — the session
        // token join (noteCallMediaJoin) converges server state regardless.
        IncomingCallManager.get(context).saveAcceptedCall(call);
        IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
        Runnable launch = () -> launchMain(context);
        postAction(context, call, "accept", launch, launch);
    }

    // Answer coming from the system Telecom UI: the Connection is already
    // active, so we must NOT run the dismiss path (it would disconnect the
    // just-answered call). Only clear the pending ring and open the app.
    public static void answerSystem(Context context, JSONObject call) {
        IncomingCallManager.get(context).saveAcceptedCall(call);
        IncomingCallManager.get(context).clearPendingCall(call.optString("call_id", null));
        Runnable launch = () -> launchMain(context);
        postAction(context, call, "accept", launch, launch);
    }

    public static void decline(Context context, JSONObject call) {
        // Stop the ring NOW, synchronously — do not wait for the HTTP round
        // trip (up to TIMEOUT_MS). Deferring dismiss to the network callback
        // was the "declined but the phone keeps vibrating" bug: the
        // full-screen activity had already finished while the foreground
        // service's repeating vibration waveform kept running. The backend
        // action still goes out; its dismiss callback is a harmless no-op
        // (and a no-op by guard if a new call has since taken over).
        IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
        Runnable settled = () -> IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
        postAction(context, call, "decline", settled, settled);
    }

    public static void expire(Context context, JSONObject call) {
        IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
        Runnable settled = () -> IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
        postAction(context, call, "expire", settled, settled);
    }

    private static void postAction(Context context, JSONObject call, String action, Runnable onSuccess, Runnable onFailure) {
        new Thread(() -> {
            boolean ok = false;
            try {
                String apiUrl = call.optString("api_url", "");
                String callId = call.optString("call_id", "");
                String userId = call.optString("callee_id", "");
                String token = call.optString("action_token", "");
                if (!apiUrl.isEmpty() && !callId.isEmpty() && !userId.isEmpty() && !token.isEmpty()) {
                    String body = "{\"call_id\":\"" + callId + "\",\"user_id\":\"" + userId
                        + "\",\"action\":\"" + action + "\",\"token\":\"" + token + "\"}";
                    URL url = new URL(apiUrl.replaceAll("/+$", "") + "/api/calls/native-action");
                    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(TIMEOUT_MS);
                    conn.setReadTimeout(TIMEOUT_MS);
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body.getBytes(StandardCharsets.UTF_8));
                    }
                    int code = conn.getResponseCode();
                    conn.disconnect();
                    ok = code >= 200 && code < 300;
                }
            } catch (Exception ignored) {}
            final boolean success = ok;
            android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
            main.post(() -> {
                if (success) {
                    if (onSuccess != null) onSuccess.run();
                } else if (onFailure != null) {
                    onFailure.run();
                } else {
                    IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
                }
            });
        }).start();
    }

    private static void launchMain(Context context) {
        // Application context: safe to call from receiver/service threads
        // after the originating activity has finished.
        Intent intent = new Intent(context.getApplicationContext(), MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        context.getApplicationContext().startActivity(intent);
    }
}

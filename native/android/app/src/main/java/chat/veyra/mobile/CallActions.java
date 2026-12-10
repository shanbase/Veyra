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
        postAction(context, call, "accept",
            () -> {
                IncomingCallManager.get(context).saveAcceptedCall(call);
                IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
                launchMain(context);
            },
            // Backend unreachable/expired token: still open the app — the
            // session-authenticated call flow can finish the accept.
            () -> {
                IncomingCallManager.get(context).dismiss(call.optString("call_id", null));
                launchMain(context);
            });
    }

    // Answer coming from the system Telecom UI: the Connection is already
    // active, so we must NOT run the dismiss path (it would disconnect the
    // just-answered call). Only clear the pending ring and open the app.
    public static void answerSystem(Context context, JSONObject call) {
        postAction(context, call, "accept",
            () -> {
                IncomingCallManager.get(context).saveAcceptedCall(call);
                IncomingCallManager.get(context).clearPendingCall(call.optString("call_id", null));
                launchMain(context);
            },
            () -> {
                IncomingCallManager.get(context).clearPendingCall(call.optString("call_id", null));
                launchMain(context);
            });
    }

    public static void decline(Context context, JSONObject call) {
        postAction(context, call, "decline",
            () -> IncomingCallManager.get(context).dismiss(call.optString("call_id", null)),
            () -> IncomingCallManager.get(context).dismiss(call.optString("call_id", null)));
    }

    public static void expire(Context context, JSONObject call) {
        postAction(context, call, "expire",
            () -> IncomingCallManager.get(context).dismiss(call.optString("call_id", null)),
            () -> IncomingCallManager.get(context).dismiss(call.optString("call_id", null)));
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

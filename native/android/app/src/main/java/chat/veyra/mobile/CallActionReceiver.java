package chat.veyra.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

// Notification action target for Accept/Decline. Runs without the WebView:
// posts the HMAC-authorized call action to the API, then dismisses the ring.
public class CallActionReceiver extends BroadcastReceiver {
    public static final String ACTION_ANSWER = "chat.veyra.mobile.CALL_ANSWER";
    public static final String ACTION_DECLINE = "chat.veyra.mobile.CALL_DECLINE";
    public static final String EXTRA_CALL_JSON = "call_json";

    @Override
    public void onReceive(Context context, Intent intent) {
        String json = intent.getStringExtra(EXTRA_CALL_JSON);
        JSONObject call;
        try {
            call = new JSONObject(json == null ? "{}" : json);
        } catch (Exception e) {
            return;
        }
        String action = intent.getAction();
        if (ACTION_ANSWER.equals(action)) {
            // Prefer the live Telecom connection so all surfaces settle
            // together; fall back to the direct backend action.
            if (!VeyraConnectionService.answerActive()) CallActions.answer(context, call);
        } else if (ACTION_DECLINE.equals(action)) {
            if (!VeyraConnectionService.rejectActive()) CallActions.decline(context, call);
        }
    }
}

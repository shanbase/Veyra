package chat.veyra.mobile;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import android.util.Log;
import java.util.Map;

// The app's single FirebaseMessagingService. Call signaling messages are
// handled natively (they must work with the WebView dead); everything else is
// forwarded to the Capacitor push plugin exactly as before.
public class VeyraFirebaseMessagingService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        // Armor: a ring-path exception must never take the process down
        // ("Veyra has stopped" at call time on a cold start).
        try {
            Map<String, String> data = remoteMessage.getData();
            String type = data.get("type");
            if ("veyra_call".equals(type)) {
                IncomingCallManager.get(this).onCallInvite(data);
                return;
            }
            if ("veyra_call_update".equals(type)) {
                IncomingCallManager.get(this).onCallUpdate(data);
                return;
            }
            PushNotificationsPlugin.sendRemoteMessage(remoteMessage);
        } catch (Throwable t) {
            Log.e("VeyraCall", "onMessageReceived failed", t);
        }
    }

    @Override
    public void onNewToken(String token) {
        PushNotificationsPlugin.onNewToken(token);
    }
}

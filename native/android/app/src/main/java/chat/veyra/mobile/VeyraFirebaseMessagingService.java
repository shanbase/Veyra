package chat.veyra.mobile;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import java.util.Map;

// The app's single FirebaseMessagingService. Call signaling messages are
// handled natively (they must work with the WebView dead); everything else is
// forwarded to the Capacitor push plugin exactly as before.
public class VeyraFirebaseMessagingService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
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
    }

    @Override
    public void onNewToken(String token) {
        PushNotificationsPlugin.onNewToken(token);
    }
}

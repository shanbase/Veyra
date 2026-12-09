package chat.veyra.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONException;
import org.json.JSONObject;

// Bridge between the React call layer and native Android: media permissions,
// the accepted-call handoff, the ongoing-call notification, and native ring
// state (so the WebView doesn't double the ringtone).
@CapacitorPlugin(
    name = "VeyraCallBridge",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
    }
)
public class VeyraCallBridgePlugin extends Plugin {

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", true);
        result.put("foreground", VeyraApp.isAppForeground());
        result.put("nativeCallActive", IncomingCallManager.get(getContext()).hasActiveCall());
        call.resolve(result);
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject result = new JSObject();
        result.put("camera", permissionGranted(Manifest.permission.CAMERA));
        result.put("microphone", permissionGranted(Manifest.permission.RECORD_AUDIO));
        call.resolve(result);
    }

    // scope: "microphone" | "camera" | "both" — voice calls must not prompt
    // for the camera. Missing permissions are requested one at a time.
    private String permissionScope = "both";

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        permissionScope = call.getString("scope", "both");
        requestNextPermission(call);
    }

    private void requestNextPermission(PluginCall call) {
        boolean needMic = permissionScope.equals("both") || permissionScope.equals("microphone");
        boolean needCam = permissionScope.equals("both") || permissionScope.equals("camera");
        boolean micOk = !needMic || permissionGranted(Manifest.permission.RECORD_AUDIO);
        boolean camOk = !needCam || permissionGranted(Manifest.permission.CAMERA);
        if (micOk && camOk) {
            checkPermissions(call);
            return;
        }
        requestPermissionForAlias(!micOk ? "microphone" : "camera", call, "permissionCallback");
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        requestNextPermission(call);
    }

    private boolean permissionGranted(String permission) {
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    // Returns the call the user accepted natively (cold-start safe), exactly
    // once — subsequent calls resolve to null.
    @PluginMethod
    public void consumeAcceptedCall(PluginCall call) {
        JSONObject accepted = IncomingCallManager.get(getContext()).consumeAcceptedCall();
        if (accepted == null) {
            call.resolve();
            return;
        }
        try {
            call.resolve(JSObject.fromJSONObject(accepted));
        } catch (JSONException e) {
            call.reject("Failed to serialize accepted call", e);
        }
    }

    @PluginMethod
    public void setOngoingCall(PluginCall call) {
        JSObject info = call.getObject("call", new JSObject());
        String title = info.optString("title", "Ongoing call");
        boolean video = info.optBoolean("video", false);
        IncomingCallService.showOngoingCall(getContext(), title, video);
        call.resolve();
    }

    @PluginMethod
    public void clearOngoingCall(PluginCall call) {
        IncomingCallService.clearOngoingCall(getContext());
        call.resolve();
    }

    // Called by JS when the user hangs up from the React call screen while a
    // native incoming ring is somehow still up — defensive cleanup only.
    @PluginMethod
    public void dismissNativeCall(PluginCall call) {
        IncomingCallManager.get(getContext()).stopRinging();
        call.resolve();
    }
}

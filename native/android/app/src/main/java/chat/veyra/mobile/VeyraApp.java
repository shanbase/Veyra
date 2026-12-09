package chat.veyra.mobile;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;

// Tracks whether any Veyra activity is resumed so the FCM layer can leave
// incoming calls to the React UI while the app is foregrounded and only take
// over (native incoming-call screen, ringtone) when it is not.
public class VeyraApp extends Application {
    private static int resumedActivities = 0;

    public static boolean isAppForeground() {
        return resumedActivities > 0;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            VeyraConnectionService.ensurePhoneAccount(this);
        }
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            @Override public void onActivityResumed(Activity activity) { resumedActivities++; }
            @Override public void onActivityPaused(Activity activity) { if (resumedActivities > 0) resumedActivities--; }
            @Override public void onActivityCreated(Activity activity, Bundle savedInstanceState) {}
            @Override public void onActivityStarted(Activity activity) {}
            @Override public void onActivityStopped(Activity activity) {}
            @Override public void onActivitySaveInstanceState(Activity activity, Bundle outState) {}
            @Override public void onActivityDestroyed(Activity activity) {}
        });
    }
}

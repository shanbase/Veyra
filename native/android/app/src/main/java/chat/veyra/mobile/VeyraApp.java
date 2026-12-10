package chat.veyra.mobile;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import android.util.Log;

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
        installCrashLogger();
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            // registerPhoneAccount is a synchronous binder call — keep it off
            // the main thread so cold process starts (FCM wake) stay fast.
            // Idempotent; presentIncomingCall also ensures it before use.
            new Thread(() -> VeyraConnectionService.ensurePhoneAccount(this)).start();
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

    // Captures the next uncaught crash (e.g. the cold-start incoming-call
    // crash with the app closed) so the JS layer can surface it for a
    // copy-paste bug report — no adb needed. Chains to the previous
    // handler so default crash behavior (dialog, process death) is kept.
    private void installCrashLogger() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                String report = System.currentTimeMillis() + "\n" + Log.getStackTraceString(throwable);
                getSharedPreferences("veyra_crash", MODE_PRIVATE).edit()
                    .putString("report", report)
                    .commit();
            } catch (Throwable ignored) {}
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            } else {
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(2);
            }
        });
    }
}

package chat.veyra.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;
import android.graphics.Typeface;

// Native full-screen incoming-call UI shown over the lock screen when the
// system grants the full-screen intent. Accept/Decline never touch React.
public class IncomingCallActivity extends Activity {
    public static final String EXTRA_CALL_JSON = "call_json";

    private JSONObject call;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        String json = getIntent().getStringExtra(EXTRA_CALL_JSON);
        try { call = new JSONObject(json == null ? "{}" : json); }
        catch (Exception e) { call = new JSONObject(); }

        // If the call already ended (update arrived), don't linger.
        String callId = call.optString("call_id", "");
        IncomingCallManager manager = IncomingCallManager.get(this);
        JSONObject pending = manager.pendingCall();
        boolean stillPending = pending != null && pending.optString("call_id", "").equals(callId);
        if (!stillPending && manager.activeCallId() != null && !callId.equals(manager.activeCallId())) {
            finish();
            return;
        }

        // Register so a Telecom/UI settle from elsewhere (system answer,
        // decline on another device, call update) can close this screen.
        manager.setActiveCallUi(this);
        // Armor: a UI failure must never crash the process — finish quietly
        // and let the CallStyle notification remain the answer surface.
        try {
            buildUi();
        } catch (Throwable t) {
            Log.e("VeyraCall", "IncomingCallActivity buildUi failed", t);
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        IncomingCallManager.get(this).clearActiveCallUi(this);
        super.onDestroy();
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Another device answered/declined while this screen was up.
        String callId = call.optString("call_id", "");
        JSONObject pending = IncomingCallManager.get(this).pendingCall();
        if (pending == null || !pending.optString("call_id", "").equals(callId)) {
            if (IncomingCallManager.get(this).activeCallId() == null) finish();
        }
    }

    private void buildUi() {
        String callerName = call.optString("caller_name", "Someone");
        boolean video = call.optBoolean("video", false);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(48, 96, 48, 96);
        root.setBackgroundColor(Color.rgb(9, 9, 11));

        // Circular avatar: initial letter underneath, caller photo on top
        // once it loads (background fetch — network off the main thread).
        FrameLayout avatarBox = new FrameLayout(this);
        TextView avatar = new TextView(this);
        avatar.setText(String.valueOf(callerName.isEmpty() ? "?" : Character.toUpperCase(callerName.charAt(0))));
        avatar.setTextSize(64);
        avatar.setTextColor(Color.WHITE);
        avatar.setTypeface(Typeface.DEFAULT_BOLD);
        avatar.setGravity(Gravity.CENTER);
        avatar.setBackgroundColor(Color.argb(80, 88, 101, 242));
        avatar.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        ImageView avatarPhoto = new ImageView(this);
        avatarPhoto.setScaleType(ImageView.ScaleType.CENTER_CROP);
        avatarPhoto.setVisibility(View.GONE);
        avatarPhoto.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        avatarBox.addView(avatar);
        avatarBox.addView(avatarPhoto);
        int size = (int) (180 * getResources().getDisplayMetrics().density);
        LinearLayout.LayoutParams avatarLp = new LinearLayout.LayoutParams(size, size);
        avatarLp.gravity = Gravity.CENTER_HORIZONTAL;
        avatarBox.setLayoutParams(avatarLp);
        if (Build.VERSION.SDK_INT >= 21) {
            avatarBox.setClipToOutline(true);
            avatarBox.setOutlineProvider(new android.view.ViewOutlineProvider() {
                @Override public void getOutline(View view, android.graphics.Outline outline) {
                    outline.setOval(0, 0, view.getWidth(), view.getHeight());
                }
            });
        }
        String avatarUrl = call.optString("avatar_url", "");
        if (!avatarUrl.isEmpty()) {
            new Thread(() -> {
                android.graphics.Bitmap bmp = IncomingCallService.fetchAvatar(avatarUrl);
                if (bmp == null) return;
                runOnUiThread(() -> {
                    avatarPhoto.setImageBitmap(bmp);
                    avatarPhoto.setVisibility(View.VISIBLE);
                });
            }).start();
        }

        TextView name = new TextView(this);
        name.setText(callerName);
        name.setTextSize(30);
        name.setTextColor(Color.WHITE);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        nameLp.topMargin = (int) (28 * getResources().getDisplayMetrics().density);
        nameLp.gravity = Gravity.CENTER_HORIZONTAL;
        name.setLayoutParams(nameLp);

        TextView subtitle = new TextView(this);
        subtitle.setText(video ? "Incoming video call" : "Incoming voice call");
        subtitle.setTextSize(16);
        subtitle.setTextColor(Color.argb(160, 255, 255, 255));
        subtitle.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        subLp.topMargin = (int) (10 * getResources().getDisplayMetrics().density);
        subLp.gravity = Gravity.CENTER_HORIZONTAL;
        subtitle.setLayoutParams(subLp);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams btnsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        btnsLp.topMargin = (int) (64 * getResources().getDisplayMetrics().density);
        btnsLp.gravity = Gravity.CENTER_HORIZONTAL;
        buttons.setLayoutParams(btnsLp);

        Button decline = new Button(this);
        decline.setText("Decline");
        decline.setTextColor(Color.WHITE);
        decline.setBackgroundColor(Color.rgb(220, 38, 38));
        LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(dp(140), dp(140));
        dLp.setMargins(dp(28), 0, dp(28), 0);
        decline.setLayoutParams(dLp);
        // Route through the live Telecom connection when one exists so the
        // system UI, this activity, and the backend all settle together
        // (and the ring stops immediately); otherwise the direct action.
        decline.setOnClickListener(v -> {
            if (!VeyraConnectionService.rejectActive()) CallActions.decline(this, call);
            finish();
        });

        Button answer = new Button(this);
        answer.setText(video ? "Video" : "Answer");
        answer.setTextColor(Color.WHITE);
        answer.setBackgroundColor(Color.rgb(5, 150, 105));
        answer.setLayoutParams(new LinearLayout.LayoutParams(dp(140), dp(140)));
        answer.setOnClickListener(v -> {
            if (!VeyraConnectionService.answerActive()) CallActions.answer(this, call);
            finish();
        });

        buttons.addView(decline);
        buttons.addView(answer);

        root.addView(avatarBox);
        root.addView(name);
        root.addView(subtitle);
        root.addView(buttons);
        setContentView(root);
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density);
    }
}

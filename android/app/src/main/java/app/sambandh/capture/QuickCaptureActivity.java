package app.sambandh.capture;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.UUID;

import app.sambandh.MainActivity;
import app.sambandh.R;

/**
 * The capture sheet: three lines and Save, over the home screen. It shows nothing from the
 * app's data and does not start the web app, so it is there at once and reveals nothing with
 * the app lock on. What is saved waits in {@link CaptureStore}; the app adds it as a contact
 * the next time it is opened, through the same path as its own entry form.
 */
public class QuickCaptureActivity extends AppCompatActivity {
    static final String EXTRA_FOCUS = "focus";
    static final int FOCUS_NAME = 0;
    static final int FOCUS_PHONE = 1;
    static final int FOCUS_ABOUT = 2;

    private CaptureStore store;
    private EditText name;
    private EditText phone;
    private EditText about;
    private TextView error;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        store = new CaptureStore(this);
        if (store.activeAccount() == null) {
            startActivity(new Intent(this, MainActivity.class));
            finish();
            return;
        }
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        setContentView(R.layout.activity_quick_capture);
        name = findViewById(R.id.capture_name);
        phone = findViewById(R.id.capture_phone);
        about = findViewById(R.id.capture_about);
        error = findViewById(R.id.capture_error);

        View root = findViewById(R.id.capture_root);
        View sheet = findViewById(R.id.capture_sheet);
        // The sheet sits above the keyboard and the navigation bar on every Android version.
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        root.setOnClickListener(v -> finish());
        sheet.setOnClickListener(v -> {});
        findViewById(R.id.capture_cancel).setOnClickListener(v -> finish());
        findViewById(R.id.capture_save).setOnClickListener(v -> save(false));
        findViewById(R.id.capture_another).setOnClickListener(v -> save(true));
        about.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_DONE) return false;
            save(false);
            return true;
        });

        if (savedInstanceState == null) focus(getIntent().getIntExtra(EXTRA_FOCUS, FOCUS_NAME));
    }

    private void focus(int which) {
        EditText field = which == FOCUS_PHONE ? phone : which == FOCUS_ABOUT ? about : name;
        field.requestFocus();
        getWindow().setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    }

    private void save(boolean another) {
        String fullName = CaptureQueue.clean(name.getText().toString(), CaptureQueue.MAX_NAME);
        if (fullName.isEmpty()) {
            fail(R.string.capture_error_name);
            name.requestFocus();
            return;
        }
        String account = store.activeAccount();
        if (account == null) {
            fail(R.string.capture_error_signed_out);
            return;
        }
        Capture capture = new Capture(
            UUID.randomUUID().toString(),
            account,
            fullName,
            CaptureQueue.clean(phone.getText().toString(), CaptureQueue.MAX_PHONE),
            CaptureQueue.clean(about.getText().toString(), CaptureQueue.MAX_ABOUT));
        try {
            if (!store.add(capture)) {
                fail(R.string.capture_error_full);
                return;
            }
        } catch (GeneralSecurityException | IOException e) {
            fail(R.string.capture_error_save);
            return;
        }
        QuickCaptureWidget.refresh(this);
        Toast.makeText(this, getString(R.string.capture_saved, fullName), Toast.LENGTH_SHORT).show();
        if (!another) {
            finish();
            return;
        }
        name.setText("");
        phone.setText("");
        about.setText("");
        error.setVisibility(View.GONE);
        name.requestFocus();
    }

    private void fail(int message) {
        error.setText(message);
        error.setVisibility(View.VISIBLE);
        error.announceForAccessibility(getString(message));
    }
}

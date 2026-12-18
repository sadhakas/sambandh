package app.sambandh;

import android.os.Bundle;

import app.sambandh.capture.QuickCapturePlugin;
import app.sambandh.contacts.DeviceContactsPlugin;
import app.sambandh.localdb.LocalSqlitePlugin;
import app.sambandh.lock.BiometricPlugin;
import app.sambandh.push.FirebaseStatusPlugin;
import app.sambandh.update.BundleStore;
import app.sambandh.update.UpdaterPlugin;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalSqlitePlugin.class);
        registerPlugin(DeviceContactsPlugin.class);
        registerPlugin(BiometricPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(FirebaseStatusPlugin.class);
        registerPlugin(QuickCapturePlugin.class);
        // Before the bridge reads which web bundle to serve: revert one that never started (§0.3).
        BundleStore.onProcessStart(this);
        super.onCreate(savedInstanceState);
    }
}

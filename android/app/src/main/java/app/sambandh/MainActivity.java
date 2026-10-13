package app.sambandh;

import android.os.Bundle;

import app.sambandh.contacts.DeviceContactsPlugin;
import app.sambandh.localdb.LocalSqlitePlugin;
import app.sambandh.lock.BiometricPlugin;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalSqlitePlugin.class);
        registerPlugin(DeviceContactsPlugin.class);
        registerPlugin(BiometricPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

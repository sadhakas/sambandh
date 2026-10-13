package app.sambandh;

import android.os.Bundle;

import app.sambandh.contacts.DeviceContactsPlugin;
import app.sambandh.localdb.LocalSqlitePlugin;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalSqlitePlugin.class);
        registerPlugin(DeviceContactsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

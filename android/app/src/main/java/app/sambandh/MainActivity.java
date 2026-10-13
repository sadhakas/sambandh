package app.sambandh;

import android.os.Bundle;

import app.sambandh.localdb.LocalSqlitePlugin;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalSqlitePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

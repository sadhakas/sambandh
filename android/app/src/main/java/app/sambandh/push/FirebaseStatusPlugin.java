package app.sambandh.push;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Whether this build carries a Firebase configuration. Without google-services.json the push
 * plugin's register() and unregister() throw inside FirebaseMessaging.getInstance(), which the
 * Capacitor bridge turns into a crash, so the web layer asks here first and never calls them.
 * The google-services Gradle plugin writes the google_app_id string only when the file is there.
 */
@CapacitorPlugin(name = "SambandhFirebase")
public class FirebaseStatusPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject result = new JSObject();
        result.put("configured", id != 0);
        call.resolve(result);
    }
}

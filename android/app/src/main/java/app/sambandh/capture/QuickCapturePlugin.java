package app.sambandh.capture;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.List;

/**
 * Hands the web app what the home screen widget took down (web/src/capture). The web app adds
 * each capture as a contact through its own mutation layer, then removes it here; it also says
 * which account the widget captures for.
 */
@CapacitorPlugin(name = "SambandhCapture")
public class QuickCapturePlugin extends Plugin {

    @PluginMethod
    public void setAccounts(PluginCall call) {
        try {
            String active = call.getString("active");
            List<String> all = call.getArray("all", new JSArray()).toList();
            new CaptureStore(getContext()).setAccounts(active, all);
            QuickCaptureWidget.refresh(getContext());
            call.resolve();
        } catch (JSONException | GeneralSecurityException | IOException e) {
            call.reject("The capture queue could not be updated.", e);
        }
    }

    @PluginMethod
    public void pending(PluginCall call) {
        JSArray captures = new JSArray();
        for (Capture c : new CaptureStore(getContext()).all()) {
            JSObject o = new JSObject();
            o.put("id", c.id);
            o.put("accountId", c.accountId);
            o.put("name", c.name);
            o.put("phone", c.phone);
            o.put("about", c.about);
            captures.put(o);
        }
        JSObject result = new JSObject();
        result.put("captures", captures);
        call.resolve(result);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            List<String> ids = call.getArray("ids", new JSArray()).toList();
            new CaptureStore(getContext()).remove(ids);
            QuickCaptureWidget.refresh(getContext());
            call.resolve();
        } catch (JSONException | GeneralSecurityException | IOException e) {
            call.reject("The capture queue could not be updated.", e);
        }
    }
}

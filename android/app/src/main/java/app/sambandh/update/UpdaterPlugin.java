package app.sambandh.update;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Over-the-air web bundles and the APK update (SPEC §0.3, §9.1). This side only moves bytes:
 * the web app verifies the release's signature and passes the signed digests in, and every file
 * that does not match them is deleted before anything uses it. Contract: {@code web/src/update/plugin.ts}.
 */
@CapacitorPlugin(name = "SambandhUpdater")
public class UpdaterPlugin extends Plugin {
    private static final int MANIFEST_LIMIT = 64 * 1024;
    private static final String APK_TYPE = "application/vnd.android.package-archive";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private BundleStore store;

    @Override
    public void load() {
        store = new BundleStore(getContext());
    }

    @PluginMethod
    public void fetchManifest(PluginCall call) {
        String url = call.getString("url");
        worker.execute(() -> {
            try {
                JSObject ret = new JSObject();
                ret.put("text", Files.text(url, MANIFEST_LIMIT));
                call.resolve(ret);
            } catch (Files.Failure f) {
                call.reject(f.getMessage(), f.code);
            }
        });
    }

    @PluginMethod
    public void downloadBundle(PluginCall call) {
        String url = call.getString("url");
        String version = call.getString("version");
        String sha256 = call.getString("sha256");
        Long size = Args.size(call.getData().opt("size"));
        if (!BundleState.validVersion(version) || sha256 == null || size == null) {
            call.reject("bad request", "bad_bundle");
            return;
        }
        worker.execute(() -> {
            File zip = new File(getContext().getCacheDir(), "updates/bundle.zip");
            try {
                Files.Received got = Files.download(url, zip, sha256, size);
                Files.unzip(zip, store.bundle(version));
                synchronized (store) {
                    store.prune(store.load().keep(version));
                }
                call.resolve(received(got));
            } catch (Files.Failure f) {
                call.reject(f.getMessage(), f.code);
            } finally {
                zip.delete();
            }
        });
    }

    @PluginMethod
    public void applyBundle(PluginCall call) {
        String version = call.getString("version");
        if (!BundleState.validVersion(version) || !new File(store.bundle(version), "index.html").isFile()) {
            call.reject("no such bundle", "not_found");
            return;
        }
        synchronized (store) {
            BundleState state = store.load();
            state.apply(version);
            store.save(state);
            store.persistServerPath(state.current);
            store.prune(state.keep(null));
        }
        call.resolve();
        getBridge().setServerBasePath(store.bundle(version).getAbsolutePath());
    }

    @PluginMethod
    public void ready(PluginCall call) {
        BundleState state;
        synchronized (store) {
            state = store.load();
            state.ready();
            store.save(state);
        }
        JSObject ret = new JSObject();
        ret.put("current", state.current == null ? JSObject.NULL : state.current);
        ret.put("previous", state.previous == null ? JSObject.NULL : state.previous);
        ret.put("rolledBack", state.rolledBack == null ? JSObject.NULL : state.rolledBack);
        call.resolve(ret);
    }

    @PluginMethod
    public void rollback(PluginCall call) {
        String current;
        synchronized (store) {
            BundleState state = store.load();
            state.rollback();
            store.save(state);
            store.persistServerPath(state.current);
            store.prune(state.keep(null));
            current = state.current;
        }
        call.resolve();
        if (current == null) getBridge().setServerAssetPath("public");
        else getBridge().setServerBasePath(store.bundle(current).getAbsolutePath());
    }

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String url = call.getString("url");
        String sha256 = call.getString("sha256");
        Long size = Args.size(call.getData().opt("size"));
        if (sha256 == null || size == null) {
            call.reject("bad request", "failed");
            return;
        }
        worker.execute(() -> {
            try {
                call.resolve(received(Files.download(url, store.apk(), sha256, size)));
            } catch (Files.Failure f) {
                call.reject(f.getMessage(), f.code);
            }
        });
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        File apk = store.apk();
        if (!apk.isFile()) {
            call.reject("no downloaded APK", "not_found");
            return;
        }
        String pkg = getContext().getPackageName();
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + pkg));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(allow);
            call.reject("installing apps is not allowed for this app", "not_allowed");
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), pkg + ".fileprovider", apk);
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(uri, APK_TYPE);
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(install);
            call.resolve();
        } catch (Exception e) {
            call.reject("no installer", "failed");
        }
    }

    private static JSObject received(Files.Received got) {
        JSObject ret = new JSObject();
        ret.put("sha256", got.sha256);
        ret.put("size", got.size);
        return ret;
    }
}

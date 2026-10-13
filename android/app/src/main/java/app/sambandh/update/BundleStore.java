package app.sambandh.update;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import java.io.File;
import java.util.Set;

/**
 * Keeps {@link BundleState} in preferences, the bundles under {@code files/updates/bundles}, and
 * Capacitor's own record of which directory the WebView serves in step with both.
 */
public final class BundleStore {
    private static final String PREFS = "SambandhUpdater";
    /** Capacitor's preferences and key for the persisted server path (see Bridge and plugin.WebView). */
    private static final String CAP_PREFS = "CapWebViewSettings";
    private static final String CAP_SERVER_PATH = "serverBasePath";
    private static boolean booted = false;

    private final Context context;

    BundleStore(Context context) {
        this.context = context.getApplicationContext();
    }

    /**
     * Called from {@code MainActivity.onCreate} before the bridge starts, once per process: a bundle
     * still on trial is reverted and a new APK drops every downloaded bundle, before the WebView
     * decides what to load.
     */
    public static synchronized void onProcessStart(Context context) {
        if (booted) return;
        booted = true;
        BundleStore store = new BundleStore(context);
        BundleState state = store.load();
        BundleState.Boot boot = state.boot(store.binary());
        if (boot == BundleState.Boot.KEEP) return;
        store.save(state);
        store.persistServerPath(state.current);
        store.prune(state.keep(null));
    }

    BundleState load() {
        SharedPreferences p = prefs();
        BundleState s = new BundleState();
        s.current = p.getString("current", null);
        s.previous = p.getString("previous", null);
        s.rolledBack = p.getString("rolledBack", null);
        s.trial = p.getBoolean("trial", false);
        s.binary = p.getString("binary", null);
        return s;
    }

    void save(BundleState s) {
        prefs()
            .edit()
            .putString("current", s.current)
            .putString("previous", s.previous)
            .putString("rolledBack", s.rolledBack)
            .putBoolean("trial", s.trial)
            .putString("binary", s.binary)
            .commit();
    }

    File bundles() {
        return new File(new File(context.getFilesDir(), "updates"), "bundles");
    }

    File bundle(String version) {
        return new File(bundles(), version);
    }

    File apk() {
        return new File(new File(context.getCacheDir(), "updates"), "sambandh-update.apk");
    }

    /** What Capacitor serves at the next start; {@code null} is the bundle inside the APK. */
    void persistServerPath(String version) {
        SharedPreferences.Editor e = context.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit();
        if (version == null) e.remove(CAP_SERVER_PATH);
        else e.putString(CAP_SERVER_PATH, bundle(version).getAbsolutePath());
        e.commit();
    }

    void prune(Set<String> keep) {
        File[] dirs = bundles().listFiles();
        if (dirs == null) return;
        for (File dir : dirs) if (!keep.contains(dir.getName())) Files.delete(dir);
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** The installed APK: its version code and when it was installed, so reinstalling a debug build counts too. */
    private String binary() {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
            return code + ":" + info.lastUpdateTime;
        } catch (Exception e) {
            return "unknown";
        }
    }
}

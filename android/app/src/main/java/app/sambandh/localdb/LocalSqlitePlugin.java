package app.sambandh.localdb;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The local database of the Android app: an encrypted SQLCipher file per account, keyed from the
 * Android keystore. The web side (`web/src/db/local/native/`) drives it through the same
 * `LocalDb` interface the PWA uses over OPFS, so screens and sync do not know the difference.
 */
@CapacitorPlugin(name = "SambandhSqlite")
public class LocalSqlitePlugin extends Plugin {
    private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Pattern RESULT_CODE = Pattern.compile("\\(code (\\d+)");

    /** One thread for every call: Android keeps transaction state per thread. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<String, LocalDatabase> open = new LinkedHashMap<>();
    private int nextHandle = 0;

    private interface Work {
        JSObject run() throws Exception;
    }

    @PluginMethod
    public void open(PluginCall call) {
        run(call, () -> {
            String name = name(call);
            LocalDatabase database = LocalDatabase.open(getContext(), name);
            String handle = name + "#" + nextHandle++;
            open.put(handle, database);
            JSObject result = new JSObject();
            result.put("handle", handle);
            result.put("cipherVersion", database.cipherVersion());
            return result;
        });
    }

    @PluginMethod
    public void execute(PluginCall call) {
        run(call, () -> database(call.getString("handle")).execute(call.getObject("request")));
    }

    @PluginMethod
    public void close(PluginCall call) {
        run(call, () -> {
            LocalDatabase database = open.remove(call.getString("handle"));
            if (database != null) database.close();
            return new JSObject();
        });
    }

    @PluginMethod
    public void destroy(PluginCall call) {
        run(call, () -> {
            String name = name(call);
            for (Iterator<Map.Entry<String, LocalDatabase>> it = open.entrySet().iterator(); it.hasNext();) {
                Map.Entry<String, LocalDatabase> entry = it.next();
                if (entry.getValue().name().equals(name)) {
                    entry.getValue().close();
                    it.remove();
                }
            }
            LocalDatabase.destroy(getContext(), name);
            return new JSObject();
        });
    }

    @Override
    protected void handleOnDestroy() {
        for (LocalDatabase database : open.values()) database.close();
        open.clear();
        worker.shutdown();
    }

    private void run(PluginCall call, Work work) {
        worker.execute(() -> {
            try {
                call.resolve(work.run());
            } catch (Throwable t) {
                call.reject(message(t), resultCode(t));
            }
        });
    }

    private LocalDatabase database(String handle) {
        LocalDatabase database = handle == null ? null : open.get(handle);
        if (database == null) throw new IllegalStateException("No open database for handle " + handle);
        return database;
    }

    /** Account ids only: the name becomes a file name. */
    private static String name(PluginCall call) {
        String name = call.getString("name");
        if (name == null || !NAME.matcher(name).matches()) {
            throw new IllegalArgumentException("Invalid local db name: " + name);
        }
        return name;
    }

    private static String message(Throwable t) {
        String message = t.getMessage();
        return message == null || message.isEmpty() ? t.getClass().getSimpleName() : message;
    }

    /**
     * The SQLite result code the web side turns back into a `LocalDbError` code. SQLite puts it in
     * the message ("(code 1555 SQLITE_CONSTRAINT_PRIMARYKEY)"); older messages only name the class.
     */
    private static String resultCode(Throwable t) {
        String message = t.getMessage();
        if (message != null) {
            Matcher found = RESULT_CODE.matcher(message);
            if (found.find()) return found.group(1);
        }
        if (t instanceof android.database.sqlite.SQLiteConstraintException) return "19";
        if (t instanceof android.database.sqlite.SQLiteFullException) return "13";
        if (t instanceof android.database.sqlite.SQLiteDiskIOException) return "10";
        if (t instanceof android.database.sqlite.SQLiteDatabaseCorruptException) return "11";
        if (t instanceof android.database.sqlite.SQLiteException) return "1";
        return null;
    }
}

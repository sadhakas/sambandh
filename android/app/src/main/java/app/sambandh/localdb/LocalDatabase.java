package app.sambandh.localdb;

import android.content.Context;
import android.database.Cursor;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import net.zetetic.database.sqlcipher.SQLiteDatabase;
import net.zetetic.database.sqlcipher.SQLiteStatement;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;

/**
 * One account's encrypted database and the requests the web side sends it. The wire contract is
 * the TypeScript one in `web/src/db/local/native/plugin.ts`: statements arrive with `?`
 * placeholders only (named parameters are rewritten there, because Android binds by position),
 * scripts arrive already split (`execSQL` runs one statement per call), and blobs travel base64.
 */
final class LocalDatabase {
    private static final String PREFIX = "sambandh-";
    private static final String SUFFIX = ".db";
    private static final String[] SIDE_FILES = {"", "-journal", "-wal", "-shm"};

    static {
        System.loadLibrary("sqlcipher");
    }

    private final String name;
    private final SQLiteDatabase db;

    private LocalDatabase(String name, SQLiteDatabase db) {
        this.name = name;
        this.db = db;
    }

    static LocalDatabase open(Context context, String name) throws GeneralSecurityException, IOException {
        SQLiteDatabase db = SQLiteDatabase.openOrCreateDatabase(file(context, name), DatabaseKey.passphrase(context), null, null);
        // One connection: Android keeps transaction state per connection and per thread, and the
        // plugin runs every call on one thread.
        db.disableWriteAheadLogging();
        db.setForeignKeyConstraintsEnabled(true);
        return new LocalDatabase(name, db);
    }

    static void destroy(Context context, String name) {
        File file = file(context, name);
        for (String suffix : SIDE_FILES) {
            File side = new File(file.getPath() + suffix);
            if (side.exists() && !side.delete()) {
                throw new IllegalStateException("Could not delete " + side.getName());
            }
        }
    }

    private static File file(Context context, String name) {
        return new File(context.getNoBackupFilesDir(), PREFIX + name + SUFFIX);
    }

    String name() {
        return name;
    }

    /** SQLCipher's version; empty would mean the file is not encrypted and the web side refuses it. */
    String cipherVersion() {
        Cursor cursor = db.rawQuery("PRAGMA cipher_version", new Object[0]);
        try {
            String version = cursor.moveToFirst() ? cursor.getString(0) : null;
            return version == null ? "" : version;
        } finally {
            cursor.close();
        }
    }

    void close() {
        db.close();
    }

    JSObject execute(JSObject request) throws JSONException {
        String op = request.getString("op");
        if (op == null) throw new IllegalArgumentException("Request without an op");
        switch (op) {
            case "exec": {
                JSONArray statements = request.getJSONArray("statements");
                for (int i = 0; i < statements.length(); i++) db.execSQL(statements.getString(i));
                return new JSObject();
            }
            case "run": {
                JSObject result = new JSObject();
                result.put("changes", changes(request.getString("sql"), params(request.getJSONArray("params"))));
                return result;
            }
            case "query": {
                JSObject result = new JSObject();
                result.put("rows", rows(request.getString("sql"), params(request.getJSONArray("params"))));
                return result;
            }
            case "batch":
                return batch(request.getJSONArray("statements"));
            default:
                throw new IllegalArgumentException("Unknown op " + op);
        }
    }

    /** Atomic, and nested when the web side is already in a transaction (Android nests with savepoints). */
    private JSObject batch(JSONArray statements) throws JSONException {
        db.beginTransaction();
        try {
            for (int i = 0; i < statements.length(); i++) {
                JSONObject statement = statements.getJSONObject(i);
                changes(statement.getString("sql"), params(statement.optJSONArray("params")));
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return new JSObject();
    }

    private int changes(String sql, Object[] params) {
        SQLiteStatement statement = db.compileStatement(sql);
        try {
            statement.bindAllArgs(params);
            return statement.executeUpdateDelete();
        } finally {
            statement.close();
        }
    }

    private JSArray rows(String sql, Object[] params) throws JSONException {
        JSArray rows = new JSArray();
        Cursor cursor = db.rawQuery(sql, params);
        try {
            while (cursor.moveToNext()) {
                JSObject row = new JSObject();
                for (int i = 0; i < cursor.getColumnCount(); i++) {
                    row.put(cursor.getColumnName(i), value(cursor, i));
                }
                rows.put(row);
            }
        } finally {
            cursor.close();
        }
        return rows;
    }

    private static Object value(Cursor cursor, int column) throws JSONException {
        switch (cursor.getType(column)) {
            case Cursor.FIELD_TYPE_NULL:
                return JSONObject.NULL;
            case Cursor.FIELD_TYPE_INTEGER:
                return cursor.getLong(column);
            case Cursor.FIELD_TYPE_FLOAT: {
                double number = cursor.getDouble(column);
                if (Double.isNaN(number) || Double.isInfinite(number)) {
                    throw new IllegalStateException("Column " + cursor.getColumnName(column) + " is not a JSON number");
                }
                return number;
            }
            case Cursor.FIELD_TYPE_BLOB:
                return blob(cursor.getBlob(column));
            default:
                return cursor.getString(column);
        }
    }

    private static Object[] params(JSONArray params) throws JSONException {
        if (params == null) return new Object[0];
        Object[] out = new Object[params.length()];
        for (int i = 0; i < out.length; i++) {
            Object value = params.get(i);
            if (value == JSONObject.NULL) out[i] = null;
            else if (value instanceof JSONObject) out[i] = Base64.decode(((JSONObject) value).getString("blob"), Base64.NO_WRAP);
            else if (value instanceof Integer) out[i] = ((Integer) value).longValue();
            else out[i] = value;
        }
        return out;
    }

    private static JSObject blob(byte[] bytes) throws JSONException {
        JSObject wrapped = new JSObject();
        wrapped.put("blob", Base64.encodeToString(bytes, Base64.NO_WRAP));
        return wrapped;
    }
}

package app.sambandh.capture;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Collection;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Where captures wait on the phone until the web app adds them as contacts.
 *
 * <p>They are names and phone numbers, so they are kept like the local database (SPEC §8.5):
 * one file outside device backups, sealed with an AES-GCM key that lives in the Android
 * keystore. The widget's sheet and the web app's plugin run in the same process, so one lock
 * is enough. A file that cannot be opened (the key went with the app's data) reads as empty.
 */
final class CaptureStore {
    private static final String FILE = "quick-captures";
    private static final String PREFS = "sambandh.capture";
    private static final String ACTIVE = "active";
    private static final String ALIAS = "sambandh.capture.key";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final Object LOCK = new Object();

    private final Context context;

    CaptureStore(Context context) {
        this.context = context.getApplicationContext();
    }

    /** The account the widget captures for; null when nobody is signed in. */
    String activeAccount() {
        return prefs().getString(ACTIVE, null);
    }

    /** What the web app knows of the device's accounts: the active one, and all that remain. */
    void setAccounts(String active, Collection<String> all) throws GeneralSecurityException, IOException {
        synchronized (LOCK) {
            if (active == null) prefs().edit().remove(ACTIVE).commit();
            else prefs().edit().putString(ACTIVE, active).commit();
            List<Capture> before = read();
            List<Capture> kept = CaptureQueue.ofAccounts(before, all);
            if (kept.size() != before.size()) write(kept);
        }
    }

    List<Capture> all() {
        synchronized (LOCK) {
            return read();
        }
    }

    /** False when the queue is full. */
    boolean add(Capture capture) throws GeneralSecurityException, IOException {
        synchronized (LOCK) {
            List<Capture> captures = read();
            if (captures.size() >= CaptureQueue.MAX_WAITING) return false;
            captures.add(capture);
            write(captures);
            return true;
        }
    }

    void remove(Collection<String> ids) throws GeneralSecurityException, IOException {
        synchronized (LOCK) {
            List<Capture> before = read();
            List<Capture> kept = CaptureQueue.without(before, ids);
            if (kept.size() != before.size()) write(kept);
        }
    }

    /** How many of the active account's captures wait; what the widget shows. */
    int waiting() {
        String active = activeAccount();
        return active == null ? 0 : CaptureQueue.count(all(), active);
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private File file() {
        return new File(context.getNoBackupFilesDir(), FILE);
    }

    private List<Capture> read() {
        File file = file();
        if (!file.exists()) return CaptureQueue.decode(null);
        try {
            byte[] sealed = new byte[(int) file.length()];
            try (FileInputStream in = new FileInputStream(file)) {
                int at = 0;
                while (at < sealed.length) {
                    int n = in.read(sealed, at, sealed.length - at);
                    if (n < 0) break;
                    at += n;
                }
            }
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES));
            byte[] plain = cipher.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
            return CaptureQueue.decode(new String(plain, StandardCharsets.UTF_8));
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            return CaptureQueue.decode(null);
        }
    }

    /** Written beside the file and moved over it, so a kill mid-write keeps the old queue. */
    private void write(List<Capture> captures) throws GeneralSecurityException, IOException {
        File file = file();
        if (captures.isEmpty()) {
            if (file.exists() && !file.delete()) throw new IOException("could not clear the capture queue");
            return;
        }
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] sealed = cipher.doFinal(CaptureQueue.encode(captures).getBytes(StandardCharsets.UTF_8));
        File next = new File(file.getParentFile(), FILE + ".next");
        try (FileOutputStream out = new FileOutputStream(next)) {
            out.write(iv);
            out.write(sealed);
            out.getFD().sync();
        }
        if (!next.renameTo(file)) throw new IOException("could not save the capture queue");
    }

    private static SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore keystore = KeyStore.getInstance(KEYSTORE);
        keystore.load(null);
        KeyStore.Entry entry = keystore.getEntry(ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }
}

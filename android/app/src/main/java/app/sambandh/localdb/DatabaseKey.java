package app.sambandh.localdb;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The passphrase of every local database on this device (SPEC §1.9, §8.5).
 *
 * <p>It is generated once, on first use, from {@link SecureRandom} and never leaves the device:
 * what is written to preferences is the passphrase sealed with an AES-GCM key that lives in the
 * Android keystore, so the stored copy is useless without the hardware-backed key. Losing the
 * keystore entry (app data cleared, device restored onto other hardware) loses the local data,
 * which is safe: every account re-syncs from the server.
 */
final class DatabaseKey {
    private static final String PREFS = "sambandh.localdb";
    private static final String ENTRY = "passphrase";
    private static final String ALIAS = "sambandh.localdb.key";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int KEY_BITS = 256;
    private static final int PASSPHRASE_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private DatabaseKey() {}

    /** The passphrase as SQLCipher wants it: the bytes of a hex string, so no byte is NUL. */
    static synchronized byte[] passphrase(Context context) throws GeneralSecurityException, IOException {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SecretKey key = wrappingKey();
        String sealed = prefs.getString(ENTRY, null);
        if (sealed != null) {
            return unseal(key, Base64.decode(sealed, Base64.NO_WRAP));
        }
        byte[] passphrase = hex(random(PASSPHRASE_BYTES)).getBytes(StandardCharsets.UTF_8);
        prefs.edit().putString(ENTRY, Base64.encodeToString(seal(key, passphrase), Base64.NO_WRAP)).commit();
        return passphrase;
    }

    private static SecretKey wrappingKey() throws GeneralSecurityException, IOException {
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
                .setKeySize(KEY_BITS)
                .build()
        );
        return generator.generateKey();
    }

    private static byte[] seal(SecretKey key, byte[] plain) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] iv = cipher.getIV();
        byte[] sealed = cipher.doFinal(plain);
        byte[] out = new byte[iv.length + sealed.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(sealed, 0, out, iv.length, sealed.length);
        return out;
    }

    private static byte[] unseal(SecretKey key, byte[] sealed) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES));
        return cipher.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
    }

    private static byte[] random(int bytes) {
        byte[] out = new byte[bytes];
        new SecureRandom().nextBytes(out);
        return out;
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(Character.forDigit((b >> 4) & 0xf, 16)).append(Character.forDigit(b & 0xf, 16));
        return out.toString();
    }
}

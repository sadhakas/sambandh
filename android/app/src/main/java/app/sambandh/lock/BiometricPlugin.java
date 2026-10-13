package app.sambandh.lock;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;

/**
 * The app lock's biometric unlock (SPEC §8.5, §0.2). A P-256 key lives in the Android keystore
 * and may only be used right after a strong biometric confirmed the user, so the signature it
 * makes over the web layer's challenge is the proof; nothing is trusted because a call returned.
 * New fingerprints void the key, which the app reads as "use the PIN and set it up again".
 */
@CapacitorPlugin(name = "SambandhBiometric")
public class BiometricPlugin extends Plugin {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS_PREFIX = "sambandh.applock.";
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;
    /** COSE id for ECDSA with SHA-256, the only key this plugin makes. */
    private static final int ES256 = -7;

    @PluginMethod
    public void status(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("status", statusName());
        call.resolve(answer);
    }

    @PluginMethod
    public void enrol(PluginCall call) {
        if (!"available".equals(statusName())) {
            call.reject("No biometric is set up on this device", "unavailable");
            return;
        }
        String alias = ALIAS_PREFIX + UUID.randomUUID();
        try {
            KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
            }
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
            generator.initialize(spec.build());
            byte[] publicKey = generator.generateKeyPair().getPublic().getEncoded();
            JSObject answer = new JSObject();
            answer.put("id", alias);
            answer.put("publicKey", encode(publicKey));
            answer.put("alg", ES256);
            call.resolve(answer);
        } catch (Exception e) {
            call.reject("The key could not be created: " + e.getMessage(), "unavailable");
        }
    }

    @PluginMethod
    public void sign(PluginCall call) {
        String alias = call.getString("id");
        String challenge = call.getString("challenge");
        if (alias == null || !alias.startsWith(ALIAS_PREFIX) || challenge == null) {
            call.reject("A key and a challenge are needed", "unavailable");
            return;
        }
        final byte[] bytes;
        final Signature signature;
        try {
            bytes = Base64.decode(challenge, Base64.URL_SAFE);
            KeyStore store = KeyStore.getInstance(KEYSTORE);
            store.load(null);
            PrivateKey key = (PrivateKey) store.getKey(alias, null);
            if (key == null) {
                call.reject("This device no longer holds that key", "invalidated");
                return;
            }
            signature = Signature.getInstance("SHA256withECDSA");
            signature.initSign(key);
        } catch (KeyPermanentlyInvalidatedException e) {
            call.reject("The key was voided by a change to this device's biometrics", "invalidated");
            return;
        } catch (Exception e) {
            call.reject("The key could not be used: " + e.getMessage(), "unavailable");
            return;
        }
        FragmentActivity activity = getActivity();
        activity.runOnUiThread(() -> prompt(call, activity, signature, bytes));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String alias = call.getString("id");
        try {
            if (alias != null && alias.startsWith(ALIAS_PREFIX)) {
                KeyStore store = KeyStore.getInstance(KEYSTORE);
                store.load(null);
                store.deleteEntry(alias);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("The key could not be removed: " + e.getMessage(), "unavailable");
        }
    }

    /** Shows the system prompt; the signature is only made from the crypto object it hands back. */
    private void prompt(PluginCall call, FragmentActivity activity, Signature signature, byte[] challenge) {
        BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock Sambandh")
            .setSubtitle("Use your fingerprint or face, or your PIN instead")
            .setNegativeButtonText("Use PIN")
            .setAllowedAuthenticators(STRONG)
            .setConfirmationRequired(false)
            .build();
        BiometricPrompt prompt = new BiometricPrompt(
            activity,
            ContextCompat.getMainExecutor(activity),
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    BiometricPrompt.CryptoObject crypto = result.getCryptoObject();
                    Signature confirmed = crypto == null ? null : crypto.getSignature();
                    if (confirmed == null) {
                        call.reject("This device did not confirm the key", "unavailable");
                        return;
                    }
                    try {
                        confirmed.update(challenge);
                        JSObject answer = new JSObject();
                        answer.put("signature", encode(confirmed.sign()));
                        call.resolve(answer);
                    } catch (Exception e) {
                        call.reject("The challenge could not be signed: " + e.getMessage(), "unavailable");
                    }
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence message) {
                    call.reject(message.toString(), cancelled(code) ? "cancelled" : "unavailable");
                }
            }
        );
        prompt.authenticate(info, new BiometricPrompt.CryptoObject(signature));
    }

    /** The user said no, or Android took the prompt away: not a failure to report as a problem. */
    private static boolean cancelled(int code) {
        return code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
            || code == BiometricPrompt.ERROR_USER_CANCELED
            || code == BiometricPrompt.ERROR_CANCELED;
    }

    private String statusName() {
        switch (BiometricManager.from(getContext()).canAuthenticate(STRONG)) {
            case BiometricManager.BIOMETRIC_SUCCESS:
                return "available";
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
                return "not_enrolled";
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE:
                return "no_hardware";
            default:
                return "unavailable";
        }
    }

    /** base64url without padding, as the web layer reads keys and signatures. */
    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }
}

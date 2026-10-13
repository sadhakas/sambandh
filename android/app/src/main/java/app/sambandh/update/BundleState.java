package app.sambandh.update;

import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Which web bundles the phone serves (SPEC §0.3). Plain Java so the rules can be tested on the
 * JVM: {@code null} is the bundle built into the APK. A bundle applied over the air is on trial
 * until the web app reports it started; a process start while it is still on trial means it did
 * not, and the previous bundle comes back. A new APK starts from its own bundle.
 */
final class BundleState {
    enum Boot { KEEP, REVERTED, RESET }

    private static final Pattern VERSION = Pattern.compile("^\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.-]+)?$");

    String current;
    String previous;
    String rolledBack;
    boolean trial;
    /** Identifies the installed APK (version code and install time) the state belongs to. */
    String binary;

    static boolean validVersion(String version) {
        return version != null && version.length() <= 64 && VERSION.matcher(version).matches();
    }

    /** Runs once per process start, before the WebView reads which bundle to serve. */
    Boot boot(String binaryNow) {
        if (!binaryNow.equals(binary)) {
            current = null;
            previous = null;
            rolledBack = null;
            trial = false;
            binary = binaryNow;
            return Boot.RESET;
        }
        if (!trial) return Boot.KEEP;
        rolledBack = current;
        current = previous;
        previous = null;
        trial = false;
        return Boot.REVERTED;
    }

    void apply(String version) {
        if (!version.equals(current)) {
            previous = current;
            current = version;
        }
        trial = true;
    }

    void ready() {
        trial = false;
    }

    void rollback() {
        current = previous;
        previous = null;
        trial = false;
    }

    /** The bundles worth keeping on disk: the one served, the one to fall back to, and one just downloaded. */
    Set<String> keep(String downloaded) {
        Set<String> keep = new HashSet<>();
        if (current != null) keep.add(current);
        if (previous != null) keep.add(previous);
        if (downloaded != null) keep.add(downloaded);
        return keep;
    }
}

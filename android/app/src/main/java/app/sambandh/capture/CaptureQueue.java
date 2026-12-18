package app.sambandh.capture;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * The rules of the capture queue, in plain Java so they can be tested on the JVM: what a field
 * may hold, how the queue is written down, and who leaves it. One capture is one line of
 * tab-separated fields; a backslash escapes itself, a tab and a line break.
 */
final class CaptureQueue {
    static final int MAX_NAME = 200;
    static final int MAX_PHONE = 40;
    /** The entry form's limit for the about line. */
    static final int MAX_ABOUT = 500;
    /** More than anyone takes down between two openings of the app; keeps the file small. */
    static final int MAX_WAITING = 500;

    private static final int FIELDS = 5;

    private CaptureQueue() {}

    /** A field as it is kept: one line, no spaces at the ends, never longer than the form allows. */
    static String clean(String value, int max) {
        if (value == null) return "";
        String line = value.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ').trim();
        return line.length() > max ? line.substring(0, max).trim() : line;
    }

    static String encode(List<Capture> captures) {
        StringBuilder out = new StringBuilder();
        for (Capture c : captures) {
            String[] fields = {c.id, c.accountId, c.name, c.phone, c.about};
            for (int i = 0; i < fields.length; i++) {
                if (i > 0) out.append('\t');
                escape(out, fields[i]);
            }
            out.append('\n');
        }
        return out.toString();
    }

    /** Lines that are not a whole capture are left out rather than guessed at. */
    static List<Capture> decode(String text) {
        List<Capture> out = new ArrayList<>();
        if (text == null) return out;
        for (String line : text.split("\n", -1)) {
            if (line.isEmpty()) continue;
            String[] raw = line.split("\t", -1);
            if (raw.length != FIELDS) continue;
            String[] f = new String[FIELDS];
            for (int i = 0; i < FIELDS; i++) f[i] = unescape(raw[i]);
            if (f[0].isEmpty() || f[1].isEmpty() || f[2].isEmpty()) continue;
            out.add(new Capture(f[0], f[1], f[2], f[3], f[4]));
        }
        return out;
    }

    static List<Capture> without(List<Capture> captures, Collection<String> ids) {
        List<Capture> out = new ArrayList<>();
        for (Capture c : captures) if (!ids.contains(c.id)) out.add(c);
        return out;
    }

    /** An account that left the device takes its captures with it, and only its own (SPEC §1.9). */
    static List<Capture> ofAccounts(List<Capture> captures, Collection<String> accountIds) {
        List<Capture> out = new ArrayList<>();
        for (Capture c : captures) if (accountIds.contains(c.accountId)) out.add(c);
        return out;
    }

    static int count(List<Capture> captures, String accountId) {
        int n = 0;
        for (Capture c : captures) if (c.accountId.equals(accountId)) n++;
        return n;
    }

    private static void escape(StringBuilder out, String value) {
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch == '\\') out.append("\\\\");
            else if (ch == '\t') out.append("\\t");
            else if (ch == '\n') out.append("\\n");
            else out.append(ch);
        }
    }

    private static String unescape(String value) {
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch != '\\' || i + 1 == value.length()) {
                out.append(ch);
                continue;
            }
            char next = value.charAt(++i);
            out.append(next == 't' ? '\t' : next == 'n' ? '\n' : next);
        }
        return out.toString();
    }
}

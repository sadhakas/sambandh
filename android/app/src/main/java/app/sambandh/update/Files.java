package app.sambandh.update;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.net.ssl.HttpsURLConnection;

/** HTTPS downloads held to a digest and size, and unpacking a bundle zip without leaving its directory. */
final class Files {
    static final class Failure extends Exception {
        final String code;

        Failure(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    static final class Received {
        final String sha256;
        final long size;

        Received(String sha256, long size) {
            this.sha256 = sha256;
            this.size = size;
        }
    }

    private static final int CONNECT_MS = 15_000;
    private static final int READ_MS = 30_000;

    private Files() {}

    private static HttpURLConnection open(String url) throws Failure {
        if (url == null || !url.startsWith("https://")) throw new Failure("failed", "only https downloads");
        try {
            HttpURLConnection c = (HttpsURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(CONNECT_MS);
            c.setReadTimeout(READ_MS);
            c.setInstanceFollowRedirects(true);
            int status = c.getResponseCode();
            if (status == 404) throw new Failure("not_found", "HTTP 404");
            if (status < 200 || status > 299) throw new Failure("failed", "HTTP " + status);
            return c;
        } catch (IOException e) {
            throw new Failure("offline", e.getMessage() == null ? "network" : e.getMessage());
        }
    }

    /** Reads a small text file, refusing anything over {@code limit} bytes. */
    static String text(String url, int limit) throws Failure {
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream()) {
            byte[] buf = new byte[limit + 1];
            int n = 0;
            int r;
            while (n <= limit && (r = in.read(buf, n, buf.length - n)) > 0) n += r;
            if (n > limit) throw new Failure("too_large", "manifest over " + limit + " bytes");
            return new String(buf, 0, n, "UTF-8");
        } catch (IOException e) {
            throw new Failure("offline", "read failed");
        } finally {
            c.disconnect();
        }
    }

    /**
     * Downloads into {@code into}, stopping as soon as more than {@code size} bytes arrive, and keeps
     * the file only when its SHA-256 and size are exactly the expected ones.
     */
    static Received download(String url, File into, String sha256, long size) throws Failure {
        HttpURLConnection c = open(url);
        MessageDigest digest = sha256();
        long n = 0;
        into.getParentFile().mkdirs();
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(into)) {
            byte[] buf = new byte[64 * 1024];
            int r;
            while ((r = in.read(buf)) > 0) {
                n += r;
                if (n > size) throw new Failure("too_large", "more bytes than the release says");
                digest.update(buf, 0, r);
                out.write(buf, 0, r);
            }
        } catch (IOException e) {
            into.delete();
            throw new Failure("offline", "download interrupted");
        } catch (Failure f) {
            into.delete();
            throw f;
        } finally {
            c.disconnect();
        }
        String got = hex(digest.digest());
        if (n != size || !got.equals(sha256)) {
            into.delete();
            throw new Failure("digest_mismatch", "the download is not the signed file");
        }
        return new Received(got, n);
    }

    /** Unpacks a bundle zip into {@code dir}; an entry that would land outside it, or no index.html, refuses the bundle. */
    static void unzip(File zip, File dir) throws Failure {
        delete(dir);
        dir.mkdirs();
        try {
            String root = dir.getCanonicalPath() + File.separator;
            try (ZipInputStream in = new ZipInputStream(new java.io.FileInputStream(zip))) {
                ZipEntry entry;
                byte[] buf = new byte[64 * 1024];
                while ((entry = in.getNextEntry()) != null) {
                    File out = new File(dir, entry.getName());
                    if (!out.getCanonicalPath().startsWith(root)) throw new Failure("bad_bundle", "entry outside the bundle");
                    if (entry.isDirectory()) {
                        out.mkdirs();
                        continue;
                    }
                    out.getParentFile().mkdirs();
                    try (OutputStream o = new FileOutputStream(out)) {
                        int r;
                        while ((r = in.read(buf)) > 0) o.write(buf, 0, r);
                    }
                }
            }
        } catch (IOException e) {
            delete(dir);
            throw new Failure("bad_bundle", "not a zip");
        } catch (Failure f) {
            delete(dir);
            throw f;
        }
        if (!new File(dir, "index.html").isFile()) {
            delete(dir);
            throw new Failure("bad_bundle", "no index.html");
        }
    }

    static void delete(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File c : children) delete(c);
        f.delete();
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}

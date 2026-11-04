# Releases: the APK, the web bundle and `latest.json`

How a Sambandh release is built and signed (C4-06). The owner's step-by-step setup
(creating the repository, the keys and the Actions secrets) is `docs/ANDROID-RELEASE.md`;
this file is the reference for what the workflow does and what the app can rely on.

There is no Play Store: the APK is downloaded from the project's GitHub releases, and web
changes reach installed apps over the air as a signed bundle (SPEC §0.3).

## What a release contains

`.github/workflows/release.yml` runs on a tag `v<version>` and publishes three assets:

| Asset | What it is |
| --- | --- |
| `sambandh-<version>.apk` | The Android app, signed with the release keystore. |
| `sambandh-web-<version>.zip` | The same web build the APK ships with, as the over-the-air bundle. |
| `latest.json` | What the app checks on start and foreground to find out whether it is behind. |

The web bundle is built **once** and used for both, so the bundle an installed app downloads
is byte-for-byte the one inside the APK of that release.

The workflow does not run the project's gate: `npm run check` needs a live Supabase, which
Actions has not got. Tag a commit that `npm run check` has passed on; the workflow builds,
signs and verifies, nothing more.

Running the workflow by hand (`workflow_dispatch`) builds and verifies everything but
publishes nothing: the three files are kept as a run artifact for a week.

## Versions

* **Web version** — `web/package.json`'s `version`. Sent as `x-client-version` and checked by
  `check_version` (§9.1). The tag must be `v` plus this version; the workflow stops if it is not.
* **Native version** — `android/native-version.txt`, a whole number. Sent as `x-native-version`,
  used as the APK's `versionCode`, and reported in `latest.json`. The debug build
  (`npm run android:debug`) reads the same file.

Bump the native version whenever native code changes, so that a phone treats the new APK as an
update. A release whose native version is unchanged is a web-only release: installed apps take
it over the air and never need the APK.

## `latest.json`

```json
{
  "schema": 1,
  "version": "1.2.3",
  "nativeVersion": 4,
  "releasedAt": "2026-10-13T09:00:00.000Z",
  "bundle": { "file": "sambandh-web-1.2.3.zip", "url": "https://…", "sha256": "…", "size": 1234 },
  "apk": { "file": "sambandh-1.2.3.apk", "url": "https://…", "sha256": "…", "size": 5678 },
  "signature": "…"
}
```

The app reads it from
`https://github.com/<owner>/<repo>/releases/latest/download/latest.json`, which GitHub always
resolves to the newest release.

### What the signature covers

ECDSA P-256 with SHA-256; the signature is base64 IEEE P-1363 (raw r‖s) and the public key is
base64 SPKI, the shapes `crypto.subtle.importKey`/`verify` take, because the app verifies with
WebCrypto. The signed bytes are, newline-joined:

```
sambandh-release-v1
version=1.2.3
native=4
bundle_sha256=<hex>
bundle_size=<bytes>
apk_sha256=<hex, or - when the release has no APK>
```

Every field is bound to every other, so a signature cannot be lifted from one release onto
another: changing the bundle, its size, the version or the native version all change the bytes
that were signed. The URLs are deliberately **not** signed — they say where bytes come from,
never whether to trust them; the digest decides that once the bytes arrive.

The private key exists only as the Actions secret `BUNDLE_SIGNING_KEY`. The public half is a
repository variable, built into the app at `VITE_BUNDLE_PUBLIC_KEY`, and is what the app uses
to accept or reject a downloaded bundle.

## What the app does with it (C4-07)

The Android app (`web/src/update/`, native side `android/app/src/main/java/app/sambandh/update/`)
reads `latest.json` on start and every foreground, through the `SambandhUpdater` plugin (GitHub
release assets send no CORS headers, so the WebView cannot fetch them itself). The workflow
builds the app with `VITE_UPDATE_URL` set to the "latest" address above and
`VITE_BUNDLE_PUBLIC_KEY`; a build without both, such as `npm run android:debug`, takes no updates.

* Nothing in the manifest is used until its signature checks against the built-in key.
* **Same native version, newer web version**: the bundle is downloaded, held to the signed digest
  and size (by the plugin while it arrives, and again by the app), unpacked into the app's files,
  and offered as "Update available, reload". A bundle is only ever taken by the APK it was built
  for, because it calls that APK's native plugins.
* **Newer native version**: the app offers "Download and install"; the APK is held to the signed
  digest and handed to Android's installer, which also insists on the same signing key. The
  first time, Android asks the user to allow Sambandh to install apps.
* The bundle in use and the one before it are kept. An applied bundle is on trial until the app
  starts on it; if the app is started again before that, the previous bundle comes back and the
  failed version is never offered again (a later release is). Installing a new APK drops every
  downloaded bundle and starts from the one inside the APK.
* Local data and queued edits are in the local database, which no update touches (§9.2).

`npm run android:test` runs the JVM tests of the native bundle rules (not part of `npm run check`,
which needs no Gradle).

## Secrets and variables

Nothing below is in the repository, and the debug build works without all of it.

| Name | Kind | What it is |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | secret | The release keystore, base64 of the `.jks` file. |
| `ANDROID_KEYSTORE_PASSWORD` | secret | Its store password. |
| `ANDROID_KEY_ALIAS` | secret | The key alias inside the keystore. |
| `ANDROID_KEY_PASSWORD` | secret | That key's password. |
| `BUNDLE_SIGNING_KEY` | secret | The bundle signing private key, PKCS#8 PEM. |
| `SUPABASE_ANON_KEY` | secret | The anon key the release build talks to Supabase with. |
| `SUPABASE_URL` | variable | The Supabase project URL the release build points at. |
| `VAPID_PUBLIC_KEY` | variable | Web Push public key (the PWA half of §6.5). |
| `BUNDLE_PUBLIC_KEY` | variable | The public half of `BUNDLE_SIGNING_KEY`. |
| `PUBLIC_URL` | variable | The website's `https://` address, built in as `VITE_PUBLIC_URL`: the app runs at `https://localhost`, so its invite links and sign-in mail point at the website instead. Gradle also gets it (`SAMBANDH_PUBLIC_URL`): the APK claims that host's `/auth/callback` and `/invite` links (App Links), and the workflow checks the APK does and that `web/public/.well-known/assetlinks.json` lists the release certificate. |

The workflow writes the keystore to the runner's temporary directory, never into the checkout,
and deletes it in a step that runs even when the build fails. The passwords reach Gradle as
environment variables, never on a command line, where they would show up in the log.

## Making the keys (once)

```sh
# The bundle signing key. Prints the secret and the variable; clear the terminal afterwards.
node scripts/release/cli.ts keygen

# The release keystore. Keep the .jks and its passwords safe: losing them means every phone
# has to uninstall before it can take an update.
keytool -genkeypair -v -keystore sambandh-release.jks -alias sambandh \
  -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 sambandh-release.jks   # paste into ANDROID_KEYSTORE_BASE64, then delete the file
```

## The release CLI

`scripts/release/cli.ts` is plain Node (no dependencies, no build step):

```sh
node scripts/release/cli.ts keygen
node scripts/release/cli.ts sign   --version V --native-version N \
    --bundle FILE --bundle-url URL [--apk FILE --apk-url URL] --out latest.json
node scripts/release/cli.ts verify --manifest latest.json --bundle FILE [--apk FILE] \
    --public-key BASE64
```

`sign` reads the private key from `BUNDLE_SIGNING_KEY` in the environment and never prints it.
The workflow runs `verify` on its own output before publishing, so a release that would not
install is caught in the build and not on a phone.

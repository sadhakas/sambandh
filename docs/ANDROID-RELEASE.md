# Android release: the owner's checklist

Everything here is done once by the owner, outside the build sandbox: creating the repository,
the keys, the secrets and the Firebase project, and trying the app on a real phone. The sandbox
built and unit-tested all of it but never ran it on GitHub or on a device. What the workflow does
and how `latest.json` is signed is in `docs/RELEASES.md`; push delivery is in `docs/PUSH.md`.

Ground rules for every step:

* The app id is `app.sambandh`. It is the app's permanent identity on every phone and in
  Firebase; never change it.
* Never commit a keystore (`*.jks`), `google-services.json`, a service-account JSON, a private key
  or a password. `android/.gitignore` refuses the first two; the rest must stay out by hand.
  Secrets live in GitHub Actions secrets, the Supabase function secrets, and a password manager.
* The debug build (`npm run android:debug`) needs none of it and must keep building without it.

Tick each box as you go.

## 1. The GitHub repository

- [ ] Create the repository on GitHub and push `main`.
- [ ] Make releases public. The app reads
      `https://github.com/<owner>/<repo>/releases/latest/download/latest.json` without signing
      in, so the repository itself must be **public**: assets of a private repository's
      releases need a token, which no phone has. If the code must stay private, publish the
      releases from a second, public repository (and change `VITE_UPDATE_URL` in the workflow).
- [ ] Settings → Actions → General: allow GitHub Actions, and under "Workflow permissions"
      leave the default; the workflow asks for `contents: write` itself.

## 2. The keys (once, on your own machine)

Two keys, two different jobs. Keep both, with their passwords, in a password manager; losing
either is costly.

- [ ] **Release keystore** (signs the APK). Losing it means every phone must uninstall the app,
      and lose its local data, before it can take an update.

      ```sh
      keytool -genkeypair -v -keystore sambandh-release.jks -alias sambandh \
        -keyalg RSA -keysize 4096 -validity 10000
      base64 -w0 sambandh-release.jks   # becomes ANDROID_KEYSTORE_BASE64
      ```

      Store the `.jks` file itself in the password manager, then delete it from disk.
- [ ] **Bundle signing key** (signs `latest.json`, so the app only takes your over-the-air
      bundles).

      ```sh
      node scripts/release/cli.ts keygen
      ```

      It prints the private key (`BUNDLE_SIGNING_KEY`, a secret) and the public key
      (`BUNDLE_PUBLIC_KEY`, a variable). Clear the terminal afterwards. The public key is built
      into every app; changing it later means the apps already installed refuse every new
      bundle until they install a new APK.
- [ ] **App Links** (emailed and invite links open the installed app, C4-09). The website vouches
      for the app in `web/public/.well-known/assetlinks.json`, which must list the release
      keystore's SHA-256 fingerprint (colon-separated, upper case). The release workflow prints it
      ("certificate SHA-256 digest") and stops if the file does not list it. A new keystore means
      adding its fingerprint there before the next release.

## 3. Actions secrets and variables

Settings → Secrets and variables → Actions. Secrets go under "Secrets", variables under
"Variables". The workflow stops with a message naming any it needs and cannot find.

| Name | Kind | Value |
| --- | --- | --- |
| `ANDROID_KEYSTORE_BASE64` | secret | The `base64 -w0` output from step 2. |
| `ANDROID_KEYSTORE_PASSWORD` | secret | The keystore password you gave `keytool`. |
| `ANDROID_KEY_ALIAS` | secret | `sambandh` (the `-alias` above). |
| `ANDROID_KEY_PASSWORD` | secret | The key password (the same as the store password unless you chose another). |
| `BUNDLE_SIGNING_KEY` | secret | The private key printed by `cli.ts keygen`, the whole PEM. |
| `SUPABASE_ANON_KEY` | secret | The hosted Supabase project's anon key. |
| `SUPABASE_URL` | variable | The hosted Supabase project URL, `https://<project-ref>.supabase.co`. |
| `VAPID_PUBLIC_KEY` | variable | The Web Push public key from `node scripts/gen-vapid.mjs` (`docs/PUSH.md`). |
| `BUNDLE_PUBLIC_KEY` | variable | The public key printed by `cli.ts keygen`. |
| `PUBLIC_URL` | variable | The website's address, `https://<your-domain>`, where the PWA is served. The app itself runs at `https://localhost`, so invite links it shows and the link in sign-in mail point here, and the APK claims this host's `/auth/callback` and `/invite` links (App Links). |

- [ ] All ten are set.
- [ ] Run the workflow once by hand (Actions → Release → Run workflow). It builds and verifies
      everything and publishes nothing; the APK, the zip and `latest.json` are kept as a run
      artifact for a week. Fix any missing name it reports before tagging.
- [ ] In the hosted Supabase project, Authentication → URL Configuration: the Site URL is
      `PUBLIC_URL`, and `<PUBLIC_URL>/auth/callback` is a redirect URL. The email links are built
      from the Site URL.
- [ ] Authentication → Emails → Templates: copy the three templates from `supabase/templates`
      (the local stack uses the same files, see `[auth.email.template.*]` in `supabase/config.toml`
      for the subjects): **Confirm signup** ← `confirmation.html`, **Magic link** ←
      `magic_link.html`, **Reset password** ← `recovery.html`. Each carries the 6-digit code and a
      link straight to `<Site URL>/auth/callback`, which App Links can hand to the app.

## 4. Firebase and FCM (optional; reminders still fire offline without it)

Without this the app's own alarms deliver reminders (§0.2) and push stays off. With it, the
server also pushes reminders and "marked done" notices to the phone.

- [ ] In the Firebase console create a project and add an Android app with package name
      `app.sambandh`.
- [ ] Download `google-services.json` into `android/app/` on the machine that builds. It is
      gitignored; never commit it. For release builds, it has to reach the runner: add it as a
      secret and a workflow step that writes it, in a later change, or build releases with push
      off until then (the workflow builds without it).
- [ ] Project settings → Service accounts → Generate new private key. Put the whole JSON on one
      line as `FCM_SERVICE_ACCOUNT_JSON` in `supabase/functions/.env` (gitignored), then
      `supabase secrets set --env-file supabase/functions/.env` and
      `supabase functions deploy send-reminder-push`. Delete the downloaded file afterwards.
- [ ] Follow the rest of `docs/PUSH.md` "One-time setup" (vault secrets for the cron job).

## 5. Protect the account and the branch

The release keystore and the bundle key are only as safe as the GitHub account that holds them:
anyone who can push a tag can ship code to every installed app.

- [ ] Turn on two-factor authentication (2FA) for every GitHub account with write access, and
      for the Firebase / Google account and the Supabase account.
- [ ] Settings → Branches (or Rules → Rulesets): add branch protection for `main`: require a
      pull request, block force pushes and deletion.
- [ ] Add a tag ruleset for `v*` so only you (or admins) can create release tags.
- [ ] Settings → Actions → General: require approval for workflows from outside collaborators.

## 6. The first release

- [ ] On a commit where `npm run check` passed, set `web/package.json`'s `version` and, when
      native code changed, bump `android/native-version.txt`.
- [ ] `git tag v<version> && git push origin v<version>`. The tag must match the version.
- [ ] The release page shows `sambandh-<version>.apk`, `sambandh-web-<version>.zip` and
      `latest.json`, and the "latest" link above serves that `latest.json`.

## 7. The debug APK on a phone against a LAN Supabase

For trying a change before any release. The debug build allows plain HTTP (its own
`network_security_config.xml`), so it can talk to the local Supabase on your machine.

- [ ] On the dev machine, start the local Supabase and find the machine's LAN address
      (`ip addr` or `ipconfig`). The phone and the machine must be on the same network, and the
      firewall must let the phone reach port 54321.
- [ ] Seed a login: `node scripts/seed-demo.mjs` (local test account
      `demo@sambandh.test` / `DemoPass-2026`), or use a fixture user from `tests/helpers`.
- [ ] Build pointing at that address (from the repository root, with the local anon key):

      ```sh
      VITE_SUPABASE_URL=http://<lan ip>:54321 VITE_SUPABASE_ANON_KEY=<local anon key> npm run android:debug
      ```

- [ ] Turn on USB debugging on the phone (Settings → About → tap Build number seven times, then
      Developer options → USB debugging) and install:

      ```sh
      adb install -r android/app/build/outputs/apk/debug/app-debug.apk
      ```

- [ ] Sign in. Codes and links sent by email land in Mailpit on the dev machine
      (`http://localhost:54324`); type the code into the app rather than opening a link on the
      phone. `adb logcat | grep -i -e sambandh -e capacitor` shows the app's log.
- [ ] A debug build and a release build are signed by different keys: uninstall one before
      installing the other.

## Device checks

Every behaviour the sandbox could not run is a row in `docs/ANDROID-DEVICE-CHECKS.md`, with how
to check it and what to expect. Work through it with the debug APK (and, for C4-06 and C4-07, a
release APK and a test release), and fill in the last column with your name, the date and the
Android version. Until a row is ticked, the behaviour is built and unit-tested but not verified.

| Task | What to check on the phone |
| --- | --- |
| C4-01 | The APK installs and opens; the build talks to the Supabase set at build time; sync calls carry `x-native-version`. |
| C4-02 | The local database is encrypted on disk; the key survives restarts; clearing storage starts clean; sign-out removes only that account's file; FTS search works; speed with ~10,000 contacts. |
| C4-03 | The contacts permission is asked only at import; refusing it is handled; the address book is read correctly; import uses the usual preview; nothing from the phone is uploaded without an import; the "On your phone as …" hint; a large address book stays usable. |
| C4-04 | A reminder fires offline; alarms follow changes; the notification permission is asked only in Settings; refusing it leaves the app working; sign-out removes alarms; the build without `google-services.json` works; FCM delivery once Firebase is set up; "marked done" reaches the owner. |
| C4-05 | Biometric unlock offered only when enrolled; it opens the lock; cancelling costs no PIN try; a new fingerprint voids the key; the lock covers every account on resume; the post-call prompt on resume and never otherwise; a too-old native version blocks the app. |
| C4-06 | The published APK installs and the next one installs over it; a release APK cannot replace a debug build; the release build talks to the hosted Supabase over HTTPS; `latest.json` is reachable from the phone. |
| C4-07 | A web-only release arrives over the air; queued offline edits survive it; a tampered release is refused; a broken bundle is rolled back; a new APK replaces any bundle; a newer native version offers the APK and the installer; no service worker runs in the app. |
| C4-09 | Android verifies the website; emailed sign-in and reset links and invite links open the installed app, warm and cold; other website links stay in the browser. |
| C4-10 | The back gesture leaves the app from its first screen; "Turn on notifications" in a build without Firebase asks for the permission and does not crash (with the C4-04 row). |
| C4-11 | "Download and install" downloads the next APK and opens the installer; a web-only release arrives over the air (from 0.3.0 on; earlier installs cannot download). |
| C4-12 | The quick capture widget can be placed and opens its small sheet without opening the app; captures become contacts when the app is next opened, once, in the right account and pool; a number another contact has is offered for review; waiting captures are sealed on the phone. |

- [ ] Every row of `docs/ANDROID-DEVICE-CHECKS.md` is ticked, or has a note on what failed. A
      failure goes back into `PLAN.md` as a new task.

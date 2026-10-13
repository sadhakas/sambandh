# Android device checks

The C4 sandbox has no emulator and no device. Each C4 task spells out what passes
automatically (unit tests against a fake plugin interface, `npm run android:debug`
building the APK) and what the owner must still check with the debug APK on a real
Android phone. This file is the running list of those device checks: a task is only
truly done when its row here is ticked by the owner. The list grows one row per task
and is reviewed in C4-08.

Format: one row per thing to check, with the task that added it, what to do, and
what to expect. "Pass" is literal; add a date and the Android version alongside.

| Task | Check | How | Expected | Checked (owner / date / Android version) |
| --- | --- | --- | --- | --- |
| C4-01 | Debug APK installs on an Android phone and the app opens. | `adb install android/app/build/outputs/apk/debug/app-debug.apk`; tap the Sambandh icon. | The web shell appears (sign-in screen); no crash in `adb logcat`. | — |
| C4-01 | Native build points at the LAN Supabase set at build time. | Build with `VITE_SUPABASE_URL=http://<lan ip>:54321 VITE_SUPABASE_ANON_KEY=<anon> npm run android:debug`, install; sign in with a user from `tests/helpers`. | Sign-in works (cleartext allowed on the debug build). | — |
| C4-01 | Sync calls carry `x-native-version`. | On the dev machine, tail Supabase's PostgREST logs; sign in and let an initial pull run. | Every `/rpc/sync_pull`, `/rpc/sync_push`, `/rpc/sync_pull_marks` and `/rpc/check_version` request includes an `x-native-version` header (value `1` or whatever `VITE_NATIVE_VERSION` was). | — |
| C4-02 | The local database on the device is encrypted. | `adb shell run-as app.sambandh ls no_backup/`, then `adb exec-out run-as app.sambandh cat no_backup/sambandh-<account>.db > /tmp/local.db`; `head -c 16 /tmp/local.db` and `sqlite3 /tmp/local.db .tables`. | The file does not begin with `SQLite format 3`, and plain `sqlite3` refuses it ("file is not a database"). | — |
| C4-02 | The key is generated once and kept in the keystore, so data survives a restart. | Sign in, let the first sync finish, force-stop the app, reopen it offline. | The contacts are still there with no re-sync and no "opened without encryption" error. | — |
| C4-02 | Clearing app data loses the key and starts clean. | Settings → Apps → Sambandh → Clear storage, reopen, sign in again. | The app opens, signs in and re-syncs from cursor 0; no crash and no corrupt-database error in `adb logcat`. | — |
| C4-02 | Sign-out and revocation purge only that account's file. | With two accounts signed in, sign out of one; `adb shell run-as app.sambandh ls no_backup/`. | Only the signed-out account's `sambandh-<account>.db` is gone; the other account still opens with its data. | — |
| C4-02 | SQLCipher runs the real local schema: FTS5, the trigram phone index and the triggers. | After a sync, search a contact by name prefix and by the last digits of a phone number; edit a contact and search for the new name. | Both searches return the contact and the edit is searchable at once (the FTS triggers fired); no "no such module" error in `adb logcat`. | — |
| C4-02 | Encrypted SQLite is fast enough on a phone. | On an account with ~10,000 contacts: time the first sync, then type in the search box. | The first sync finishes without an ANR and search stays responsive (same budgets as the PWA perf run, SPEC §8.1). | — |

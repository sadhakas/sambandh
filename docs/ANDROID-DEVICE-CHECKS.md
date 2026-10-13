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

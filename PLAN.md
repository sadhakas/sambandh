# Client plan (DRAFT, not active until approved)

Backend is done (PLAN.md T01–T29, TRACE.md). This plan builds the PWA in three phases. Run one phase per loop run, review between runs.

## Decisions
- One repo. Backend stays at repo root (`supabase/`, `tests/`). New client in `web/` (own `package.json`). Root `npm run check` runs the backend gate and `npm --prefix web run check`.
- React + Vite + TypeScript (strict), React Router, Tailwind + shadcn/ui, mobile-first. No design files: clean defaults.
- Local DB: SQLite-WASM in a worker, stored in OPFS, behind a `LocalDb` interface; the same build runs in-memory in Vitest. FTS5 for local search. Versioned migrations (§9.3).
- Local DB is the source of truth for the UI. Reads are local queries; writes go to the local DB and an outbox first, the network never blocks the UI (§3.4).
- Types: generated from the live backend. `npm run types:gen` (openapi-typescript against PostgREST `/rest/v1/`, reachable from the sandbox) writes `web/src/db/types.gen.ts`; `check` fails if it is stale.
- Tests: Vitest (unit and integration against the real local Supabase, real fixture users from `tests/helpers`) and Playwright (UI flows). The backend permission suite stays the authority on access; client tests assert UX behaviour and sync correctness, never permissions alone.
- Out of this plan (done by hand later): Capacitor Android shell, native contacts (5.1/5.2 native), FCM and local notifications, encrypted SQLite, biometrics, APK distribution and OTA.

## Backend facts the client must respect
- `sync_pull(org, cursor, limit, protocol)` is per org, paged, collapses repeated changes in a window; loop on `has_more`. `sync_push(batch)` applies mutations in order, one savepoint each; rejects carry a reason code.
- `sync_pull_marks` is a separate per-user stream (match marks span orgs).
- `access_revoked` events purge per contact (keep if still reachable via another pool); org removal means wipe that org. Gaining access does not backfill: do a fresh pull from cursor 0 for that org.
- Send `x-client-version` (and `x-native-version` in the app) on sync calls; call `check_version` on start and foreground.
- `create_reminder` must always carry the user's IANA time zone.
- Sign-in, signup and reset screens ignore the auth response and always show: "If you have been invited, you will receive an email to sign in." (accepted §1.1 reading).
- Reminders, timeline events, authors and created times come from the database; the client never fabricates them.

## Phase C1: data layer (no screens beyond a dev harness)
- [x] C1-01 Scaffold `web/` (Vite, React, TS strict, Vitest, eslint, Tailwind, shadcn init, PWA plugin skeleton), env handling, `types:gen`, root `check` runs both gates, Playwright installed. Done when: `npm run check` is green with a smoke test hitting the local API from `web/`.
- [x] C1-02 `LocalDb` interface plus SQLite-WASM worker implementation (OPFS in browser, in-memory in tests): open per account, exec, query, transactions, versioned migrations, FTS5. Done when: same test suite passes for in-memory and a browser-run OPFS check.
- [x] C1-03 Local schema and migrations mirroring every synced entity (orgs, pools and roles, levels, fields, options, groups and members, contacts with phones, emails, tags, field values, pools, timeline entries, reminders, match marks), plus `outbox`, `sync_cursor`, `kv`, FTS index. Done when: schema tests and a 10,000-contact search benchmark under a stated budget.
- [x] C1-04 Accounts and auth core (§1.9, §1.11): supabase-js session per account, per-account local DB name, add and switch accounts, sign-out and revocation purge only that account, magic link, 6-digit code and password APIs. Done when: two accounts hold separate data and purge independently.
- [x] C1-05 Pull engine (§8.1, §8.4): per-org cursor, paged initial sync with progress events, transactional apply, deletes, `access_revoked` per-contact purge, org wipe, fresh pull on access gain, marks stream. Done when: tests with real backend fixtures cover initial sync, incremental, revoke kept-via-other-pool, org removal.
- [x] C1-06 Outbox and push (§3.4, §8.3): local-first writes, mutation queue with client ids, batching, ordering, backoff, idempotent retry, rejected-mutation handling (discard local effect and surface a notice per §8.4). Done when: offline edits by two clients reconcile with later-accepted-wins per field, set-valued adds both survive, archive beats edit.
- [x] C1-07 Mutation API: typed local functions for every user action (contacts and children, notes, calls, reminders, levels, pools, fields as needed by screens). Each writes local state and enqueues. UX-only permission prechecks from local role data. Done when: each function has tests for local effect and outbox payload, and a round-trip test against the backend.
- [x] C1-08 Realtime and connectivity (§8.2): subscribe to private org topics, trigger pull on events, reconnect handling, online/offline state. Done when: change by one client appears in another within a stated time in a test.
- [x] C1-09 Version gate and updates (§9.1–9.3): `check_version` at start and foreground, forced-update state, version headers, outbox kept and migrated across local schema upgrades, service worker update hook. Done when: below-minimum client blocks sync and keeps queued edits.
- [x] C1-10 Lease (§8.5 data part): record last successful sync per account, 14-day expiry locks and wipes that account's local data until reconnect. Done when: tested with a faked clock.
- [x] C1-11 Matching engine (§3.8): E.164 normalisation with the org default country, client-side unified view across pools and the account's orgs, per-user marks applied (not same person, ignore value), "All orgs" search, never across accounts. Done when: tests for pool, cross-org, marks and cross-account isolation.
- [x] C1-12 Integration suite and perf: scripted two-device scenarios against the real backend, 10,000-contact initial sync and search within budget. Write `docs/CLIENT-ARCH.md` (module map, data flow, how to add an entity). Done when: suite is green and the doc exists.

## Phase C2: core screens (each gets a Playwright flow test)
- [x] C2-01 App shell: routing, layout, org and pool switcher showing role per pool ("admin (org)" for implicit), sync and offline indicator, error and notice system.
- [x] C2-02 Auth screens: sign in (code, link, password), reset, the generic invite notice, account switcher and add account.
- [x] C2-03 Invite accept screen (§1.8): inviter, org, role, Accept and Decline, and every error state (expired, used, declined, wrong email with switch or add account). Token consumed only on explicit Accept.
- [x] C2-04 Contact list: local search, filters (pool, field value, tag or flag, level, field group), last contacted, virtualised for 10,000.
- [x] C2-05 Contact detail: fields (all non-empty custom), tags, level, org and pool indicator, unified view from other pools and orgs, call and edit actions.
- [x] C2-06 Add and edit form: group chips (per user per device, Reset), field search, multi phones and emails, photo upload, rapid save.
- [x] C2-07 Timeline: add note, "change time", edit and delete per role, filters by kind and author, auto events, call logging prompt after Call that survives app kill (§6.3), follow-up reminder in one step.
- [x] C2-08 Reminders: create (private or shared, time zone sent), assign, done, due and overdue views.
- [x] C2-09 Levels: board grouped by level plus list view; move contacts.
- [x] C2-10 Role-aware UI: viewer, editor and admin affordances, rejected-mutation notices, empty and loading states, mobile and desktop layouts reviewed with screenshots.

## Phase C3: admin and extras
- [x] C3-01 Org admin: members, invites (single and pasted bulk, role picker, pre-assign pools, status list, resend, revoke), pool management and pool roles.
- [x] C3-02 Fields, groups and levels admin (stable option ids, archive, move-or-clear on level delete).
- [x] C3-03 CSV import with column mapping, preview, row validation, duplicate summary with add-existing option (§5.3, §5.5); bulk select and bulk tag, field, level with counts and overwrite confirmation (§5.4).
- [x] C3-04 Add from phone via Contact Picker where supported, with the "uploads other people's details" notice; hidden on iOS (§5.1).
- [x] C3-05 Global admin console (§1.10): create org, invite creator, promote owner.
- [x] C3-06 Archive, restore, purge (owner) and pool archive screens.
- [x] C3-07 PWA: manifest, icons, service worker, offline shell, update prompt, install guidance, Web Push subscription flow (`register_push_subscription`).
- [x] C3-08 App lock (PIN, WebAuthn where supported) and lease UI (§8.5), documented PWA storage limits.
- [x] C3-09 Settings, accessibility pass, performance pass at 10,000 contacts, Lighthouse PWA check.
- [x] C3-10 `CLIENT-TRACE.md`: each client-side spec requirement to its test; list what is left for the native Android phase.

## 0.4.0: owner's revision (SPEC v3)
- [x] Test suite cut to essentials; gate on the dev server only.
- [x] Backend: about, assignee, phone parts and dedup, instant calls, pool move, profiles, mail and assigned notices (migrations 66 to 73).
- [x] Client: phone module, local schema v6, mutations, contact screens, call bar, reminders, admin screens, sign-in, invite join, profile.
- [ ] Owner: Vault secrets for mail (`docs/MAIL.md`), redeploy `send-reminder-push`, device checks in `docs/ANDROID-DEVICE-CHECKS.md` (rows 0.4.0), raise `min_web_version` to 0.4.0 after the release.

## Phase C4: Android app and GitHub Releases
Decisions (owner): APK and OTA web bundles are published as GitHub Releases. App id `app.sambandh` (permanent identity; do not change). Push sending uses the existing Edge Function, extended for FCM. The sandbox for this phase is `loop/Dockerfile.c4` (JDK 21, Android SDK 35 and build-tools 35.0.0 already installed, x86-64 under emulation; Gradle cache persists in a volume). There is no emulator or device: tasks are done when the app builds and its unit tests pass; the owner checks real-device behaviour with the debug APK. Native plugin behaviour that cannot run in the sandbox is tested against a fake of the plugin interface, and each task states what remains for a device check in `docs/ANDROID-DEVICE-CHECKS.md` (create it in C4-01 and append to it).
- [x] C4-01 Scaffold Capacitor around the existing `web/` build (app id `app.sambandh`, name Sambandh), `android/` project committed (no secrets, no local.properties), a `native` build mode that reads `VITE_SUPABASE_URL` and keys at build time, debug builds allow cleartext to a LAN Supabase for local testing, `x-native-version` plumbing stub. Root `npm run check` stays green; add `npm run android:debug` that produces a debug APK in the container. Done when the debug APK builds and the checks pass. Create `docs/ANDROID-DEVICE-CHECKS.md`.
- [x] C4-02 `LocalDb` implementation for Android using encrypted SQLite (SQLCipher via a Capacitor plugin) behind the same interface; the key is generated once and kept in the Android keystore; the shared LocalDb contract suite runs against it through a fake plugin bridge; web and Android select the implementation at startup. Done when the contract suite passes for the Android adapter and the APK builds.
- [x] C4-03 Native contacts: "Add from phone" with the permission asked only at import (§5.1), upload notice kept, and the read-only local personal layer (§5.2): device contacts stay on the device, never uploaded unless imported, used only for name or number hints. PWA behaviour unchanged. Done when unit tests (fake plugin) and the APK build pass.
- [x] C4-04 Reminders and push on Android: local notification scheduling so reminders fire offline (reschedule on sync and on reminder changes), FCM token registration through `register_push_subscription` (platform `fcm`), and FCM sending in the Edge Function (`supabase/functions/send-reminder-push`): an injectable `sendFcm` in `logic.ts` with tests, and an FCM HTTP v1 sender in `index.ts` using a service-account secret (`FCM_SERVICE_ACCOUNT_JSON`, never committed; document setup in `docs/PUSH.md`). `google-services.json` is not committed; the build works without it and push stays off. Done when logic tests pass and the debug APK builds without Firebase config.
- [x] C4-05 App lock with biometrics plus PIN on Android; post-call prompt on app resume (§6.3); `x-native-version` header sent on sync and `check_version`, minimum native version enforced (§9.1). Done when unit tests pass and the APK builds.
- [x] C4-06 GitHub Actions workflow: build the web bundle and a release APK, sign with a keystore from Actions secrets (never in the repo), create a release with the APK, a web bundle zip and `latest.json` (version, native version, sha256, bundle signature). Workflow file and signing script only; it cannot be run in the sandbox. Done when the workflow lints (actionlint if installable) and the script is unit-tested with a throwaway key.
- [x] C4-07 In-app update flow (§0.3, §9.1): check `latest.json` on start and foreground, download the bundle, verify its signature against a public key embedded in the app, apply the OTA bundle, keep the previous bundle for rollback; when the native version is too old download the APK and hand it to the Android installer. Queued offline edits are kept across updates (§9.2). Done when unit tests pass (signature accept, tamper reject, rollback) and the APK builds.
- [x] C4-08 Owner checklist `docs/ANDROID-RELEASE.md`: create the GitHub repo and make releases public, generate the keystore and the bundle signing key, add the Actions secrets, Firebase project and FCM service account, turn on 2FA and branch protection, install the debug APK on a phone and point it at a LAN Supabase, and the list of device checks from `docs/ANDROID-DEVICE-CHECKS.md`. Finish with `CLIENT-TRACE.md` updated for the Android requirements and what is left unverified without a device.
- [x] C4-09 App Links (launch prep): emailed sign-in, confirmation and reset links and invite links open the installed Android app. The email templates live in `supabase/templates` and link to the website's `/auth/callback` with a token hash (plus the 6-digit code, §1.1); the APK claims `/auth/callback` and `/invite` on `PUBLIC_URL`'s host with a verified intent filter; the website serves `/.well-known/assetlinks.json` for the release certificate; `web/src/links/` opens each link on its in-app screen. Done when the release workflow checks both ends, unit tests cover the link handling, and the device checks are written.
- [x] C4-10 Fixes from the first release on a phone: the back gesture leaves the app from its first screen; "Turn on notifications" without Firebase asks for the permission the phone's alarms need instead of crashing; the website's phone picker is not offered in Brave or Samsung Internet. Done when unit tests cover each, the gate is green and the device check is written.
- [x] C4-11 In-app updates download on a phone: the updater plugin reads the signed size as the bridge delivers it (an `Integer`), for the APK and the over-the-air bundle; a failed APK download blames the connection only when offline and offers the APK in the browser. Done when a JVM test covers the size, the download code fetches the real published APK, and the gate is green.
- [x] C4-12 Quick capture widget (owner's request, 2026-12-18; SPEC §4.5): a home screen widget (`app.sambandh.capture`) whose tap opens a small native sheet with name, phone and about; the capture is sealed on the phone and `web/src/capture/` adds it as a contact through `createContact` when the account's session opens or the app returns to the front. Done when the debug APK builds, the JVM and Vitest tests pass, and the device checks are written.

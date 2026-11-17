# Client architecture (`web/`)

The PWA is local-first (SPEC §3.4): screens read the local SQLite database, user actions write
locally plus an outbox, and a sync stack moves data between the outbox, the local db and
Supabase in the background. Permissions are enforced by the database; the client only prechecks
for UX. Reasons behind individual choices are in `PROGRESS.md` under "Decisions".

## Module map

Each folder has one concern and an `index.ts` that is its public surface. A module imports only
modules listed above it in this table.

| Folder | Concern | Main exports |
| --- | --- | --- |
| `lib/` | env mapping (`SUPABASE_*` to `VITE_*`), build version, `cn` | `config`, `cn` |
| `db/types.gen.ts` | generated backend types (`npm run types:gen`; `check` fails when stale) | `definitions`, `paths` |
| `db/local/` | `LocalDb` interface over SQLite: exec, query, batch, transactions, migrations; OPFS driver in a worker for the browser, memory driver for Vitest, `native/` driver over the encrypted SQLCipher database of the Android app (`SambandhSqlite` plugin: named parameters rewritten to `?`, scripts split into single statements, blobs base64, SQLite result codes carried back, an unencrypted database refused); `select.ts` picks the driver at startup; shared contract suite run against memory, OPFS and the native adapter (`native/fake.ts`) | `LocalDb`, `LocalDbDriver`, `memoryDriver`, `opfsDriver`, `nativeDriver`, `appLocalDbDriver`, `migrate` |
| `db/schema/` | local schema: one frozen migration per version (`v001`…`v005`), `LOCAL_TABLES` descriptors mirroring server tables column for column, generic upsert/delete statements, FTS5 + trigram search | `migrateLocalSchema`, `LOCAL_TABLES`, `upsertStatement`, `searchContacts` |
| `auth/` | accounts (§1.9, §1.11): one supabase-js client and one local db per account, sign-in flows, sign-out and revocation purge only that account, kv store | `AccountManager`, `SignInFlow`, `INVITE_NOTICE`, `browserKv` |
| `sync/` | protocol parsing, transport, pull engine, outbox and push engine, runner, live sync (realtime, network, polling) | `accountSync`, `PullEngine`, `PushEngine`, `SyncRunner`, `LiveSync`, `enqueue` |
| `mutations/` | typed local-first actions (the 21 `sync_push` types): prechecks, local row effects, outbox entry, in one transaction; `editContact` saves a whole edit form as several queued mutations in one transaction | `createContact`, `editContact`, `addNote`, `createReminder`, …, `MutationError` |
| `matching/` | E.164/email normalisation mirroring the server, direct matches, unified contact view, All-orgs search, match marks (online RPC) | `findMatches`, `unifiedContact`, `searchAllOrgs`, `MatchMarks` |
| `contacts/` | contact list reads (§3.6): `listContacts` (one org, optional pool, FTS search plus level, tag, flag, field group and typed field-value filters, level, first phone and last contacted per row), `loadFilterChoices`, filters to and from URL params, `lastContactedText`, `HAS_VALUE` (what counts as a custom value); detail read (§3.7): `loadContactDetail` (standard fields, non-empty live custom fields with option labels, flags, tags, level, holding pools with this account's role, `canEdit`, last contacted), `initialsOf`, `telHref`, `fieldDateText`; entry form (§4.3): `loadFormSchema` (live fields with options, groups, levels, pools this account creates in), `loadContactDraft`, `visibleFields` (chips union, search over all fields, valued fields always shown), `draftToNewContact`, `draftToEdit` (only what changed); photo storage transport `supabasePhotos` (online, not pushable); timeline (§6.1, §6.2, §6.7): `loadTimeline` (newest first, kind and author filters, authors named from `org_members.email`/`former_members`, own queued entries as "You" with no server time, edit/delete rights as UX only), `describeEvent` (automatic events as text, bulk entries collapsed), `CALL_OUTCOMES`; levels (§6.6): `loadLevelContacts` (org levels in order, active contacts by level then name with move rights and queued marks), `levelColumns` (board columns, "No level" last, counts, per-column limit); archive (§2.6, §3.3): `loadArchive` (archived contacts with restore and owner-purge rights, archived pools with counts), `loadArchivedPool`, `loadArchiveState` (detail actions) | `listContacts`, `loadFilterChoices`, `ContactFilter`, `loadContactDetail`, `loadFormSchema`, `draftToEdit`, `loadTimeline` |
| `reminders/` | reminder reads (§6.5): `loadReminders` (one org, optional pool, mine or everyone's, split into due / overdue / done with counts), `loadContactReminders` (a contact's open and done reminders, `canAdd`, `canShare`), `assigneeChoices` (members of the holding pools known on the device plus org owners and admins), due helpers (`dueText` read in the reminder's own zone, `isOverdue`: timed once passed, whole-day after its day; `dueMs` uses the server's `due_at` once synced). Owner, assignee and completer named like timeline authors (`memberNames` in `contacts/`) | `loadReminders`, `loadContactReminders`, `assigneeChoices`, `dueText` |
| `admin/` | org administration (§1.4, §1.6, §1.7, §1.12, §2.2, §2.4): `AdminApi`/`supabaseAdmin` over the invite, member and pool RPCs (online, not pushable; `create_invites` in batches of 200 with client ids, per-email refusals as results), `AdminError` codes from server messages, `parseEmailList` (pasted lists, "Name <email>"), local reads `loadMembers`, `loadPools`, `loadPoolAdmin`, `loadInviteForm`, `loadOrgProfile` (org name, default country, role) and `countryChoices` (the server's countries by name), UX-only rules `inviteRoles`, `inviteActions`, `canRemoveMember`, `canLeaveOrg` | `supabaseAdmin`, `loadMembers`, `loadPoolAdmin`, `parseEmailList` |
| `platform/` | global admin console (§1.3, §1.10): `PlatformApi`/`supabasePlatform` over `is_global_admin`, `global_admin_orgs`, `create_org`, `invite_org_creator` (then `resend_invite` for the link), `resend_invite`, `revoke_invite`, `promote_to_owner` (online, nothing synced; errors as `AdminError`), `parsePlatformOrgs`, UX-only rules `creatorInviteActions`, `canPromote` | `supabasePlatform`, `PlatformOrg` |
| `version/` | version gate (`check_version` with the versions as arguments and as the `x-client-version` / `x-native-version` headers, forced update persisted per build; `required` names the part, and `native` means a new APK, which no reload delivers), `BuildUpdates`, the one interface for finding and applying a newer build (the service worker in the PWA, `update/` in the app), service-worker updates, foreground watching | `VersionGate`, `watchVersion`, `ServiceWorkerUpdates` |
| `phone/` | phone numbers (SPEC v3 §3.1, §3.8): `phoneParts` mirrors the server's `phone_parts` (calling code and national number from anything typed or pasted), `formatPhone`, the country picker's `readPhoneEntry` and `entryValue`, `telHref`, `whatsappHref`; `matching/normalise.ts` and the mutations use it, and the parity test in `tests/matching.test.ts` holds it to the server |
| `update/` | the Android app's updates (§0.3, §9.1, §9.2): the `SambandhUpdater` plugin contract (`plugin.ts`: download, digest and size checks, unpack and swap bundles, hand an APK to the installer; HTTP is native because GitHub release assets send no CORS headers), `verifyRelease` (`latest.json` parsed with `scripts/release/manifest.ts` and its signature checked with WebCrypto against `VITE_BUNDLE_PUBLIC_KEY`), `planUpdate` (a bundle only when built for this native version, an APK when the native version is newer, never a rolled-back bundle), `BundleUpdates` (check, download, apply, install, `confirm` that ends a bundle's trial), `nativeBuildUpdates` (no updates at all without the key and the manifest address), `fakeUpdater` (the native rules: trial, revert on restart, keep current and previous) | `BundleUpdates`, `verifyRelease`, `planUpdate`, `nativeBuildUpdates`, `fakeUpdater` |
| `device/` | the phone's own address book, Android app only (§5.1, §5.2): the `SambandhContacts` plugin contract (`plugin.ts`, JSON only), `deviceAddressBook` (permission state, the one place `READ_CONTACTS` is asked for, and a tidied read that refuses without it), chooser helpers (`searchDeviceContacts` over name, number digits and email, `deviceContactLine`, `chosenDeviceContacts` into the Contact Picker shape so the native import runs through the same preview and duplicate path as the PWA), `DevicePersonalLayer` (§5.2: names and numbers kept in memory only, never written to the local db, never queued, never uploaded, not part of the unified view; never prompts, so it stays empty until an import has granted the permission), `fakeDeviceContacts` for tests, and `select.ts` picking the source at startup (`phoneImportMode`: native in the app, picker in the PWA, nothing on iPhone and iPad) | `deviceAddressBook`, `DevicePersonalLayer`, `phoneImportMode`, `appPersonalLayer` |
| `pwa/` | installability (§0.2): the web app manifest (used by `vite.config.ts`), platform detection (`isIos`, `isStandalone`), `InstallPrompt` (keeps Chrome's `beforeinstallprompt` for an Install button; states installed, prompt, ios, manual), and the push message contract shown by the service worker (`notificationFor`, `notificationTarget`: app paths only) | `manifest`, `InstallPrompt`, `notificationFor` |
| `push/` | push registration per account (§6.5, §0.2): `PushDevice` (one interface over the browser's Notification permission and service-worker `PushManager`, and over the Android app's FCM plugin; faked in tests), `PushApi`/`supabasePush` over `register_push_subscription` (platform `web` with keys, `fcm` with the token as the endpoint and no keys) and `remove_push_subscription`, `pushSupport` (iPhone and iPad only as the Home Screen app; needs `VITE_VAPID_PUBLIC_KEY`) and `nativePushSupport`, `appPushDevice` picking the two at startup, `DevicePush` (enable, disable, release on sign-out, reconcile with the account list, refresh on start and foreground, which also re-reads the Android permission; one account per device holds the endpoint, kept in kv `sambandh.push`, device id in `sambandh.device`); in the app, the `SambandhFirebase` check runs before FCM's `register()`/`unregister()` (which crash a build without Firebase), and `DevicePush` then reports `local_only`: the button only asks for the notification permission the phone's own alarms use | `DevicePush`, `appPushDevice`, `supabasePush`, `pushSupport` |
| `notify/` | the phone's own reminder alarms, Android app only (§0.2, §6.5): the `LocalNotifications` plugin contract (`plugin.ts`, JSON only, inexact alarms so a background reschedule never opens Android's "Alarms & reminders" screen), `capacitorNotifier` (permission, schedule, cancel, pending, tap), `dueReminderRows` (open reminders on active contacts addressed to this account, across its orgs), `planReminders` (recipient = assignee else owner, only what has not come due, nearest few inside a horizon, a stable 32-bit id per reminder) and `planDiff` (schedule what is new or changed, cancel what is gone, leave the rest), `ReminderNotifications` (reschedules after every sync and local change through `AccountSession`, clears on sign-out and wipe, remembers the plan in kv `sambandh.notify`), `fakeLocalNotify` for tests, `appNotifier` (null in the PWA) | `ReminderNotifications`, `planReminders`, `appNotifier` |
| `lifecycle/` | the foreground signal for this build (§0.2, §6.3, §8.5, §9.1): `AppForeground` merges the page's `visibilitychange` with Capacitor's `appStateChange`, since an Android WebView does not reliably report the activity being paused (the dialer opening over it), and reports only real changes; `fakeAppState` for tests, `appForeground` picking the document alone in the PWA. Everything that waits for a return (sync catch-up, lease check, version check, app-lock relock, the post-call prompt) watches the one target `AppRuntime` was given | `AppForeground`, `appForeground` |
| `links/` | website links the Android app answers (App Links, C4-09): `appLinkPath` keeps only this deployment's `/auth/callback` and `/invite` links (the paths the manifest claims), `IncomingLinks` opens the launch link and each later `appUrlOpen` on its in-app path (once, though Capacitor may deliver the launch link twice), `fakeAppUrls` for tests, `appIncomingLinks` (null in the PWA, which is the website). `runtime/browser.ts` hands the path to the same `openPath` a notification tap uses | `IncomingLinks`, `appLinkPath`, `appIncomingLinks` |
| `back/` | Android's back gesture in the app (C4-10): `BackButton` listens to Capacitor's `backButton` and goes back through the app's history, or moves the app to the background (`minimizeApp`) from the first screen, where Capacitor alone does nothing; `fakeBackButton` for tests; `appBackButton` (null in the PWA, where the browser handles back). Started in `runtime/browser.ts` | `BackButton`, `appBackButton` |
| `sw/` | the service worker (`injectManifest`, own `tsconfig.sw.json` with the WebWorker lib): precaches every build file including the SQLite wasm, serves `index.html` for any navigation offline, waits for "Reload" (`SKIP_WAITING`) before taking over, shows push messages and opens their app path on tap. Not imported by the app | |
| `lease/` | 14-day lease per account (§8.5): lock then wipe an expired account's local db; `leaseWarning` for the last 3 days | `AccountLease`, `LeaseGuard`, `leaseWarning` |
| `applock/` | optional device-wide app lock (§8.5, Appendix B): PIN as salted PBKDF2 in kv `sambandh.applock` (4–8 digits; waits from the 5th wrong PIN, doubling from 30 s; the 10th signs out of every account), relock after a chosen time in the background, and a `DeviceUnlock` as a second way in, picked at startup by `select.ts` (§0.2): `webauthnUnlock` over the browser's platform authenticator (`Authenticator`/`browserAuthenticator`; assertions verified against the stored public key: challenge, origin, rpId hash, UP and UV flags, ES256 or RS256 signature) and `nativeUnlock` over the `SambandhBiometric` plugin in the Android app (`native/`: the keystore signs a fresh 32-byte challenge after BiometricPrompt confirms the user; the ES256 signature is checked here, a key voided by new fingerprints is dropped and the PIN stays the way in; `fakeBiometric` for tests) | `AppLock`, `appDeviceUnlock`, `nativeUnlock`, `verifyAssertion` |
| `runtime/` | app shell state outside React: `AppRuntime` (account list, active `AccountSession`, version gate, SW updates, lease guard, foreground, install prompt, Web Push: released before sign-out, reconciled on every account change, refreshed on start, switch and foreground), `AccountSession` (tab lock, lease check, db, sync, notices from sync events, data-changed `version`, per-account org/pool selection, match marks, photo links and photo saves (`setPhoto` syncs a new contact first) and org admin calls (`adminCall`; `adminChange` waits for the sync that brings the change), console calls (`platformCall`) and `state.globalAdmin` (asked once per session after a sync, remembered per account in kv) through the account's online stack, form group chips per org in kv, the pending call of the post-call prompt in kv (`startCall`, `callReturned`, `endCall`, `state.pendingCall`; §6.3)), `Notices`, `loadOrgs`; `browser.ts` wires the real browser deps | `AppRuntime`, `AccountSession`, `Notices`, `loadOrgs` |
| `shell/` | React shell: `RuntimeProvider` and hooks (`useApp`, `useSession`, `useLocalQuery`, `useScope`), gate screens (update required, locked, other tab, the lease warning banner `LeaseBanner`; signed out redirects to `/signin`), account switcher (switch, add, sign out through `AppRuntime.signOut`), layout with the org and pool switcher (`OrgPoolSwitcher`: one header button, a bottom sheet on phones and a panel under it on wider screens, rendered through a portal so the phone's tab bar cannot cover it; the organisation list only for an account in several, a search box past eight pools), sync indicator, notice region, error boundary; `pageFocus` (Skip to content target; after a route change lost focus goes to the new page's h1 and a live region announces the page; `document.title` from the visible h1) | `AppShell`, `useLocalQuery`, `useScope` |
| `screens/`, `components/`, `App.tsx`, `dev/` | screens (C2 onward; `screens/lock/`: `AppLockGate` around every route in `App.tsx` and the `LockScreen`; `screens/admin/`: `/org` with Members, Invites (form, per-email results with the link to hand over, status list with resend and revoke) and Pools, `/org/pools/:id` settings, archive and pool members; `screens/platform/`: `/platform` global admin console (create org, org list with search, owners and admins with Make owner, creator invites with resend and revoke, creator invite form), linked in the nav only for the global admin; `screens/levels/`: `/levels` board and list views with moves by level choice or drag; `screens/reminders/`: `/reminders` (due, overdue and done views, mine or everyone, view in the address) and the `ContactReminders` section with the add form on the detail screen; `screens/useAction.ts` runs a local-first action and turns a refused precheck into a notice; `screens/contacts/`: list, detail with the unified view, add and edit form at `/contacts/new` and `/contacts/:id/edit`, `Timeline` section on the detail screen, `CallBar` (the outcome bar of a call already logged, SPEC v3 §6.3) and `NamePrompt` rendered over every signed-in screen by `App.tsx`; shared pieces since 0.4.0: `components/Sheet.tsx` (bottom sheet), `Skeleton`, `Avatar`, `DayChips`, `screens/useAction.ts` (success toast, Undo, `useDeferredAction` over `runtime/deferred.ts` for actions that wait out their Undo)), shadcn components and `VirtualList` (window-scrolled, fixed row height, arrow/Home/End keys), routes; `dev/` is the dev-only LocalDb harness, with `syncBench` (a first sync of N contacts through the pull engine into OPFS, pages from memory). `screens/auth/`: `SignInController` (sign-in, sign-up, reset and link state outside React, over `SignInFlow`), `/signin` (also "Add account") and `/auth/callback`. `/contacts/archive` (archived contacts: restore, owner purge; archived pools) and `/contacts/archive/pools/:id`; `ArchiveActions` is shared with the detail screen. `screens/settings/`: `/settings` (from the account menu): account, role and time zone, the org's default country for phone numbers (owners and admins, online), install guidance, notifications for the active account, app lock, data on this device, version and update | |

Screens read through `useLocalQuery(query)` (a stable callback; re-run whenever the session's
`version` bumps: page applied, sync finished, edit queued) and write through the mutation API
with `session.mutationContext()`. The UI layer (C2) only talks to `auth`, `mutations`, `matching`, `db/schema` reads and the state
objects of `sync`, `version` and `lease`. It never calls Supabase for data that is synced.

## Data flow

```
 screen ──read──▶ local db (per account) ◀──apply page──┐
   │                  ▲                                  │
   └─action─▶ mutations ──enqueue (same tx)──▶ outbox    │
                                   │                     │
          LiveSync ── run ──▶ SyncRunner: PushEngine ──▶ sync_push
              ▲                         then PullEngine ◀── sync_pull (per org, paged)
              │                                         ◀── sync_pull_marks (per user)
   realtime pings, edits queued, poll, foreground, network back
```

**Write.** A mutation function reads local state, prechecks (role from `my_pool_roles`, archived
flags, field definitions), then in one transaction writes its row effects to the local tables and
enqueues `{id, type, args, effects, org, contact}` in `outbox`. The first edit of a row stores the
row's server state in `outbox_base`. Columns only the database writes (authors, created and due
times, timeline events) stay NULL until sync delivers them. `onQueued` asks `LiveSync` to sync.

**Push.** `PushEngine` sends per-org ordered prefixes of the outbox (≤100) through `sync_push`.
Applied: the effect is folded into the base. Rejected: the mutation leaves the queue and the row
is re-derived from base + remaining edits (local effect undone, `rejected` event for the notice).
Transport errors back off per org and retry with the same mutation ids (idempotent server side).
Older outbox rows are upgraded by `OUTBOX_UPGRADES` before sending (§9.2).

**Pull.** `PullEngine` refreshes membership (`orgs`, members, `list_pools` into `my_pool_roles`),
then pulls each org from its cursor in pages, applying each page and its cursor in one
transaction. Rows with queued edits are rebased (delivered row becomes the base, edits re-applied).
`access_revoked` purges a contact and its queued edits; an org revoke wipes the org; gaining a
role on a known pool resets that org's cursor to 0. Marks come from their own stream.

**Live.** `LiveSync` runs push-then-pull on pings of the private `org:<id>` / `pool:<id>` topics,
queued edits, channel (re)joins, foreground, network return and a 60 s poll (reminders and
revocations are never broadcast). It stops while the version gate is closed and reports each
completed sync to the lease.

**Per account.** Everything above is created per account (`accountSync(client, db, …)`); local db
names are `acct-<userId>`. Nothing reads across accounts, including matching.

## Adding a synced entity

1. Backend: table, RLS, RPCs, `sync_entity_config` entry and the change-log trigger (new migration
   with tests; see `docs/PROGRESS-BACKEND.md` T18). Pushable actions also go in the `sync_push`
   allowlist.
2. `npm run types:gen`. `LOCAL_TABLES` (`db/schema/entities.ts`) now fails typecheck until the new
   table is mirrored with `mirror(table, source, { key, columns, json?, bool?, omit? })`.
3. New local migration `db/schema/vNNN.ts` (never edit an older one) creating the table with the
   same column names; append it to `LOCAL_MIGRATIONS`. Server-written columns are nullable
   locally. For a contact child: no foreign key (pages may deliver children first), add it to the
   `contacts_cascade_ad` trigger; purge finds it through its `contact_id` column. Add search
   triggers only if it should be searchable. Write an upgrade test from a populated previous
   version.
4. Pull needs nothing more: `applyChanges` upserts and deletes generically by descriptor. Read-only
   tables refreshed outside the stream (`source: 'read'`) are loaded in `sync/transport.ts`.
5. Actions: add the RPC name to `PushType` (`mutations/define.ts`), write the function in the
   matching `mutations/*.ts` with prechecks and `put`/`patch`/`remove` effects mirroring what the
   server will store, and always fill `contact` for contact-scoped mutations.
6. Tests: unit test for local effect, payload and prechecks (`web/tests/mutations-unit.test.ts`),
   a round trip against the backend (`mutations.test.ts`), and extend the two-device scenarios
   (`two-device.test.ts`) if it changes convergence.

## Tests and budgets

- Unit tests use fakes (transport, realtime, network, clock); integration tests use the real local
  backend with anon-key fixture users (`tests/helpers`), never the service role for assertions.
- `two-device.test.ts`: scripted multi-device scenarios on the full stack; each ends with devices
  identical to each other and to a fresh initial sync.
- Pull pages are committed together up to `APPLY_CHANGES` (2,000) changes per transaction, the
  next page fetched while a batch applies; a batch that fails is retried page by page. OPFS pays
  per database page a transaction touches: a 10,000-contact first sync applied in ~60 s with one
  transaction per 500-change page, ~21 s batched (`e2e/opfs-bench.spec.ts`, budget 40 s).
- `e2e/perf.spec.ts` (project `perf`, production build, phone viewport, real backend, OPFS):
  10,000 contacts: first sync under 120 s (measured ~44 s), cold start to the full list under
  3 s (~0.9 s), search under 1 s (~40 ms), tag filter under 1.5 s (~0.5 s), End to the last row
  under 1 s, open a contact under 1.5 s (~0.1 s), local edit shown under 1.5 s (~0.1 s), level
  board under 2.5 s (~0.4 s); fewer than 60 list rows in the page.
- `e2e/a11y.spec.ts`: axe (WCAG 2.2 A/AA and best practices) on every screen at phone and desktop
  width, the lock and sign-in screens; colours are pinned to sRGB first because axe cannot parse
  Tailwind's `oklch()` and would skip contrast. Keyboard: skip link, focus, announcement and title after a route change.
- `e2e/pwa-audit.spec.ts` (project `pwa`): the PWA audits Lighthouse ran up to v11 (v12 dropped
  the category): Chrome's installability check over CDP in a non-incognito profile, service worker
  scope, start URL 200 offline, splash and maskable icons, theme colour, Apple touch icon, viewport,
  content width at 320 px, title, lang, description, no console errors.
- `sync-perf.test.ts`: 10,000 imported contacts (~55,000 changes) initial sync under 90 s with the
  production page size (measured ~31 s), searches under 50 ms, matches of 100 contacts under 200 ms.
- `local-search-bench.test.ts`: local load and search budget without the network.
- `contact-list-bench.test.ts`: the whole contact list of a 10,000-contact org under 400 ms per
  filter (measured ~135 ms unfiltered, under 60 ms filtered); the screen renders only visible rows.
- `live.test.ts`: a change on one device appears on another within 3 s.
- Playwright project `pwa` runs `e2e/pwa.spec.ts` against a production build served by
  `vite preview` on port 4173 (`dist-e2e/`, built by the web server command) in Chromium's full
  headless mode (the headless shell cannot show notifications): manifest and icons, offline shell
  with local data, the update prompt (the test edits the built `sw.js` and restores it), and a push
  message delivered through CDP. Everything else runs in project `app` on the dev server, where
  push is stubbed (`e2e/pushStub.ts`) with the test key `E2E_PUSH_KEY`.
- Playwright (`web/e2e`, part of `npm run check` since C2-01) covers the browser OPFS driver and
  the screens against the real backend. `e2e/world.ts` seeds users with the service role and puts a
  signed-in account on the device through localStorage before load.
- `e2e/applock.spec.ts` uses Chromium's CDP virtual authenticator (`WebAuthn.addVirtualAuthenticator`,
  internal transport with user verification) for the fingerprint, face or screen lock path.

## Push message contract

The server-side sender (`supabase/functions/send-reminder-push`, docs/PUSH.md) holds the VAPID private
key; the client build gets the public key as `VITE_VAPID_PUBLIC_KEY` (mapped from
`VAPID_PUBLIC_KEY`). Without it the Settings screen says notifications are not set up. A message
body is JSON `{ "title": string, "body"?: string, "url"?: string, "tag"?: string }`; `url` must be
an app path (`/contacts/<id>`, `/reminders`), anything else opens `/reminders`; a non-JSON body is
shown as plain text under the title "Sambandh". Use `tag` = reminder id so a repeat replaces the
earlier notification. The scheduler gets endpoints and keys from
`select_due_reminder_notifications`; an endpoint that answers 404/410 is gone (the app drops its
browser subscription on sign-out and when an account leaves the device) and should be removed.

The Android app receives the same message over FCM (`fcm.ts`): `title` and `body` as the
notification Android shows, `url` and `tag` in the data block, and the tag again as
`android.notification.tag` so a repeat replaces the earlier one. A token FCM reports as
unregistered is removed like a gone Web Push endpoint. The app also schedules its own alarms for
the reminders it holds (`notify/`), so a reminder fires without a connection; the two can both
show for the same reminder when the phone is online (§0.2 "local scheduling in addition to push").

# PWA storage limits (§8.5, §0.2)

The Android app (phase C4) keeps its data in encrypted SQLite. The PWA cannot: it relies on the
browser's storage. This page states what that means. The Settings screen ("Data on this device")
says the same in short and shows the browser's answer for this device.

## Where the data is

| What | Where | Removed by |
| --- | --- | --- |
| Contacts, timeline, reminders, fields, queued edits (outbox), sync cursors, match marks | SQLite database per account in the origin private file system (OPFS, `opfs-sahpool`, directory `.sambandh-<account>`) | sign-out, revocation, 14-day lease expiry (that account only, §1.9) |
| Auth session per account | `localStorage` `sambandh.session.<id>.*` | sign-out, revocation |
| Per-account app state: lease, org and pool choice, form chips, pending post-call prompt, global admin flag | `localStorage` `sambandh.account.<id>.*` | sign-out, revocation |
| Account list, version block, push holder and device id, app lock | `localStorage` `sambandh.accounts`, `sambandh.version.*`, `sambandh.push`, `sambandh.device`, `sambandh.applock` | app lock: turned off, Forgot PIN, or the last account leaving the device |
| App files (HTML, JS, CSS, SQLite wasm, icons) | service worker cache | a new build replacing them |

## Limits

1. **Not encrypted by the app.** The browser may encrypt its profile on disk (as the operating
   system does with full-disk encryption), but Sambandh adds nothing. Anyone who can use the
   browser profile, the browser's developer tools, an extension with access to the site, or a copy
   of the profile folder can read the data and the auth sessions.
2. **The app lock only closes the screens.** The PIN (stored as a salted PBKDF2 hash) and the
   WebAuthn key stop someone from opening Sambandh in this browser; they do not encrypt anything,
   and someone with the developer tools can remove them. Wrong PINs wait from the fifth try and
   the tenth signs out of every account on the device, which removes their data.
3. **The browser may clear the data.** Storage is "best effort" unless the browser grants
   persistence (`navigator.storage.persist()`, offered in Settings). Under storage pressure the
   browser may clear the whole site, including unsent changes. Safari on iPhone and iPad also
   clears script-written storage of a site not used for 7 days of browser use, unless it runs as
   the Home Screen app; installing is recommended (§0.2) and shown in Settings.
4. **Clearing site data signs out.** The user's own "clear browsing data" removes every account
   on the device and its unsent changes; the server copy is untouched.
5. **The lease uses the device clock.** An account not synced for 14 days is locked and its local
   data wiped until it syncs again (`PROGRESS.md`, C1-10). Moving the clock back extends it; the
   server cannot see the local copy.
6. **Quota.** Browsers give a site a share of the disk (Chrome up to 60 %; Safari's share varies
   by version and is larger for the Home Screen app). 10,000 contacts take tens of megabytes,
   well within that; Settings shows the current use.
7. **One tab per account.** OPFS access handles are exclusive, so one account opens in one tab at
   a time (C2-01).

## Advice given to users

Use a device and browser profile that only you use, install the app, turn on the app lock, and
sign out on shared or borrowed devices.

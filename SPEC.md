# Sambandh: product spec (v3)

**Platforms:** PWA (web; installable on Android and iOS) + Capacitor Android app (sideloaded APK, not on the Play Store).
One web codebase serves both. The Capacitor app adds native plugins and over-the-air web updates.
iOS is supported through the installed PWA only.

---

## 0. Platforms and capabilities

0.1 One web codebase (offline-first, SQLite-WASM or equivalent local DB in the PWA; encrypted SQLite in the Android app). The global admin console and org admin screens are part of the same app.

0.2 Capability by platform:

| Capability | PWA on Android | PWA on iOS | Capacitor Android |
|---|---|---|---|
| Offline use, local search, sync | Yes | Yes (installed to Home Screen recommended; browser storage may be evicted otherwise) | Yes |
| Add from phone (5.1) | Contact Picker (per use) | Not available (use CSV) | Native contact access |
| Device contacts personal layer (5.2) | No | No | Yes |
| CSV import (5.3) | Yes | Yes | Yes |
| Push notifications (6.5) | Web Push | Web Push, only when installed to Home Screen | FCM |
| Reminders firing while offline | No (late until sync) | No | Yes (local scheduling in addition to push) |
| Post-call prompt (6.3) | Yes (app regains focus) | Best-effort | Yes (app resume) |
| Quick capture from the home screen (4.5) | No | No | Yes (home screen widget) |
| Local data encryption at rest | Browser storage, not app-encrypted | Same | Encrypted SQLite |
| App lock (8.5) | PIN, WebAuthn where supported | PIN, WebAuthn where supported | PIN and biometric |

0.3 Distribution and updates:
* PWA: updates when deployed. The service worker checks on every foreground and shows an "Update available, reload" prompt.
* Android app: APK downloaded directly from the project's site (no Play Store). Web bundle updates are delivered over the air from the project's own server. A new APK is needed only for native changes, and the app offers an in-app "download and install update" flow.
* Sideloading friction and Google's developer-verification requirements for sideloaded apps are accepted risks. Re-check their status before launch.

---

## 1. Accounts, access, invites

* 1.1 Auth is an emailed 6-digit code (with a magic link in the same mail) by default; a password is optional and set from the profile once signed in. There is no password signup and no separate reset flow: a forgotten password is replaced after signing in with a code. Signup is closed: a link or code is never sent to, and no user is created for, an email without a pending invite or global-admin entry. Enforced server-side. Responses are identical for invited and non-invited emails.
* 1.2 A fresh user arrives only via (a) invite to join an org, or (b) invite to create an org. The org creator becomes the org's first owner.
* 1.3 Global admin (platform level): creates orgs, invites org creators, promotes org admins to org owners. Seed `sadhakashq@gmail.com` as the single global admin, keyed by email and linked to the user on first verified sign-in. The global admin has no implicit access to org data.
* 1.4 Org roles: owner, admin, member.
  * Invite role must be at most the inviter's role, and the owner role can be granted only by the global admin (1.3). Owners and admins can therefore invite members and admins.
  * The last owner of an org cannot be removed or demoted.
  * Pool admins add existing org members to pools. Org owners and admins are implicit pool admins on every pool (2.5).
* 1.5 One email can belong to several orgs.
* 1.6 Invites are email-bound (lowercased), single-use, expiring, revocable, resendable. Statuses: pending / accepted / declined / expired / revoked. Resending invalidates the previous link. Creating or resending an invite emails the link to the invitee from the server; the admin can also copy the link as a fallback. An invite to an email that is already a member, or a second pending invite for the same org and email, is rejected.
* 1.7 Admin invite UI: invite by email with role picker; paste multiple emails; invite list with status, resend, revoke. An invite can optionally pre-assign pool memberships and roles.
* 1.8 The invite link opens a page that shows inviter and org even when signed out (looked up by the secret token). A signed-out invitee enters their full name and taps Join, which is the explicit accept: a code is sent to the invited email, and entering it signs them in, saves the name and accepts. A signed-in user sees inviter, org, role; Accept / Decline. Handles expired, used, declined, and wrong-email links. If the link's email differs from the active account, offer to switch to or add the matching account; never accept silently on the wrong account. Accepting requires a session whose verified email matches the invite, checked in the accept function on the server, not only in the UI. The link token is consumed only on explicit Accept, not on page load.
* 1.9 Multiple signed-in accounts (different emails) with an account switcher and "add account". Each account has its own local database; sign-out or revocation purges only that account. Org switching is separate from account switching. Cross-org matching (3.8) happens only among orgs of the same account, never across accounts.
* 1.10 Global admin console: create org, invite org creator, promote owner.
* 1.11 Email verification and sign-in:
  * A verified email is required before an invite can be accepted (password accounts included).
  * Sign-in emails contain both a magic link and a 6-digit code, so mail scanners cannot burn the link and the Android app does not depend on deep links.
  * Rate limits per email and per IP on sign-in, code entry, invite and reset emails.
* 1.13 Profile: every user has a full name, asked at first sign-up and editable by the user in Settings. Notes, calls, reminders, assignees and member lists show the full name, falling back to the email when none is set.
* 1.12 Member removal and leaving: the person's authored notes and calls stay and show their name (labelled "former member"). Their pool memberships are removed and local data purged (8.4). Reminders they own are reassigned to an org admin. Reminders assigned to them return to the creator. Contacts assigned to them become unassigned.

## 2. Orgs and pools

* 2.1 An org has multiple pools (name, description, color).
* 2.2 Pool roles:
  * **viewer:** read everything in the pool, add notes, log calls, create private reminders for themselves. Cannot edit the contact itself (standard fields, custom field values, tags, level, pool membership, archive).
  * **editor:** viewer + create contacts, edit contacts and field values, tags, level, add or remove pool membership (in pools they edit), archive and restore, import, bulk actions, assign reminders to members.
  * **admin:** editor + manage pool membership, roles and settings.
* 2.3 Pool list shows the user's role per pool (an implicit role shows as "admin (org)"); user can switch pools.
* 2.4 Org admins/owners manage field definitions, field groups, levels and pools; other members read them.
* 2.5 Org owners and admins hold an implicit pool admin role on every pool in the org.
* 2.6 Pool deletion is not supported in v1; pools can be archived by an org admin (their contacts stay in other pools or are only reachable via archive).

## 3. Contacts

* 3.1 Standard fields: full name, about (a short free-text line shown directly under the name), phones (multiple), emails (multiple), photo, address, assignee.
  * Assignee: one member per contact, by default the person who created it. It must be someone who can read the contact (a role in one of its pools, or org owner/admin), checked by the database. Editors and admins can change it; the change is a timeline event. If the assignee loses access to every pool holding the contact, the contact becomes unassigned.
  * Phones are stored as typed plus a country calling code and national number derived by the database (3.8). Input accepts numbers with or without spaces, punctuation, country code, `+`, `00` or a leading trunk `0`.
  * The same number cannot be saved twice on one contact. A number already held by another contact in the org cannot be added to a second contact: the app opens the existing contact instead, and the database rejects the write. Existing contacts are never merged automatically.
* 3.2 Contacts are org-scoped. A contact can belong to multiple pools of its org. Read access = any pool the user is in (or implicit org admin/owner). Edit access = editor or admin in any pool holding the contact; the edit is stored on the contact and visible in every pool that holds it. A contact must belong to at least one pool; it cannot be removed from its last pool (archive it instead).
* 3.3 Add, edit, archive (soft delete). Archive is global to the contact and needs editor in any pool holding it; restore likewise. An **org owner** can permanently purge an archived contact (erasure request). A purge removes the contact's notes, timeline and reminders, and leaves only a minimal audit entry with no personal data.
* 3.4 Rapid save: write locally first, sync in the background; UI never waits on the network. Contacts and rows get client-generated ids so offline creates are retry-safe.
* 3.5 Source (manual / imported) and optional source reference.
* 3.6 Contact list: search (name, about, phones, emails, address, tags); quick call and WhatsApp actions per row; a "Mine" filter (assigned to me); filters by pool, field value, tag/flag, level, and field group ("has a value in any field of group X"). Defaults to the current org.
* 3.7 Detail screen: standard fields, all non-empty custom fields, tags/flags, level, timeline (§6), reminders, call, WhatsApp message, WhatsApp call and edit actions, and an org/pool-context indicator showing which org and pools hold the contact.
* 3.8 Unified view: contacts matched across pools and across the user's orgs by phone or email are shown as one entry on the detail screen, and in an optional "All orgs" search. The contact list itself stays within the current org.
  * Matching is client-side only, over data the user can already read. The server never offers a lookup of contacts outside the user's access.
  * Phones are normalised to E.164 using a default country set per org, and the calling code and national number are stored separately; emails are lowercased.
  * Values from the pool the user opened it from come first; differing values from other pools are listed underneath, labelled with pool and org. Nothing is overwritten automatically. Writes go to a specific org.
  * Any user who can see both entries can mark them "not the same person", and mark a shared number or inbox as "ignore for matching". These marks are stored per user account.

## 4. Custom fields and field groups

* 4.1 Admins define custom fields: text, number, date, select, multi-select, boolean, phone, email, url. Values are stored one row per contact per field. Select options have stable ids, so renaming an option does not break stored values. Fields can be archived (hidden, values kept) rather than deleted.
* 4.2 Admins define field groups (e.g. Student, Vendor). A group is a named set of fields; a field can be in several groups. Groups are not stored on contacts, so changing a group's membership re-classifies all contacts.
* 4.3 Entry form: group chips toggle which groups' fields show (union, no duplicates). Standard fields always show. A search box covers all custom fields. Chips remember the last selection (per user, per device); a Reset button clears them.
* 4.4 Booleans are toggles/flags; multi-selects are tags.
* 4.5 Detail view shows every non-empty field regardless of chips.
* 4.5 Quick capture (Android app): a home screen widget that takes a name, a phone number and an about line without opening the app. A capture is kept on the phone, encrypted, for the account that was active, and becomes a contact the next time the app is opened: in the pool the app shows, with the same rules as the entry form (a number another contact has is not added; the entry form is offered instead).

## 5. Import

* 5.1 "Add from phone": multi-select device contacts into a chosen pool (editor or admin). Always explicit; no auto-sync. Android app: native contact access, with the permission requested only at import. Android PWA: Contact Picker. iOS PWA: not available (use CSV). A notice says that importing uploads other people's details to the org.
* 5.2 Android app only: device contacts can be shown as a read-only personal layer, kept local, never uploaded unless the user imports them. Not part of the unified-view matching by default; may be used for name or number hints in the UI.
* 5.3 CSV import with column-to-field mapping into a chosen pool (web and Android via file picker). Shows a preview and row-level validation errors before committing.
* 5.4 Bulk select + bulk assign tags/fields/levels (editor or admin, applied only to contacts the user may edit). Shows a count and asks for confirmation before overwriting existing values.
* 5.5 Duplicates on import (5.1 and 5.3): a row that matches an existing contact in the org by normalised phone or email is skipped and reported in the summary, with the option to add those existing contacts to the chosen pool. Existing values are never overwritten. Imports are idempotent: client-generated ids and a batch id mean a retried upload creates no duplicates.

## 6. CRM: timeline, reminders, levels

* 6.1 Timeline per contact, newest first, visible to everyone who can see the contact (across all its pools). Contains:
  * manual notes (body; author; occurred-at defaulting to now, editable only via a secondary "change time" action). The user never picks a note type: one "Add note" action, one text box. Any pool role (viewer and above) can add notes.
  * call entries, created by the app the moment the user taps a call action (6.3), so their kind is set by the app, not chosen by the user. A call entry records the channel (phone or WhatsApp); outcome and note are optional,
  * automatic events: level change, assignee change, field edits (field, old → new, who), added to/removed from a pool, archived/restored, and reminder created/assigned/completed **for shared reminders only**. Private reminders produce no timeline events.
  * A bulk action (CSV import, bulk tag/level change) produces one collapsed entry per contact (e.g. "imported via CSV", "bulk level change"), not one per field, and carries a bulk-operation id.
  * Automatic events and authors are written by the database, not trusted from the client. Each entry has an immutable created time, separate from the editable occurred-at, and a changed occurred-at is shown as such.
  * Rapid edits within one editing session are coalesced into one field-edit event.
* 6.2 Timeline filters by entry kind (notes / calls / automatic events) and author. List shows "last contacted" = the time of the latest call or note (automatic events do not count); "never" if none.
* 6.3 Tapping Call or WhatsApp call logs the attempt on the timeline at once, with no prompt. On return the app shows a dismissible bar offering an outcome (reached / no answer / call back) and a note with an optional follow-up date; ignoring it leaves the bare attempt. No call-log permission. Every pool role (including viewers) can call. WhatsApp message opens the chat and logs nothing. WhatsApp offers no link that starts a call, so WhatsApp call opens the chat, where the user starts the call.
* 6.4 A log entry can create a follow-up reminder in one step.
* 6.5 Reminders: title, due date (and optional time), done state, owner, optional assignee, visibility (private / shared).
  * **Private:** visible only to owner and assignee; no timeline events. It ceases to be visible if the owner loses access to the contact.
  * **Shared:** visible to everyone who can see the contact.
  * Viewers can create only private reminders for themselves. Editors and admins can assign to any member of a pool the contact is in.
  * Delivery: a server-side scheduler sends push notifications (Web Push for the PWA, FCM for the Android app) at the due time to the assignee (or owner if none). The owner is notified by push when the assignee marks it done. When a reminder is assigned to someone else, the assignee is notified at once: by push when they have a registered device, otherwise (or when every push fails) by email. The Android app additionally schedules local notifications so reminders fire while offline.
  * Views: due and overdue.
* 6.6 Levels: one org-wide, org-editable ordered list of levels (managed by org admins/owners); one level per contact (nullable); board view grouped by level plus list view. Deleting a level that contacts use requires moving them to another level or clearing it. No deals.
* 6.7 Note editing: authors can edit their own notes and call entries (edits are marked "edited"; the original time is kept). The author, or a pool admin of a pool holding the contact, can delete an entry. Deletion is a soft delete (hidden, retained).

## 7. Access control

* 7.1 All permissions enforced in the database (including file storage, realtime channels and server functions), not only the UI. See the permission matrix in Appendix A.
* 7.2 Notes, timeline events and reminders inherit access from the contact's pools. Private reminders are further restricted to owner and assignee (6.5).
* 7.3 Tests use real users with the anon key (never the service role, which is used only to seed fixtures), asserting both allow and deny for every role in Appendix A. The fixture set has at least: global admin, org owner, org admin, org member with no pool role, pool viewer, pool editor, pool admin, a user in a different org, an invited-but-unaccepted user, a removed member, and an unauthenticated caller. Each fixture is tested for every table, function, storage bucket and realtime channel.
* 7.4 Org owners and admins reading pools they are not explicitly in is implicit (2.5). No other path grants access without a pool or org role.

## 8. Sync and offline

* 8.1 Fully usable offline. Target scale: up to about 10,000 contacts per org. Each device syncs everything the user can see, with paged initial sync and progress, and local full-text search.
* 8.2 Near-real-time updates from other members while open.
* 8.3 Offline edits reconcile on reconnect. The server assigns the order; the later-accepted write wins per field. Phones, emails and tags are stored as individual rows, so offline additions by different people all survive; only a removal can conflict. Archive wins over a concurrent edit. Notes and timeline entries are append-only and do not conflict.
* 8.4 When a user loses access to a pool/org, the data they can no longer see is purged from their device, evaluated per contact (a contact still reachable through another pool is kept). Membership changes are delivered as explicit sync events (not inferred from deleted rows). Unsynced local edits to data the user lost access to are discarded and the user is told.
* 8.5 Local data protection:
  * If a device has not synced for 14 days, the app locks and wipes that account's local data until it reconnects.
  * Optional app lock with PIN on both platforms, and biometric on the Android app.
  * Android app uses encrypted SQLite. The PWA relies on browser storage; this limitation is documented.

## 9. App maintenance

* 9.1 Minimum-supported-version check forces an update when below it. Applies to the PWA (reload to the new build) and the Android app (new web bundle over the air, or a new APK when the native version is below the minimum).
* 9.2 The check is also enforced by the server (old clients are rejected for incompatible sync protocol versions). Queued offline edits are kept and migrated after the update, never discarded.
* 9.3 Local database migrations are versioned; the sync protocol is versioned.

---

## Appendix A: permission matrix (draft, for the test plan)

"Org O/A" = org owner or org admin (implicit pool admin everywhere). "Member" = org member with no pool role.

| Action | Global admin | Org O/A | Member | Pool viewer | Pool editor | Pool admin |
|---|---|---|---|---|---|---|
| Create org, invite org creator, promote to owner | Yes | No | No | No | No | No |
| Invite to org (role at most own role, never owner) | No | Yes | No | No | No | No |
| Manage pools, fields, groups, levels | No | Yes | No | No | No | No |
| Read pools, fields, groups, levels list | No | Yes | Yes | Yes | Yes | Yes |
| Add/remove pool members and set pool roles | No | Yes | No | No | No | Yes |
| Read contacts, timeline, shared reminders | No | Yes (all pools) | No | Yes | Yes | Yes |
| Create contact in a pool | No | Yes | No | No | Yes | Yes |
| Edit standard fields, field values, tags, level | No | Yes | No | No | Yes | Yes |
| Add to pool / remove from pool (not the last) | No | Yes | No | No | Yes (pools they edit) | Yes |
| Move contacts from one pool to another (single or bulk) | No | Yes | No | No | No | No |
| Change a contact's assignee | No | Yes | No | No | Yes | Yes |
| Archive / restore | No | Yes | No | No | Yes | Yes |
| Purge archived contact | No | Owner only | No | No | No | No |
| Add notes, log calls | No | Yes | No | Yes | Yes | Yes |
| Edit own note/call | No | Own | No | Own | Own | Own |
| Delete any note/call | No | Yes | No | No | No | Yes |
| Create private reminder (self) | No | Yes | No | Yes | Yes | Yes |
| Create shared reminder / assign to others | No | Yes | No | No | Yes | Yes |
| Mark reminder done | No | Owner or assignee | No | Owner or assignee | Owner or assignee | Owner or assignee |
| Import, bulk actions | No | Yes | No | No | Yes | Yes |

## Appendix B: defaults I chose that were not discussed (confirm or change)

* Invite expiry: 7 days. Resending invalidates the earlier link.
* "Not the same person" marks (3.8) are stored per user account, to avoid linking data across orgs.
* Pool deletion is out of scope; pools are archived only (2.6).
* Reminder "visible to pool" was renamed "shared": visible to everyone who can see the contact, since a contact can be in several pools.
* App lock and the 14-day lease apply to every account on a device.
* The single global admin and the absence of MFA or an audit log for global-admin actions is an accepted risk, as decided.
* Identical responses (1.1) are met at the app level: the client always shows the same generic notice. The auth service's own responses may differ between invited and non-invited emails; accepted, limited by rate limits (1.11).
* Reminder times carry an IANA time zone set at creation (6.5). Org removal sends one org-level wipe event to the member's devices, not one per contact (8.4).

## Appendix D: changes in v3 (0.4.0)

* About line and assignee on every contact (3.1); search covers about (3.6).
* Country code stored separately, tolerant phone input, numbers unique within a contact and across an org's contacts (3.1, 3.8).
* Calls logged instantly, outcome optional, WhatsApp actions (6.1, 6.3).
* Invite emails sent by the server; join page with full name (1.6, 1.8); code-first sign-in with optional password (1.1); profile name (1.13).
* Assigned-reminder notice with email fallback (6.5).
* Org owners and admins can move contacts between pools (Appendix A).
* Confirmations are kept only for actions that cannot be undone; reversible actions offer Undo instead.

## Appendix C: changes from the previous draft

* Added platforms header and capability table (0), distribution and update model.
* Viewers can add notes and call logs but cannot edit contacts (2.2); org owners and admins are implicit pool admins (2.5).
* Private reminders produce no timeline events (6.1, 6.5); push delivery added (6.5).
* Contacts are org-scoped; unification is client-side with a per-user override (3.2, 3.8).
* Archive is global; a contact must keep at least one pool; org owner can purge (3.2, 3.3).
* Invite role rules, last-owner protection, declined status, verified email and OTP (1.4, 1.6, 1.11).
* Import dedupe and idempotency (5.5); server-assigned LWW with set-valued merges (8.3).
* Timeline integrity, note edit/delete, "last contacted" definition (6.1, 6.2, 6.7).
* Access-loss purge per contact, 14-day lease, app lock, encrypted storage on Android (8.4, 8.5).
* Version gate also enforced by the server; DB migrations versioned (9.2, 9.3).
* Permission matrix and test fixtures (7.3, Appendix A).

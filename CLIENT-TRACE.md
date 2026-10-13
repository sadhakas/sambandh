# Traceability: SPEC requirement to client-side tests

Server-side traceability is `TRACE.md`.

Format: `| id | test file | test or describe titles (substrings, separated by `;`) |`.
A row with `-` as file is not covered by a client-side test; the third column says why.
`web/tests/client-trace.test.ts` checks that every spec id has a row, that each file exists, and that each title appears in its file.

Vitest unit and integration tests live under `web/tests/`; Playwright flow tests under `web/e2e/`.

## Requirements

| id | file | titles |
|---|---|---|
| 0.1 | web/tests/local-db.test.ts | LocalDb contract (in-memory) |
| 0.1 | web/e2e/local-db.spec.ts | LocalDb contract suite passes in the browser against OPFS; OPFS data survives a reload and destroy removes the account directory |
| 0.1 | web/tests/local-schema.test.ts | migrates a fresh db to the latest version and is idempotent; creates exactly the declared tables; local search |
| 0.1 | web/e2e/admin.spec.ts | the owner removes a member, invites a pasted list with a role and pool, resends and revokes, and the link joins |
| 0.2 | web/tests/phone-unit.test.ts | is available where the browser has the Contact Picker; is not offered on iPhone or iPad, even with the picker switched on, nor without the picker |
| 0.2 | web/tests/device-unit.test.ts | is the Contact Picker in the PWA and unchanged on iPhone; is the phone’s own address book inside the Android app, whatever the web engine offers |
| 0.2 | web/tests/pwa-unit.test.ts | tells iPhone and iPad (also as a Mac with touch) apart from the rest; knows when it runs as the installed app; the Contact Picker rule still hides it on iPhone and iPad |
| 0.2 | web/tests/push-device-unit.test.ts | is available on Android and desktop browsers with push and a server key; needs the Home Screen app on iPhone and iPad; uses FCM in the app and Web Push in the browser |
| 0.2 | web/tests/notify-unit.test.ts | schedules on the phone only in the app; the PWA has none (§0.2); schedules the plan on the phone and keeps it in step with later changes. Firing while offline needs a phone (docs/ANDROID-DEVICE-CHECKS.md, C4-04). |
| 0.2 | web/tests/applock-unit.test.ts | is off until a PIN is set; then the app opens locked and the PIN opens it; registers a platform key and unlocks with a signature checked against it |
| 0.3 | web/tests/version-unit.test.ts | reports a waiting build and applies it with a reload; asks the registration for a new build on check and ignores failures; checks the version and the service worker at start and on every foreground |
| 0.3 | web/e2e/pwa.spec.ts | a new build shows "Update available"; Reload switches to it and keeps the data |
| 0.3 | web/e2e/pwa-audit.spec.ts | installable: Chrome reports no installability errors and the manifest parses cleanly; a service worker controls the start URL and its scope, and the start URL answers 200 offline |
| 1.1 | web/tests/accounts.test.ts | requests always answer with the generic invite notice; rejects bad codes, passwords and links with generic errors |
| 1.1 | web/tests/auth-ui-unit.test.ts | asks for a code by email, always shows the invite notice, then signs in with the code; shows the same notice whatever the server answered, even when the request failed; a wrong code keeps the code step with a generic error; signs in with a password and reports a wrong one without saying whether the email exists; maps flow errors to generic texts |
| 1.1 | web/e2e/auth.spec.ts | signs in with the emailed code; any email gets the same notice |
| 1.2 | web/e2e/invite.spec.ts | a signed-out invitee signs in from the link, sees inviter, org and role, and joins only on Accept |
| 1.2 | web/tests/invite-unit.test.ts | accepts only on explicit Accept, with the account that read it, then opens the joined org |
| 1.3 | web/tests/platform-unit.test.ts | offers promotion to org admins only; sends each call with its arguments; reads anything but true as not the global admin, and refuses a blank org name before calling |
| 1.3 | web/tests/platform.test.ts | knows who the global admin is; everyone else is refused the console; creates an org, invites its creator who becomes owner, then promotes an org admin to owner |
| 1.3 | web/e2e/platform.spec.ts | the global admin creates an org, invites its creator, resends and revokes, and makes an org admin owner |
| 1.4 | web/tests/admin-unit.test.ts | offers owners and admins the member and admin roles only; owners remove anyone else, admins only plain members, nobody themselves; the last owner cannot leave; anyone else can |
| 1.4 | web/tests/admin.test.ts | the database refuses invites and removals beyond the caller role |
| 1.4 | web/e2e/admin.spec.ts | a pool admin manages only their pool members; an org admin removes plain members only; a member only reads |
| 1.5 | web/tests/accounts.test.ts | two accounts hold separate sessions, databases and storage; signing in again to the same account replaces its session, not a second entry |
| 1.5 | web/e2e/invite.spec.ts | a signed-out invitee signs in from the link, sees inviter, org and role, and joins only on Accept |
| 1.6 | web/tests/admin-unit.test.ts | parses list_invites rows and rejects malformed ones; offers resend for pending and expired, revoke for pending, never on an org-creator invite |
| 1.6 | web/tests/admin.test.ts | invites a pasted list with a role and pre-assigned pool, reporting each refused email, then lists, resends and revokes |
| 1.6 | web/e2e/invite.spec.ts | expired, used, revoked, resent and broken links each say why and offer no Accept; Decline asks first, closes the invite, and the link then shows it was declined |
| 1.7 | web/tests/admin-unit.test.ts | splits pasted text on commas, semicolons, spaces and lines, lowercases and drops repeats; reads "Name <email>" entries as copied from a mail program and reports what is not an email; sends invites in batches of at most 200 with client ids and keeps per-email results in order; loads the pools an invite can pre-assign and names the inviters |
| 1.7 | web/e2e/admin.spec.ts | the owner removes a member, invites a pasted list with a role and pool, resends and revokes, and the link joins |
| 1.8 | web/tests/invite-unit.test.ts | shows inviter, org and role; reading the invite never accepts it; declines; a revoked, superseded or unknown token and a link without one read as not found; sends a signed-out device to sign in and reads the invite once an account is added; wrong email with the matching account on this device: offers to switch, then answers as that account; wrong email without the matching account: offers to add it, and reads again once added; offline: reading fails with a retry; Accept keeps the invite open with an error |
| 1.8 | web/e2e/invite.spec.ts | wrong email: never accepts on the active account; adds the invited account, or switches to it |
| 1.9 | web/tests/accounts-unit.test.ts | derives a valid, distinct local db name per account; gives every account its own auth storage key, so auth events never cross accounts; clears only its own prefix |
| 1.9 | web/tests/accounts.test.ts | two accounts hold separate sessions, databases and storage; sign-out purges only that account and only this device; a revoked session purges only that account; a deleted user purges that account |
| 1.9 | web/tests/matching.test.ts | keeps two accounts on one device apart |
| 1.9 | web/tests/matching-unit.test.ts | never matches or finds contacts held by another account on the same device |
| 1.9 | web/e2e/auth.spec.ts | password sign-in, add account, switch accounts and sign out one account at a time |
| 1.10 | web/tests/platform-unit.test.ts | reads orgs with owners and admins and creator invites, dropping what it does not know; resends pending and expired creator invites and revokes only pending ones; needs a link token back from an invite |
| 1.10 | web/tests/platform.test.ts | resends a creator invite with a new link, refuses a second pending one, and revokes |
| 1.10 | web/e2e/platform.spec.ts | the global admin creates an org, invites its creator, resends and revokes, and makes an org admin owner |
| 1.11 | web/tests/accounts.test.ts | signs in with the emailed 6-digit code; signs in with the emailed magic link; resets the password with the emailed link; resets the password with a reset code; completes a token_hash link |
| 1.11 | web/tests/auth-ui-unit.test.ts | creates a password account: short passwords are refused before any request, then a code confirms; completes a sign-in link, and a reset link asks for the new password; tells a reset link from a sign-in link |
| 1.11 | web/e2e/auth.spec.ts | signs in with the emailed link and drops the tokens from the address; a bad link says so; resets the password with a code and with the emailed link; an invited email creates a password and confirms it with the emailed link |
| 1.12 | web/tests/timeline-unit.test.ts | names authors: you, members by email, former members, unknown users and the system |
| 1.12 | web/tests/admin-unit.test.ts | owners remove anyone else, admins only plain members, nobody themselves; the last owner cannot leave; anyone else can |
| 1.12 | web/e2e/admin.spec.ts | the owner removes a member, invites a pasted list with a role and pool, resends and revokes, and the link joins |
| 2.1 | web/tests/admin-unit.test.ts | org owners and admins see every pool with member counts, archived last; loads a pool with its explicit members, implicit admins and the members who can be added |
| 2.1 | web/tests/admin.test.ts | pool admins manage members of their pool, org admins manage pools, and the device sees each change after a pull; creating a pool again with the same id changes nothing |
| 2.1 | web/e2e/admin.spec.ts | the owner creates, edits and archives a pool and manages its members |
| 2.2 | web/tests/scope-access-unit.test.ts | follows the chosen pool: a viewer pool is view only even when another pool is editable; marks a viewer of every pool as view only; a member without a pool role can do nothing with contacts |
| 2.2 | web/tests/mutations-unit.test.ts | reports per-contact edit and pool-admin rights from local roles; pool membership: add, remove, not the last, only pools the user edits, same org |
| 2.2 | web/e2e/roles.spec.ts | pool editor: adds and edits in their pool, assigns reminders, moves levels; pool viewer: reads, adds notes and private reminders; no add, edit, assign or move |
| 2.3 | web/tests/runtime-unit.test.ts | labels an implicit role "admin (org)" and an explicit one by its name; lists the orgs by name with the pools holding a role, archived pools left out |
| 2.3 | web/e2e/shell.spec.ts | switches org and pool, shows the role per pool and keeps the choice across a reload |
| 2.4 | web/tests/settings-unit.test.ts | calls each function with its arguments, trimming names; lists live fields in order then archived ones, with all options in order and group names; lists groups by name with their fields in field order and every field to choose from; lists levels in the org order with the contacts at each, archived ones included |
| 2.4 | web/tests/settings.test.ts | an org admin creates a select field; the database refuses field, group and level changes by a plain member, options on a text field and a foreign field |
| 2.4 | web/e2e/settings.spec.ts | a plain member reads fields, groups and levels without controls |
| 2.5 | web/tests/scope-access-unit.test.ts | gives org owners and admins the implicit admin role everywhere |
| 2.5 | web/tests/admin-unit.test.ts | a pool admin who is a plain org member sees only the pools they administer; loads a pool with its explicit members, implicit admins and the members who can be added |
| 2.5 | web/e2e/roles.spec.ts | org owner: implicit admin on every pool, every action offered |
| 2.6 | web/tests/admin-unit.test.ts | a pool admin manages members but not settings; nobody changes members of an archived pool |
| 2.6 | web/tests/archive-unit.test.ts | shows an archived pool with its active contacts, marking those reachable only there |
| 2.6 | web/tests/archive.test.ts | keeps the contacts of an archived pool reachable through its archive view |
| 2.6 | web/e2e/archive.spec.ts | a viewer browses the archive read-only and reaches a contact held only in an archived pool |
| 3.1 | web/tests/contact-form-unit.test.ts | a new contact takes only filled values; empty phone and email rows are dropped; an edit sends only what changed; an edited phone is removed and added again |
| 3.1 | web/tests/contact-detail-unit.test.ts | reads the standard fields, org, level and source |
| 3.1 | web/e2e/contact-form.spec.ts | adds a contact with group chips, field search, several phones, a photo, and saves at once |
| 3.2 | web/tests/mutations-unit.test.ts | pool membership: add, remove, not the last, only pools the user edits, same org |
| 3.2 | web/tests/contact-detail-unit.test.ts | lists the pools holding the contact with this account role on each; offers editing only to an editor or admin of a holding pool and never on an archived contact |
| 3.2 | web/tests/pull.test.ts | pulls everything visible in pages with progress, into searchable local tables |
| 3.3 | web/tests/archive-unit.test.ts | lists archived contacts of the org, unsynced first then newest, with restore for editors only; offers purge to the org owner only once the server holds the archive; tells the detail screen which archive actions apply |
| 3.3 | web/tests/archive.test.ts | archives and restores through sync, showing each account what it may do; lets only the org owner purge, only when archived, and removes the contact with its timeline and reminders from every device |
| 3.3 | web/e2e/archive.spec.ts | an editor at phone width archives a contact from its detail and restores it from the archive; the owner purges an archived contact for good after a confirmation |
| 3.4 | web/tests/mutations.test.ts | every contact, timeline and reminder action is applied as predicted locally and reaches other devices; a whole edit form saved offline in one step is applied in order as predicted |
| 3.4 | web/tests/push.test.ts | reconciles offline edits of two clients: later accepted wins per field, set additions all survive; retries a batch whose response was lost without applying it twice |
| 3.4 | web/e2e/contact-form.spec.ts | saves offline at once and sends it when back online; Save and add another for rapid entry |
| 3.5 | web/tests/bulk-unit.test.ts | plans the ready rows in batches with client ids, in the server row shape |
| 3.5 | web/tests/bulk.test.ts | imports a mapped file into a pool: level, custom field and tags stored, duplicates skipped and added on request, retry-safe |
| 3.6 | web/tests/contact-list-unit.test.ts | lists the non-archived contacts of the current org only, by name ignoring case; limits to the chosen pool; searches by name prefix, phone digits and tag, combined with the pool; filters by level, including no level; filters by tag and by flag (a boolean field that is on); filters by field group: a value in any live field of the group; filters by field value according to the field type; combines every set filter; offers the org levels in order, tags in use, live fields with live options, flags and groups |
| 3.6 | web/e2e/contacts.spec.ts | searches and filters the org contacts, shows last contacted and keeps filters when coming back |
| 3.7 | web/tests/contact-detail-unit.test.ts | reads the standard fields, org, level and source; shows every non-empty live custom field in field order, with option labels and flags apart; lists the pools holding the contact with this account role on each; reads last contacted from notes and calls only |
| 3.7 | web/e2e/contact-detail.spec.ts | shows standard and custom fields, tags, level, org and pools, the photo, Call and Edit; is laid out for a phone and usable by keyboard |
| 3.8 | web/tests/matching-unit.test.ts | normalises international numbers whatever the country; uses the default country and strips its trunk prefix for national numbers; matches contacts across pools of one org by phone in any format; matches emails case-insensitively; normalises unsynced local phones and emails like the server will; leaves archived contacts out unless asked; honours "ignore for matching" marks on phones and emails; honours "not the same person" marks for that pair only, in either order; lists the opened contact first, then matches from its pool, its org, then other orgs; groups matched contacts from every org of the account into one entry |
| 3.8 | web/tests/matching.test.ts | uses the same country table the server reads; normalises every phone exactly as the server stored it; unifies across pools and orgs, honours marks, and searches all orgs; refuses marks on contacts the user cannot read, and they never match |
| 3.8 | web/e2e/contact-detail.spec.ts | unifies the same person from another org, labelled, and lets the user separate them |
| 4.1 | web/tests/settings-unit.test.ts | lists live fields in order then archived ones, with all options in order and group names; loads one field by id, null when it is not on the device; refuses blank names and option labels before calling the server; maps the field and level refusals and explains them; reads option labels one per line, dropping blanks and repeats in any case; finds a label already used by another option |
| 4.1 | web/tests/settings.test.ts | an org admin creates a select field; renaming and archiving an option keeps its id and the stored value |
| 4.1 | web/e2e/settings.spec.ts | an org admin at phone width creates a select field, renames and archives options keeping their ids, renames and archives the field |
| 4.2 | web/tests/settings-unit.test.ts | lists groups by name with their fields in field order and every field to choose from |
| 4.2 | web/tests/settings.test.ts | groups: create, set fields (replacing the set), rename and delete, each seen after a pull |
| 4.2 | web/e2e/settings.spec.ts | an org admin makes a field group, changes its fields, renames and deletes it |
| 4.3 | web/tests/contact-form-unit.test.ts | has the org live fields in order with options, groups by name, levels and the pools this account creates in; shows the union of the chosen groups once each, in field order; none chosen shows none; search covers every live custom field whatever the chips; keeps any field holding a value visible; off flags and empty values do not count; shows every field when the org has no groups |
| 4.3 | web/tests/runtime-unit.test.ts | remembers form group chips per account and org on this device, and forgets them with the account |
| 4.3 | web/e2e/contact-form.spec.ts | adds a contact with group chips, field search, several phones, a photo, and saves at once |
| 4.4 | web/tests/contact-form-unit.test.ts | splits typed tags on commas, trimmed and once each |
| 4.4 | web/tests/contact-detail-unit.test.ts | shows every non-empty live custom field in field order, with option labels and flags apart |
| 4.5 | web/tests/contact-detail-unit.test.ts | shows every non-empty live custom field in field order, with option labels and flags apart; leaves out a select whose stored option is unknown |
| 5.1 | web/tests/phone-unit.test.ts | is available where the browser has the Contact Picker; is not offered on iPhone or iPad, even with the picker switched on, nor without the picker; asks for several contacts with the properties the picker offers, never the photo; returns nothing when the picker is closed and fails plainly when it cannot open; reads names, phones, emails and addresses with problems and likely duplicates, numbered in pick order |
| 5.1 | web/tests/device-unit.test.ts | asks for the permission only when it is asked for, never on reading its state; refuses to read without the permission, saying so plainly; reads every contact once the permission is granted, tidied and in name order; hands the chosen contacts to the import preview in the order they are listed; is the phone’s own address book inside the Android app, whatever the web engine offers |
| 5.1 | web/e2e/phone.spec.ts | an editor picks phone contacts into a pool with the upload notice, preview, duplicates and summary; not offered on iPhone, even with a picker, nor in a browser without one; CSV import is offered instead |
| 5.2 | web/tests/device-unit.test.ts | is empty in the PWA, where there is no address book; never asks for the permission itself: §5.1 asks for it at import only; names a number the phone knows, normalised the way the server does; reads the phone once and keeps nothing but names and numbers; stays quiet when the phone cannot be read. The hint shown under a number on the contact screen and the behaviour of the Android plugin itself need a phone (docs/ANDROID-DEVICE-CHECKS.md, C4-03). |
| 5.3 | web/tests/bulk-unit.test.ts | reads quoted fields with delimiters, doubled quotes and line breaks, and CRLF or CR line ends; detects semicolon and tab files from the first line, ignoring quoted delimiters; takes the first non-blank line as the header, drops blank lines, pads short rows and trims; guesses from custom field names first, then common headers, each single target once; moves a single target off its old column, lets repeatable ones repeat, and needs a name; reads each field type into its stored form, blank as no value; names the field and the value it cannot read; splits lists on semicolons, commas and line breaks; indexes the org phones and emails on the device, archived included, normalising unsynced ones; reads every row through the mapping with its problems and likely duplicates |
| 5.3 | web/tests/bulk.test.ts | imports a mapped file into a pool: level, custom field and tags stored, duplicates skipped and added on request, retry-safe |
| 5.3 | web/e2e/bulk.spec.ts | an editor at phone width imports a CSV with mapping, preview, row problems and the duplicate summary |
| 5.4 | web/tests/bulk-unit.test.ts | splits the selection into not editable, unchanged, filled and replaced for a level; counts tags added and tags that replacing would remove; compares field values in their stored form; counts a contact selected twice once and cleans tags like the server; plans parts of at most BULK_BATCH contacts with their own operation ids; calls the bulk function of each change per part and adds up the counts |
| 5.4 | web/tests/bulk.test.ts | bulk level, tag and field changes apply only where the editor may, keep held values unless replacing, one entry per contact |
| 5.4 | web/e2e/bulk.spec.ts | an editor at desktop width selects contacts and sets a level, tags and a field with counts and a replace confirmation; offline the bulk change and the import say so; a viewer is offered neither |
| 5.5 | web/tests/bulk-unit.test.ts | does not take a row with two spellings of one number for a duplicate of itself; plans the ready rows in batches with client ids, in the server row shape |
| 5.5 | web/tests/phone-unit.test.ts | plans the ready contacts with client ids and their pick numbers |
| 5.5 | web/tests/bulk.test.ts | imports a mapped file into a pool: level, custom field and tags stored, duplicates skipped and added on request, retry-safe |
| 5.5 | web/e2e/phone.spec.ts | an editor picks phone contacts into a pool with the upload notice, preview, duplicates and summary |
| 6.1 | web/tests/timeline-unit.test.ts | lists entries newest first by occurred time, with the server times and the time-changed and edited marks; shows a note or call queued on this device as yours and not yet synced, newest first, with no server time; describes level, pool, archive and import events; describes field edits with option labels and readable empty values, and bulk changes collapsed; describes shared reminder events with assignee names |
| 6.1 | web/tests/mutations-unit.test.ts | addNote sends the time it was written and leaves author and created time to the server; a pull delivering the confirmed note replaces the pending one with server author and times |
| 6.1 | web/e2e/timeline.spec.ts | shows notes and automatic events with authors; adds, edits, retimes and deletes own notes; filters by kind and author |
| 6.2 | web/tests/timeline-unit.test.ts | filters by kind and by author |
| 6.2 | web/tests/contact-list-unit.test.ts | is the latest note or call, never an automatic event or a deleted entry; shows a note queued on this device at once, with the time it was written; reads as Never, Today, Yesterday or a date |
| 6.2 | web/e2e/contacts.spec.ts | searches and filters the org contacts, shows last contacted and keeps filters when coming back |
| 6.3 | web/tests/runtime-unit.test.ts | keeps a pending call prompt per account across a restart, waiting for the return only in the tab that dialled |
| 6.3 | web/tests/mutations-unit.test.ts | logCall writes the call and, in the same step, a follow-up reminder |
| 6.3 | web/e2e/timeline.spec.ts | a viewer gets "Log this call?" after Call, also after the app was killed, and logs it with a follow-up |
| 6.4 | web/tests/mutations-unit.test.ts | logCall writes the call and, in the same step, a follow-up reminder; a refused follow-up leaves nothing behind (one transaction) |
| 6.4 | web/e2e/timeline.spec.ts | a viewer gets "Log this call?" after Call, also after the app was killed, and logs it with a follow-up |
| 6.5 | web/tests/reminders-unit.test.ts | reads a wall date and time in the reminder zone, across offsets and daylight saving; is overdue once a timed reminder passes, and a whole-day one only after its day; splits mine into due, overdue and done, soonest first and latest completed first; names owner, assignee and who completed it, and who it is for; offers done to owner and assignee only, and assigning to the owner of an active contact who edits it; shows a reminder created on this device at once as yours and not synced, with no server due time; offers members of the holding pools and the org owners and admins, never this account or former members |
| 6.5 | web/tests/mutations-unit.test.ts | createReminder always carries an IANA zone, maps self-assignment to none, and leaves owner and due instant to the server; defaults to the device zone when the context gives none; createReminder prechecks: viewers only private for themselves, title, date, time and zone; assign: owner only (an unconfirmed own reminder counts), no-op when unchanged; done: owner or assignee; reopening clears who and when |
| 6.5 | web/tests/push-device-unit.test.ts | asks for permission, subscribes the browser and registers it for the account; one account at a time: turning on for a second account moves the endpoint to it; refresh registers a subscription the browser replaced under the same id; registers for FCM and hands the token back as the endpoint, with no keys; turns on for an account through the same DevicePush as the browser; registers an FCM token under the fcm platform, with no keys |
| 6.5 | web/tests/notify-unit.test.ts | plans one notification per reminder for this account, nearest first; notifies the assignee, not the owner (and the owner only when there is none); leaves out what has already come due: those are on screen and the server push covers them; picks up only the reminders this account is to be notified about, across its orgs; schedules the plan on the phone and keeps it in step with later changes; moves the alarm when the reminder is moved, offline, before any sync; clears the device when the account signs out or its data is wiped (§1.9) |
| 6.5 | tests/push-sender.test.ts | sends to the app over FCM and to the browser over Web Push, each by its own sender; removes an FCM token FCM calls dead, like a gone Web Push endpoint; leaves an FCM device alone when the server has no service account, and never retries it; sends the same message contract as Web Push, tagged by reminder; reads an answer: delivered, dead token, or worth another run |
| 6.5 | web/tests/push-device.test.ts | turning on registers this browser for the account; turning off removes it; a second account on the same browser takes the endpoint over; the first stops being notified |
| 6.5 | web/e2e/reminders.spec.ts | editor: due, overdue and done views, mine and everyone, done synced; creates a shared reminder for another member and reassigns it; viewer: private reminders only, created offline and synced on reconnect, done by keyboard |
| 6.5 | web/e2e/pwa.spec.ts | a push message is shown as a notification by the service worker |
| 6.6 | web/tests/levels-unit.test.ts | lists the org levels in order and active contacts by level then name, no level last; follows the pool and the search text; offers moves only where the account edits a holding pool (UX only); a level not on the device reads as no level; shows the move at once, marked as not synced; clears a level; is refused locally for a viewer, an archived contact and a level of another org; one column per level in order, then No level, with counts and at most the limit each |
| 6.6 | web/tests/settings-unit.test.ts | moves a level up or down, unchanged at the ends |
| 6.6 | web/tests/settings.test.ts | levels: create, reorder, and delete an in-use level only by moving its contacts or clearing it |
| 6.6 | web/e2e/levels.spec.ts | editor: board in level order, moves by level choice and by drag, list view moves offline and syncs; viewer: board and list without moves |
| 6.6 | web/e2e/settings.spec.ts | an org admin adds, reorders by keyboard, renames and deletes levels, moving the contacts of an in-use level |
| 6.7 | web/tests/timeline-unit.test.ts | lets authors edit and delete their own notes and calls; pool admins delete any; nobody edits events; allows adding entries on an active contact only, for every role; hides deleted entries |
| 6.7 | web/tests/mutations-unit.test.ts | edits and time changes only on own live entries, including own unconfirmed ones |
| 6.7 | web/e2e/timeline.spec.ts | shows notes and automatic events with authors; adds, edits, retimes and deletes own notes; filters by kind and author |
| 7.1 | web/tests/mutations.test.ts | local prechecks are not the guard: with a stale local role the database refuses and the edit is undone |
| 7.1 | web/tests/mutations-unit.test.ts | reports per-contact edit and pool-admin rights from local roles |
| 7.1 | web/e2e/roles.spec.ts | an edit refused by the server is undone and explained |
| 7.2 | - | server-only: notes, timeline and shared reminders inherit from the pools and the database enforces it (TRACE.md 7.2). The client reads what sync delivers. |
| 7.3 | - | server-only: the matrix sweep across 11 fixtures with the anon key (TRACE.md 7.3). Client tests use real anon-key users via tests/helpers but assert UX, not access. |
| 7.4 | web/tests/scope-access-unit.test.ts | gives org owners and admins the implicit admin role everywhere; a member without a pool role can do nothing with contacts |
| 8.1 | web/tests/pull.test.ts | pulls everything visible in pages with progress, into searchable local tables; applies later edits, child adds and removals, soft and hard deletes from the cursor on |
| 8.1 | web/tests/pull-unit.test.ts | commits a page and its cursor together, or neither; commits consecutive pages together up to |
| 8.1 | web/tests/local-search-bench.test.ts | local search at |
| 8.1 | web/tests/sync-perf.test.ts | initial sync and search at |
| 8.1 | web/e2e/opfs-bench.spec.ts | a first sync of 10,000 contacts applies to OPFS within |
| 8.1 | web/e2e/perf.spec.ts | at ${CONTACTS} contacts, first sync, cold start, search, filter, scroll, open, edit and the level board stay within budget |
| 8.1 | web/e2e/pwa.spec.ts | offline the installed shell opens from the cache with the account’s local data |
| 8.2 | web/tests/live-unit.test.ts | syncs on start and subscribes to the org topic and every pool topic it holds a role on; pulls after a ping, coalescing a burst of pings into one run; follows pool roles gained or lost by a sync; reopens a failed channel with backoff and catches up once it is subscribed again; polls on an interval for changes that are never broadcast (reminders, access loss) |
| 8.2 | web/tests/live.test.ts | shows a contact created on one device on another within |
| 8.3 | web/tests/push-unit.test.ts | writes the local effect and the queue entry in one step; sends each org its queue in order, in batches that are prefixes, and empties the queue; undoes only the rejected edit, keeps later ones, and reports it; keeps an applied edit when a later edit to the same row is rejected; backs off after a network failure and retries the same mutation ids; treats a replayed result as applied without touching newer pulled state; coalesces concurrent pushes and picks up edits queued during a run |
| 8.3 | web/tests/push.test.ts | reconciles offline edits of two clients: later accepted wins per field, set additions all survive; archive beats an edit accepted before it; archive beats an edit accepted after it: the edit is rejected, undone locally and reported |
| 8.3 | web/tests/two-device.test.ts | reconciles a day of offline field work with concurrent edits on another device; keeps two devices of the same account in step, private reminders included; resumes an initial sync cut off mid-way without losing or duplicating rows |
| 8.4 | web/tests/pull.test.ts | purges contacts lost with a pool, keeps those reachable via another pool, discards their queued edits; purges a contact removed from the only pool this user reads; wipes only the removed org and its queued edits |
| 8.4 | web/tests/pull-unit.test.ts | wipes a known org the server no longer lets this account pull; stops at a page that removes the org from the account, and wipes it |
| 8.4 | web/tests/push-unit.test.ts | drops bases of discarded edits so a purge cannot be undone by a later rebase |
| 8.4 | web/tests/two-device.test.ts | discards edits queued offline for a contact the device lost meanwhile, and the other device keeps it |
| 8.4 | web/tests/runtime-unit.test.ts | turns rejected and discarded edits and an org removal into notices |
| 8.5 | web/tests/lease-unit.test.ts | expires exactly 14 days after the last sync, per account; is renewed by a completed sync and kept across restarts; does not let a sync renew a lease that has already run out; the data is wiped first; unlocks only after the wipe and a sync started after the lock; locks and wipes only the expired account, keeping it signed in, and only once; forgets the lease when the account is signed out or purged |
| 8.5 | web/tests/lease.test.ts | wipes only the expired account, keeps it signed in, and refills and unlocks it on reconnect |
| 8.5 | web/tests/applock-unit.test.ts | takes 4 to 8 digits only; stores a salted hash, never the PIN, and checks it; is off until a PIN is set; then the app opens locked and the PIN opens it; counts wrong PINs across restarts, waits from the fifth, doubling, and a right PIN resets the count; the tenth wrong PIN signs out of every account and removes the lock; changing or turning off the lock needs the current PIN, and a wrong one counts; locks again after the chosen time in the background, not sooner; registers a platform key and unlocks with a signature checked against it; a wait does not apply; warns in the last 3 days only, never for a locked or unknown lease; reads persistence and usage, and asks once |
| 8.5 | web/e2e/applock.spec.ts | a PIN locks the app on open at phone width, by keyboard; wrong PINs count, and the PIN can be changed and turned off; the fifth wrong PIN makes the next try wait; Forgot PIN signs out of every account and removes the lock; fingerprint, face or screen lock unlocks through WebAuthn where the device has it; warns before the 14-day lease runs out and lists each account’s lease and the storage limits in Settings |
| 8.5 | web/e2e/shell.spec.ts | a lease older than 14 days locks and wipes the account until a sync completes |
| 9.1 | web/tests/version-unit.test.ts | is unknown until checked and lets sync run meanwhile (the server still enforces); blocks on update_required and unblocks when a later check passes; stays blocked across a restart of the same build, even offline; does not carry a block over to a new build; keeps its state when the check cannot reach the server; blocks when sync is refused as too old or for its protocol, and persists that; reports a waiting build and applies it with a reload; checks the version and the service worker at start and on every foreground; looks for the new build as soon as an update is required |
| 9.1 | web/tests/version.test.ts | passes this build and refuses one below the minimum, before sign-in; maps an unreachable server to offline and keeps the gate as it was; blocks sync, keeps queued edits, and pushes them after the update |
| 9.1 | web/e2e/shell.spec.ts | blocks the app while this build is below the minimum and opens again once allowed |
| 9.2 | web/tests/version-unit.test.ts | does not sync while the gate blocks and catches up once it opens; closes the gate when sync is refused as too old and keeps the queue; stamps new mutations with the protocol of this build; migrates queued mutations step by step before pushing, keeping order and ids; never discards a mutation it cannot upgrade: the push fails and the queue stays; keeps a v1 outbox through every migration and pushes it unchanged; keeps a v3 outbox with its effects, bases and row links |
| 9.2 | web/tests/version.test.ts | blocks sync, keeps queued edits, and pushes them after the update |
| 9.3 | web/tests/local-schema.test.ts | migrates a fresh db to the latest version and is idempotent; upgrades a populated v2 db keeping rows, rowids, search and cascades; accepts NULL for server-written times and owner, not for client-known columns; upgrades a populated v4 db giving existing members an empty email until the next sync |
| 9.3 | web/tests/version-unit.test.ts | stamps new mutations with the protocol of this build; keeps a v1 outbox through every migration and pushes it unchanged |

## Left for the native Android phase (C4)

Each item names what the PWA cannot cover and where to pick it up in `PLAN.md` phase C4.

- Android build and distribution (§0.3): Capacitor around the existing `web/` build and a debug APK built in the container — **C4-01**.
- Encrypted SQLite at rest (§8.5): `LocalDb` for Android backed by SQLCipher with the key in the Android keystore — **C4-02**. The PWA relies on browser storage, documented in `docs/PWA-STORAGE.md`.
- Native contacts (§5.1 "Android app: native contact access", §5.2 read-only personal layer): "Add from phone" without the Contact Picker, permission asked only at import, and the device-contacts personal layer — **C4-03**.
- Offline reminder delivery (§0.2, §6.5): done in **C4-04** — the app schedules its own alarms for the reminders it holds (`web/src/notify/`) and registers its FCM token through `register_push_subscription`; the Edge Function sends over FCM HTTP v1. The PWA still has Web Push only; its reminders are late until the next sync. Firing on a real phone, FCM delivery and the notification tap need a device (docs/ANDROID-DEVICE-CHECKS.md).
- Biometric app lock (§8.5): PIN plus biometric unlock in the Capacitor shell; post-call prompt on app resume; `x-native-version` header — **C4-05**. The PWA covers PIN and WebAuthn only (C3-08).
- GitHub Releases pipeline (§0.3): Actions workflow building a signed APK, a web bundle zip and a `latest.json` manifest — **C4-06**.
- In-app update flow (§0.3, §9.1): verify the bundle signature and apply the OTA; download and install the APK for native changes — **C4-07**.
- Owner checklist: repo setup, release keystore, Firebase project, 2FA and branch protection, debug APK testing — **C4-08**.

The following server-side capabilities are already in place and need no further client work: push-notification delivery (T23), minimum-version check (T24), sync protocol versioning (T18, T20).

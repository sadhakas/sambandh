> Historical. From 0.4.0 the test suite was cut to essentials at the owner's request and this map is no longer enforced; many tests named below no longer exist.

# Traceability: SPEC requirement to server-side tests

Format: `| id | test file | test or describe titles (substrings, separated by ;) |`.
A row with `-` as file is not covered by a server-side test; the third column says why.
`tests/trace.test.ts` checks that every spec id has a row, that each file exists, and that each title appears in it.
`describeMatrix` titles run against all 11 fixtures (Appendix A / §7.3).

## Requirements

| id | file | titles |
|---|---|---|
| 0.1 | - | client-only: local DB, offline storage, admin screens |
| 0.2 | - | client-only: platform capability table (Contact Picker, native access, local notifications, app lock). Server side of push is 6.5 |
| 0.3 | - | client-only / release: service worker, APK distribution, OTA bundle. Server-side minimum version is 9.1 |
| 1.1 | tests/closed-signup.test.ts | OTP request sends no mail and creates no user; password signup creates no user; password reset sends no mail; OTP status is the same for invited and non-invited; password signup status is the same; password reset status is the same; rejection message is generic |
| 1.2 | tests/invite-accept.test.ts | org-creator invite makes the accepter the first owner |
| 1.3 | tests/global-admin.test.ts | links user_id only once the email is verified; does not relink; promote_to_owner: denies everyone but the global admin; global admin has no implicit org data access; cannot read orgs it just created |
| 1.4 | tests/invites.test.ts | member invite in org A; admin invite in org A; owner invite is never allowed; cross-org: org B owner may not invite into org A |
| 1.4 | tests/invite-accept.test.ts | blocks removing or demoting the sole owner; allows removing or demoting an owner when another remains; does not block deleting the whole org |
| 1.4 | tests/pools-admin.test.ts | set_pool_member; requires the target to be an org member of the same org |
| 1.5 | tests/invite-accept.test.ts | same email can join several orgs |
| 1.5 | tests/org-members.test.ts | removal from one org leaves the other org and its pools untouched |
| 1.6 | tests/invites.test.ts | stores lowercased email, a hash; is idempotent on the client id; rejects an existing member; allows a new invite once the earlier pending one has lapsed; resend_invite; revoke_invite; revives an expired invite but not revoked, declined or accepted ones |
| 1.6 | tests/invite-accept.test.ts | old link is dead after resend; rejects an expired invite; decline_invite |
| 1.7 | tests/invites.test.ts | create_invites (bulk); list_invites; pre-assigns pool roles, validates them against the org |
| 1.8 | tests/invite-accept.test.ts | shows inviter, org and role, and does not consume the token; reports wrong_email without leaking org or inviter; rejects the wrong account and leaves the invite pending; rejects anon; adds the member with the invited role and pre-assigned pool roles; concurrent accepts apply once |
| 1.9 | - | client-only: account switcher, per-account local DB. Server side has no cross-account matching endpoint (3.8) |
| 1.10 | tests/global-admin.test.ts | global admin RPCs; create_org is idempotent; invite_org_creator lowercases; lists an org with its owners and admins and its creator invites, never plain members or pools |
| 1.11 | tests/invite-accept.test.ts | reports unverified_email for a session whose email is not confirmed |
| 1.11 | tests/closed-signup.test.ts | requires email confirmation before a session exists; first sign-in link confirms the email |
| 1.11 | tests/rate-limits.test.ts | limits resends per invite to 5 sends per hour; limits an actor to 200 sends per org per hour; declares per-IP auth limits; declares a minimum interval between emails. Auth-level per-IP/per-email limits are config only (config.toml), not exercised at runtime; the 6-digit code plus link mail content is Supabase template config, kept in `supabase/templates` and wired in config.toml (tests/closed-signup.test.ts "sign-in, confirmation and reset mail"; the first sign-in link confirms through its token hash) |
| 1.12 | tests/org-members.test.ts | lets an owner remove a member, purging pool roles and recording a former member; leave_org; lets an admin remove a member but not an admin or owner |
| 1.12 | tests/reminders.test.ts | reassigns reminders the person owns to an org admin and returns assigned ones to the creator; works when the person leaves on their own |
| 2.1 | tests/pools-admin.test.ts | create_pool; update_pool |
| 2.2 | tests/contacts.test.ts | create in pool A1; update_contact; denies edits through a pool where the caller is only a viewer; add_contact_to_pool; archive; restore |
| 2.2 | tests/pools-admin.test.ts | set_pool_member; remove_pool_member |
| 2.2 | tests/timeline.test.ts | add_note; log_call |
| 2.2 | tests/reminders.test.ts | private reminder for self; lets a viewer assign a private reminder to themselves only |
| 2.3 | tests/pools-admin.test.ts | returns the caller role and the implicit marker |
| 2.4 | tests/fields-levels.test.ts | create_field in org A; create_field_group; create_level; read |
| 2.4 | tests/pools-admin.test.ts | create_pool; update_pool; set_pool_archived |
| 2.5 | tests/core-schema.test.ts | pool_role is implicit admin for org owner/admin; (implicit pool admin) sees pool A1 and A2 members |
| 2.5 | tests/pools-admin.test.ts | returns the caller role and the implicit marker |
| 2.6 | tests/pools-admin.test.ts | restores, and has no delete path; denies direct writes to pools and pool_members |
| 3.1 | tests/contacts.test.ts | stores everything passed, with author and org set by the database; replaces phones as a set and keeps ids stable |
| 3.1 | tests/storage.test.ts | uploads a photo to a pool contact; set_contact_photo; reads a photo |
| 3.2 | tests/contacts.test.ts | is readable through any one of several pools; read a contact held only by pool A2; cannot remove the last pool, even for the owner; concurrent removals from both pools leave exactly one; integrity |
| 3.3 | tests/contacts.test.ts | archive; restore; archived contacts stay readable, reject edits |
| 3.3 | tests/purge.test.ts | purges an archived contact; denies purging a non-archived contact; removes all contact data and leaves only a PII-free audit row; purge_audit reads |
| 3.3 | tests/storage.test.ts | queues the photo object for blob removal and denies readers at once |
| 3.3 | tests/storage-purge-drain.test.ts | removes the blob through the Storage API and clears the queue row; keeps the row queued and counts tries when the endpoint is unreachable; keeps the row queued on an auth failure from Storage; removes a queue row whose object is already gone (404); is scheduled every minute with pg_cron; is executable by no client role, service_role included |
| 3.4 | tests/contacts.test.ts | is idempotent on the client id and creates one row per retry; cannot hijack an id |
| 3.4 | tests/sync.test.ts | replays the stored result when the same batch is retried; applies the rest of a retried batch that only partially arrived |
| 3.4 | tests/timeline.test.ts | is idempotent on retry and refuses another user reusing the id |
| 3.5 | tests/import.test.ts | creates imported contacts in the pool with derived columns and source |
| 3.6 | - | client-only: list search and filters run on the local DB. Server supplies the data via sync (8.1) |
| 3.7 | - | client-only: detail screen. Data access is covered by 3.2, 6.1, 6.5 |
| 3.8 | tests/import.test.ts | derives E.164 phones and lowercase emails on insert; handles international prefixes, trunk zeros and junk; renormalises stored phones when the org default country changes; set_org_default_country; never matches across orgs |
| 3.8 | tests/matrix-sweep.test.ts | every callable function is listed with an expected audience. No lookup RPC exists outside that registry. Matching and per-user not-same-person marks are client-side and not implemented server-side, see Not covered |
| 3.8 | tests/match-marks.test.ts | sets a mark between two readable contacts; sets an ignore mark; reads exactly its own marks; direct table writes are denied; clears its own mark; delivers own marks, never another user marks; removes a mark when the pool role is removed, and the pull reports the delete; is idempotent on the client id and on the contact pair in either order |
| 4.1 | tests/fields-levels.test.ts | supports every field type; archives and restores, keeping the row; has no delete path for fields; renaming keeps the option id and position |
| 4.1 | tests/contacts.test.ts | keeps one row per contact per field, and null clears it; option rename keeps the stored value; rejects writes to an archived field but keeps its values; validates values per field type and org |
| 4.2 | tests/fields-levels.test.ts | a field can be in several groups; set replaces membership; deleting a group keeps fields; set_field_group_members |
| 4.3 | - | client-only: chips and last selection are per user per device, local |
| 4.4 | tests/contacts.test.ts | validates values per field type and org |
| 4.5 | - | client-only: detail view rendering |
| 5.1 | - | native / client-only: device contact pickers. Server side is the import RPC (5.5) |
| 5.2 | - | native / client-only: local personal layer, never uploaded |
| 5.3 | tests/import.test.ts | reports invalid rows without failing the batch; imports a level and custom field values with the one imported event and no field edit events; reports a row with a refused level or field value as invalid with its reason and creates nothing for it; rejects archived pools, cross-org pools, oversize and non-array batches. CSV parsing, mapping and preview are client-side |
| 5.4 | tests/bulk.test.ts | bulk_set_level; bulk_set_tags; bulk_set_field; applies only to contacts the caller may edit; needs the overwrite flag to replace an existing level. The confirmation dialog is client-side |
| 5.5 | tests/import.test.ts | import into pool A1; is idempotent: a retry with the same batch id creates no duplicates; retry with a fresh batch id but the same row ids; skips rows matching an existing contact by normalised phone; skips duplicates inside the same batch; adds matched existing contacts to the chosen pool only when asked; does not reveal or touch matches the caller cannot read |
| 6.1 | tests/timeline.test.ts | reads entries on a contact in pool A1; filters by kind and author; records the caller as author and the database as creator of time; direct insert is denied; rejects forged event rows through every client path; records level changes; records pool add/remove; records archive and restore; records field edits as old -> new and coalesces rapid edits; writes one collapsed imported event per created contact; does not leak the bulk id into later single edits; keeps created_at, author and kind immutable even for the service role |
| 6.1 | tests/bulk.test.ts | writes one collapsed timeline entry per contact carrying the bulk operation id; collapses to one timeline entry per contact with the bulk id |
| 6.1 | tests/reminders.test.ts | writes created, assigned and completed events for shared reminders; never writes a timeline row for a private reminder |
| 6.1 | tests/sync.test.ts | writes authors and automatic events in the database, ignoring client-supplied values |
| 6.2 | tests/timeline.test.ts | filters by kind and author; is null with no entries or only events, then follows the latest note or call; is only visible to readers |
| 6.3 | tests/timeline.test.ts | log_call; stores the call outcome. The prompt and its local persistence are client-side |
| 6.4 | tests/reminders.test.ts | create_reminder. The one-step log-and-remind UX is client-side (two RPCs in one sync push, see tests/sync.test.ts applies in arrival order) |
| 6.5 | tests/reminders.test.ts | reminder reads; create_reminder; assign_reminder; set_reminder_done; hides a private reminder once its owner loses access; does not let org owner or admin read someone else |
| 6.5 | tests/reminder-delivery.test.ts | push_subscriptions; sends to the owner when there is no assignee, to the assignee otherwise; excludes done reminders; respects due date and time; notifies the owner when the assignee marks it done; select_due_reminder_notifications is not callable; skips a private reminder whose owner lost access. The scheduler process and Web Push/FCM transport are outside this phase, only selection and queue are server-side here |
| 6.6 | tests/fields-levels.test.ts | create_level; update_level; delete_level (unused); reorder_levels |
| 6.6 | tests/contacts.test.ts | delete_level of an in-use level needs move or clear; refuses to delete a level directly while contacts reference it |
| 6.7 | tests/timeline.test.ts | author edits own note; editing someone else; marks edits, keeps created time and author; changes occurred_at via the secondary action and flags it; delete someone else; delete own note; soft deletes: hidden from readers, retained with who and when; lets only an admin of a pool holding the contact delete |
| 7.1 | tests/matrix-sweep.test.ts | every table has RLS enabled; every callable function is security definer with an empty search_path; buckets are exactly the known set and all private; storage.objects policies apply to authenticated only; realtime.messages has a single receive-only policy |
| 7.1 | tests/storage.test.ts | contact-photos bucket |
| 7.1 | tests/realtime.test.ts | realtime authorization |
| 7.2 | tests/timeline.test.ts | hides entries of contacts only in another pool from a pool viewer |
| 7.2 | tests/reminders.test.ts | hides a shared reminder on a contact only in another pool from a pool viewer; reads a private reminder owned by the editor |
| 7.3 | tests/fixtures-matrix.test.ts | has all 11 roles seeded with distinct identities |
| 7.3 | tests/matrix-sweep.test.ts | runtime sweep: tables; runtime sweep: functions; runtime sweep: buckets and channels |
| 7.4 | tests/core-schema.test.ts | pool_role is implicit admin for org owner/admin; org member without pool role sees none |
| 7.4 | tests/contacts.test.ts | never exposes org A contacts to org B or lists them in bulk |
| 8.1 | tests/sync.test.ts | pulls an org change log; sees a contact held only by pool A1; pages in strictly increasing seq order and covers everything exactly once at the end. Local FTS, 10k scale and initial-sync progress UI are client-side |
| 8.2 | tests/realtime.test.ts | org A topic delivers pool-meta changes; pool A1 topic delivers contact changes; does not deliver pool A1 contact changes on the pool A2 topic; pings carry only seq and entity; does not let a client broadcast to a topic |
| 8.3 | tests/sync.test.ts | applies in arrival order and lets the later-accepted write win per field; merges offline additions of phones, emails and tags by two users; removes only the targeted row; lets archive beat a concurrent edit; keeps notes append-only |
| 8.4 | tests/access-loss.test.ts | access_revoked on pool removal; access_revoked when a contact leaves a pool; access_revoked on org role change; keeps a contact still reachable through another pool; org removal; push touching revoked data. Purging the local DB and telling the user are client-side |
| 8.5 | - | client-only: 14-day lease, wipe, app lock, encrypted SQLite |
| 9.1 | tests/version-gate.test.ts | check_version (pre-auth); rejects below-minimum web, native and protocol; set_app_config |
| 9.2 | tests/version-gate.test.ts | sync enforcement; rejects a protocol outside the supported range; never discards queued data |
| 9.3 | tests/version-gate.test.ts | rejects a protocol outside the supported range. Local DB migration versioning is client-side; the sync protocol range is server-side |

## Appendix A: permission matrix

| action | file | titles |
|---|---|---|
| Create org, invite org creator, promote to owner | tests/global-admin.test.ts | global admin RPCs; promote_to_owner: denies everyone but the global admin |
| Invite to org | tests/invites.test.ts | member invite in org A; admin invite in org A; owner invite is never allowed; cross-org: org B owner may not invite into org A |
| Manage pools, fields, groups, levels | tests/pools-admin.test.ts | create_pool; update_pool; set_pool_archived |
| Manage pools, fields, groups, levels | tests/fields-levels.test.ts | create_field in org A; create_field_group; create_level; delete_level (unused); reorder_levels |
| Read pools, fields, groups, levels list | tests/core-schema.test.ts | pools read |
| Read pools, fields, groups, levels list | tests/fields-levels.test.ts | reads |
| Add/remove pool members and set pool roles | tests/pools-admin.test.ts | set_pool_member; remove_pool_member |
| Read contacts, timeline, shared reminders | tests/contacts.test.ts | reads |
| Read contacts, timeline, shared reminders | tests/timeline.test.ts | reads entries on a contact in pool A1 |
| Read contacts, timeline, shared reminders | tests/reminders.test.ts | reads a shared reminder on a contact in pool A1 |
| Create contact in a pool | tests/contacts.test.ts | create in pool A1 |
| Edit standard fields, field values, tags, level | tests/contacts.test.ts | update_contact; set_contact_level; set_contact_tags; set_contact_field_value |
| Add to pool / remove from pool | tests/contacts.test.ts | add_contact_to_pool; remove_contact_from_pool |
| Archive / restore | tests/contacts.test.ts | archive; restore |
| Purge archived contact | tests/purge.test.ts | purges an archived contact |
| Add notes, log calls | tests/timeline.test.ts | add_note; log_call |
| Edit own note/call | tests/timeline.test.ts | author edits own note; editing someone else |
| Delete any note/call | tests/timeline.test.ts | delete someone else; delete own note |
| Create private reminder (self) | tests/reminders.test.ts | private reminder for self |
| Create shared reminder / assign to others | tests/reminders.test.ts | shared reminder; assign to the pool viewer on create; owner-editor reassigns a shared reminder |
| Mark reminder done | tests/reminders.test.ts | set_reminder_done |
| Import, bulk actions | tests/import.test.ts | import into pool A1 |
| Import, bulk actions | tests/bulk.test.ts | applies to a contact in pool A1; adds tags to a contact in pool A1; sets a field on a contact in pool A1 |

## Not covered by server-side tests

- Client-only (no server surface in this phase): 0.1, 0.3, 1.9, 3.6, 3.7, 4.3, 4.5, 8.5, local-DB parts of 8.1/8.4/9.3, CSV parsing and preview in 5.3, confirmation dialogs in 5.4, post-call prompt in 6.3, one-step log-and-remind in 6.4.
- Native / platform (needs Capacitor or a browser): 0.2, 5.1, 5.2, Web Push and FCM transport and the scheduler process in 6.5 (selection, queue and subscriptions are covered).
- Config-level, not runtime-testable in the sandbox: Supabase auth per-IP and per-address rate limits and sign-in email template (6-digit code plus link) in 1.11. Asserted only as declared in `supabase/config.toml` (tests/rate-limits.test.ts).
- Client-side by design (spec 3.8): cross-pool and cross-org matching itself. The per-user marks are stored and synced server-side (tests/match-marks.test.ts).
- Known gap (PROGRESS.md T19): gaining access (added to a pool, rejoining an org) does not backfill contact data into the change log; the client does a fresh pull from cursor 0.

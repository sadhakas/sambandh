# Progress

## Decisions
(append spec ambiguities and the reading chosen)

- T02: org members may read the full member list of their own org (pool admins need it to add people); pool_members rows are readable by anyone holding a role on that pool (explicit or implicit). Removed org members lose pool access even if a stale pool_members row remains (`pool_role` requires current org membership).
- T02: `is_global_admin()` matches `global_admins.user_id = auth.uid()` only; linking by email on first verified sign-in is T05, so the seeded admin is not "admin" until linked.
- T02: all writes to core tables are revoked from anon/authenticated; they happen via RPCs in later tasks. The seed row for sadhakashq@gmail.com lives in the schema migration (not seed.sql) so it exists in every environment.
- T03: the `invited` fixture is an authenticated user with no membership; the `invites` table does not exist until T06, which must attach a pending invite to it. `removed` has no org row but keeps a stale pool_members row.

## Log
(append one short entry per iteration: task id, what changed, anything the next iteration must know)
- T01: scaffold done. package.json (db:reset, check), strict tsconfig, vitest (serial files), eslint, `scripts/db-reset.sh`, helpers in `tests/helpers/` (`adminClient`, `anonClient`, `createUser`, `clientFor`, `clientViaOtp`, Mailpit `waitForMessage`/`extractLink`), smoke test. Admin-API `createUser` works while the `before_user_created` hook function does not exist yet (T04 adds it; check fixtures still work then). No migrations yet, so reset only recreates `public`.
- T02: migrations 20260101000001-3 (schema, helpers `is_global_admin`/`org_role`/`pool_role`, RLS read policies). tests/core-schema.test.ts covers read allow/deny across org boundary, direct-write denial, helper behaviour. Test file builds its own mini fixtures; T03 replaces with the shared harness.
- T03: `tests/helpers/fixtures.ts`: `fixtures()` (seeds 2 orgs, pools A1/A2/B1, 11 fixtures once per test file, anon-key clients), `describeMatrix(title, expected, probe)` where `expected` must list all 11 fixtures. `tests/fixtures-matrix.test.ts` is the sample matrix over `pools`. core-schema.test.ts still has its own mini fixtures; leave it unless touched.
- T04: BLOCKED analysis. Migrations 20260101000004 (minimal `invites` table + `invite_status` enum, ahead of T06 which must extend it) and 20260101000005 (`before_user_created_hook`, grants to supabase_auth_admin) work: unknown emails get no mail and no user for OTP, password signup and reset; invited and global-admin emails pass. Admin-API fixtures bypass the hook. tests/closed-signup.test.ts covers this.
RESOLVED (by owner): T04 blocker. (1) Host config now has `[auth.email] enable_confirmations = true`; Supabase was restarted. (2) §1.1 is relaxed: server side must give the same HTTP status, send no mail and create no user for strangers, and the hook rejection message must be generic (never mention invites). Response bodies may differ; that is an accepted residual risk, mitigated by rate limits (§1.11). The client must ignore the auth response and always show the generic notice "If you have been invited, you will receive an email to sign in." for sign-in, sign-up and reset. Finish T04 under these rules and tick it.

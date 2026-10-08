# Progress

## Decisions
(append spec ambiguities and the reading chosen)

- T02: org members may read the full member list of their own org (pool admins need it to add people); pool_members rows are readable by anyone holding a role on that pool (explicit or implicit). Removed org members lose pool access even if a stale pool_members row remains (`pool_role` requires current org membership).
- T02: `is_global_admin()` matches `global_admins.user_id = auth.uid()` only; linking by email on first verified sign-in is T05, so the seeded admin is not "admin" until linked.
- T02: all writes to core tables are revoked from anon/authenticated; they happen via RPCs in later tasks. The seed row for sadhakashq@gmail.com lives in the schema migration (not seed.sql) so it exists in every environment.

## Log
(append one short entry per iteration: task id, what changed, anything the next iteration must know)
- T01: scaffold done. package.json (db:reset, check), strict tsconfig, vitest (serial files), eslint, `scripts/db-reset.sh`, helpers in `tests/helpers/` (`adminClient`, `anonClient`, `createUser`, `clientFor`, `clientViaOtp`, Mailpit `waitForMessage`/`extractLink`), smoke test. Admin-API `createUser` works while the `before_user_created` hook function does not exist yet (T04 adds it; check fixtures still work then). No migrations yet, so reset only recreates `public`.
- T02: migrations 20260101000001-3 (schema, helpers `is_global_admin`/`org_role`/`pool_role`, RLS read policies). tests/core-schema.test.ts covers read allow/deny across org boundary, direct-write denial, helper behaviour. Test file builds its own mini fixtures; T03 replaces with the shared harness.

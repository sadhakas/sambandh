# Sambandh: working rules

Product spec: `SPEC.md` (source of truth). Task backlog: `PLAN.md`. Running notes: `PROGRESS.md`.
Current phase: **backend foundation only** (Supabase: schema, RLS, RPC, storage/realtime policies, tests). No client UI, no Android-native work.

## Stack (decided, do not revisit)
- Supabase (Postgres, Auth, Realtime, Storage). Server logic = SQL migrations + Postgres functions (RPC, `SECURITY DEFINER` with `set search_path = ''`). Avoid Edge Functions this phase (they need Docker, which the sandbox does not have).
- TypeScript + Vitest + supabase-js for all tests. Later client: React + Vite + TS, custom sync over local SQLite.
- Migrations live in `supabase/migrations/*.sql` (timestamp-prefixed). Never edit an applied migration once committed; add a new one. Pre-first-commit edits are fine.

## Environment (you run in a sandbox container)
- No Docker, no `supabase start`. Local Supabase runs on the host; you reach it via env vars in `.env.sandbox` (already in your environment): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `MAILPIT_URL`.
- Reset + apply migrations: `npm run db:reset` (drops and recreates `public`, applies every migration, applies `supabase/seed.sql`). Never run it against anything except `DATABASE_URL`.
- Mail (magic links, OTP codes) is captured by Mailpit at `MAILPIT_URL`; read codes from there in tests.
- `supabase/config.toml` changes need a host restart of Supabase, which you cannot do. If you need one, add `BLOCKED: needs config change X` to PROGRESS.md and stop. The `before_user_created` hook is already enabled in config.toml, pointing at `public.before_user_created_hook`.

## Non-negotiables (from the spec)
1. All permissions are enforced in the database (RLS, function checks, storage and realtime policies), never only in UI or client code (§7.1).
2. Tests use real users signed in with the **anon key**. The service role is only for seeding fixtures (§7.3). A test that uses the service role to assert a permission is wrong.
3. Every table in `public` has RLS enabled. Every new table, function, bucket, channel gets allow AND deny tests per role in Appendix A.
4. Global admin has no implicit access to org data (§1.3). Org owners/admins are implicit pool admins (§2.5). Cross-org access is never granted.
5. Responses for invited and non-invited emails are identical (§1.1). Never leak existence.
6. Timeline automatic events, authors and created times are written by the database, never trusted from the client (§6.1).
7. Client-generated ids on creatable rows so offline retries are idempotent (§3.4, §5.5).
8. Never weaken, skip or delete a test to get green. If a test is wrong, fix it and explain why in PROGRESS.md.
9. Do not change SPEC.md. If the spec is ambiguous, pick the safest reading, record it in PROGRESS.md under "Decisions", and continue.

## Gate
`npm run check` must pass before every commit (typecheck + lint + full test suite against the local DB).

## Style
Small migrations, one concern each. SQL: lowercase keywords, snake_case, explicit schema names. TS: strict mode, no `any` in test helpers. Match surrounding code; no comment noise.

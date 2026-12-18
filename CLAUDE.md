# Sambandh: working rules

Product spec: `SPEC.md` (source of truth). Task backlog: `PLAN.md` (client phases C1–C4). Running notes: `PROGRESS.md`. Backend history and API reasoning: `docs/PLAN-BACKEND.md`, `docs/PROGRESS-BACKEND.md`, `TRACE.md`.
Current state: **backend is done** (Supabase, T01–T29, all green). Current work: the **PWA client in `web/`**, one phase per run. C1–C4 are done. SPEC.md is at v3 since 0.4.0 (about line, assignee, phone parts and dedup, instant call log, WhatsApp, invite mail, code-first sign-in, pool move); mail setup is in `docs/MAIL.md`.

## Stack (decided, do not revisit)
- Backend: Supabase (Postgres, Auth, Realtime, Storage). Server logic = SQL migrations + Postgres functions. Migrations in `supabase/migrations/*.sql`; never edit an applied migration, add a new one.
- Client (`web/`): React + Vite + TypeScript (strict), React Router, Tailwind + shadcn/ui, mobile-first, simple clean UI (no design files). Vitest for unit and integration, Playwright for UI flows.
- Local DB: SQLite-WASM in a worker, OPFS in the browser, in-memory in Vitest, behind a `LocalDb` interface (Android will later plug in encrypted SQLite behind the same interface). FTS5 for local search. Versioned migrations (§9.3).
- Types: `npm run types:gen` generates `web/src/db/types.gen.ts` from the live backend; `check` fails if stale.

## Environment (you run in a sandbox container)
- No Docker, no `supabase` CLI. Local Supabase runs on the host; you reach it through env vars (already set from `.env.sandbox`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `MAILPIT_URL`. Map them into `VITE_*` names for the client in config, never hardcode.
- `npm run db:reset` resets and re-applies backend migrations. Mail (OTP, magic links) lands in Mailpit at `MAILPIT_URL`.
- Chromium for Playwright is installed (`PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`). If the project's Playwright needs a different build, `npx playwright install chromium` works.
- `supabase/config.toml` changes need a host restart, which you cannot do: write `BLOCKED: needs config change X` in PROGRESS.md and stop.
- Never use real credentials; only the local test keys from the environment.

## Android phase (C4)
- Sandbox is `loop/Dockerfile.c4` (x86-64 under emulation): JDK 21 at `JAVA_HOME`, Android SDK 36 at `ANDROID_HOME`, Gradle cache at `/home/node/.gradle`. No emulator, no device, no Google Play.
- Done means: the debug APK builds (`npm run android:debug`), `npm run check` is green, native plugin code is covered by unit tests against a fake plugin interface. Record each behaviour that needs a real phone in `docs/ANDROID-DEVICE-CHECKS.md`; never claim device behaviour as verified.
- App id is `app.sambandh` and must not change. No secrets in the repo: no keystore, no `google-services.json`, no service-account JSON, no signing keys (read from CI secrets or the environment). The build must work without them.
- Web code stays platform-neutral behind interfaces (`LocalDb`, push, contacts, notifications, biometrics, quick capture); the PWA must keep working unchanged.

## Backend facts the client must respect
- `sync_pull(org, cursor, limit, protocol)` is per org and paged (loop on `has_more`); `sync_push(batch)` applies mutations in order with per-mutation reject reasons. `sync_pull_marks` is a separate per-user stream. Details: `docs/PROGRESS-BACKEND.md` (T18–T20, T27).
- `access_revoked` purges per contact (keep if reachable through another pool); org removal wipes that org; gaining access needs a fresh pull from cursor 0 for that org.
- Send `x-client-version` on sync calls and call `check_version` on start and foreground.
- `create_reminder` always carries the user's IANA time zone.
- Sign-in never shows whether an email is invited: after a request that reached the server it always says "If you have been invited, you will receive an email to sign in." Only "no connection" and "too many tries" are reported.
- Phones: the database derives `normalised`, `country_code` and `national_number`; `web/src/phone` mirrors it and the parity test in `web/tests/matching.test.ts` keeps them equal. A number belongs to one contact per org (`duplicate_phone`).
- A call is logged when it is started (`log_call`, outcome optional, channel `phone` or `whatsapp`); never add a prompt before the dialer.

## Non-negotiables
1. Local-first: the UI reads from the local DB and writes locally plus an outbox; the network never blocks the UI (§3.4). Client-generated ids on everything creatable.
2. Never fabricate database-written fields: timeline automatic events, authors, created times, due times. Show what sync delivers.
3. Permissions are enforced by the database. Client permission checks are UX only and must never be the only guard. Client tests must not assert access control through the service role; real-user checks use the anon key and fixture users from `tests/helpers`.
4. Per-account isolation (§1.9): separate local DB per account; sign-out or revocation purges only that account; matching never crosses accounts.
5. The test suite is deliberately small (cut to essentials in 0.4.0 at the owner's request). Keep it that way: the permission sweep (`tests/matrix-sweep.test.ts`, every new table and callable function must be listed), sync and access loss, closed signup, per-account isolation, local schema upgrades, one small test per new backend behaviour, and a handful of Playwright flows. Do not add layers of duplicate coverage. Never weaken or skip one of these to get green; removing a test needs the owner's say-so.
6. Change SPEC.md only when the owner asks for a behaviour change. If the spec is ambiguous, pick the safest reading, record it in PROGRESS.md under "Decisions", and continue.
7. Backend bugs found from the client: fix with a new migration plus tests, log under "Backend change" in PROGRESS.md. Keep `tests/` green. `TRACE.md` and `CLIENT-TRACE.md` are historical and not enforced.

## Gate
`npm run check` (root) must pass before every commit: backend typecheck, lint and tests, plus the `web/` typecheck, lint, tests and stale-types check. The Playwright flows run last, against the dev server only.
From the Mac host, `loop/check.sh` runs the gate natively against the local Supabase (starting OrbStack and Supabase if needed), with its own `node_modules` in Docker volumes; `loop/check.sh <command>` runs anything else there. Only the Android build needs the emulated x86-64 C4 image.

## Style
Small modules, one concern each; the LocalDb, sync engine, mutation layer and UI stay separate (see `docs/CLIENT-ARCH.md` once it exists). TS strict, no `any` outside generated files. Match surrounding code; no comment noise. Every new screen is mobile-first and keyboard-accessible.

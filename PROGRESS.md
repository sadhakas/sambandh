# Progress (client phase)

Backend history: `docs/PROGRESS-BACKEND.md` and `docs/PLAN-BACKEND.md` (T01–T29, all done). Read the backend file when you need the reasoning behind an API.

## Decisions
(append spec ambiguities and the reading chosen)
- C1-01: `types:gen` uses openapi-typescript v5 (v6+ dropped Swagger 2, which PostgREST serves) and the service-role key (dev tooling only, never shipped) because the anon role sees only `check_version`. shadcn was initialised by hand (components.json, `cn`, Button) since the CLI needs the registry.
- C1-02: browser storage uses sqlite-wasm's `opfs-sahpool` VFS (no COOP/COEP headers needed), one dedicated worker and one VFS directory (`.sambandh-<account>`) per open account so a purge removes exactly that account's files. SAH pool holds exclusive handles, so the same account cannot be open in two tabs at once (second open is expected to fail; not yet tested). Multi-tab coordination (Web Locks / leader tab) is deferred to the app shell (C2-01). In Vitest the memory driver keeps each named db alive for the driver's lifetime so close/reopen semantics match OPFS.

## Log
(append one short entry per iteration: task id, what changed, anything the next iteration must know)

- C1-01: scaffolded `web/` (Vite 8, React 19, TS strict, Tailwind 4, shadcn base, vite-plugin-pwa skeleton, Vitest, eslint, Playwright with one smoke spec run by `npm --prefix web run e2e`, not yet in the gate until C2). Env: `vite.config.ts` maps SUPABASE_* to VITE_*. Root `check` now also runs `npm --prefix web run check` (needs `npm run web:install` after a fresh clone). `web/src/db/types.gen.ts` committed; `npm run types:gen` regenerates it.
- C1-02: `web/src/db/local/`: `LocalDb` interface (exec, run, query, batch, transaction, close) and `LocalDbDriver` (open, destroy per account name), `Engine` (sync sqlite oo1 handler shared by worker and memory), `serialize` (mutex; transactions hold the lock, tx handle dies after), `memoryDriver` (Vitest), `opfsDriver` + `opfs.worker.ts` (browser), `migrate` (user_version, one transaction per step, refuses newer db). Foreign keys on. Shared contract suite `contract.ts` runs in Vitest (memory) and in Chromium at dev route `/dev/localdb` via `e2e/local-db.spec.ts` (also checks reload persistence and directory removal on destroy). Playwright still outside the gate; run `npm --prefix web run e2e`. Note: the /work mount is case-insensitive with stale stat caching; never create files differing only in case (e.g. `Foo.tsx` next to `foo.ts`).

# Progress (client phase)

Backend history: `docs/PROGRESS-BACKEND.md` and `docs/PLAN-BACKEND.md` (T01–T29, all done). Read the backend file when you need the reasoning behind an API.

## Decisions
(append spec ambiguities and the reading chosen)
- C1-01: `types:gen` uses openapi-typescript v5 (v6+ dropped Swagger 2, which PostgREST serves) and the service-role key (dev tooling only, never shipped) because the anon role sees only `check_version`. shadcn was initialised by hand (components.json, `cn`, Button) since the CLI needs the registry.

## Log
(append one short entry per iteration: task id, what changed, anything the next iteration must know)

- C1-01: scaffolded `web/` (Vite 8, React 19, TS strict, Tailwind 4, shadcn base, vite-plugin-pwa skeleton, Vitest, eslint, Playwright with one smoke spec run by `npm --prefix web run e2e`, not yet in the gate until C2). Env: `vite.config.ts` maps SUPABASE_* to VITE_*. Root `check` now also runs `npm --prefix web run check` (needs `npm run web:install` after a fresh clone). `web/src/db/types.gen.ts` committed; `npm run types:gen` regenerates it.

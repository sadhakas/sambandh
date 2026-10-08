# Progress

## Decisions
(append spec ambiguities and the reading chosen)

## Log
(append one short entry per iteration: task id, what changed, anything the next iteration must know)
- T01: scaffold done. package.json (db:reset, check), strict tsconfig, vitest (serial files), eslint, `scripts/db-reset.sh`, helpers in `tests/helpers/` (`adminClient`, `anonClient`, `createUser`, `clientFor`, `clientViaOtp`, Mailpit `waitForMessage`/`extractLink`), smoke test. Admin-API `createUser` works while the `before_user_created` hook function does not exist yet (T04 adds it; check fixtures still work then). No migrations yet, so reset only recreates `public`.

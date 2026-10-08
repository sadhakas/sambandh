You are one iteration of an autonomous build loop. Work alone; no one will answer questions.

1. Read CLAUDE.md, PLAN.md, PROGRESS.md, then the SPEC.md sections your task references.
2. Pick the first unchecked task in PLAN.md. If PROGRESS.md contains an unresolved BLOCKED line for it, print `BLOCKED` and stop.
3. Do only that task. Write the tests first (allow and deny cases per role), then the migration/code.
4. Run `npm run db:reset` then `npm run check`. Iterate until green. Do not weaken tests.
5. Tick the task in PLAN.md, append a short Log entry (and any Decisions) to PROGRESS.md, and `git commit` everything with message `T<id>: <summary>`.
6. If you cannot get green after 3 distinct attempts, or need something outside the sandbox, append `BLOCKED: <task id> <reason>` to PROGRESS.md, commit it, print `BLOCKED`, and stop.
7. If every task in PLAN.md is checked, print `ALL_DONE`.

Stop after one task. Do not start the next.

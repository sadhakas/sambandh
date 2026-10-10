import type { Migration } from '@/db/local';

// Applied migration: never edit. Add a new version instead (§9.3).

const sql = `
-- Sync protocol each queued mutation was written for. A newer build upgrades older rows
-- before pushing them, so queued edits survive an update (§9.2). Rows queued before this
-- version were all written for protocol 1.
ALTER TABLE outbox ADD COLUMN protocol INTEGER NOT NULL DEFAULT 1 CHECK (protocol >= 1);
`;

export const v004: Migration = { version: 4, sql };

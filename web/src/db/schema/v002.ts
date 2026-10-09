import type { Migration } from '@/db/local';

// Applied migration: never edit. Add a new version instead (§9.3).

const sql = `
-- Local effect of each queued mutation (JSON array of row effects), re-applied on rebase.
ALTER TABLE outbox ADD COLUMN effects TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(effects));

-- Which local rows each queued mutation touches. key is the JSON array of key values.
CREATE TABLE outbox_rows (
  mutation_id TEXT NOT NULL REFERENCES outbox (id) ON DELETE CASCADE,
  tbl TEXT NOT NULL,
  key TEXT NOT NULL,
  PRIMARY KEY (mutation_id, tbl, key)
);
CREATE INDEX outbox_rows_row ON outbox_rows (tbl, key);

-- Last server state of every row a queued mutation touches (row NULL = absent on the server).
-- The visible row is this base with the pending effects re-applied in outbox order.
CREATE TABLE outbox_base (
  tbl TEXT NOT NULL,
  key TEXT NOT NULL,
  row TEXT CHECK (row IS NULL OR json_valid(row)),
  PRIMARY KEY (tbl, key)
);
`;

export const v002: Migration = { version: 2, sql };

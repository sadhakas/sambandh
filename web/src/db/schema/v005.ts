import type { Migration } from '@/db/local';

// Applied migration: never edit. Add a new version instead (§9.3).

const sql = `
-- Members' emails name authors and assignees. Membership rows are re-read on every sync,
-- so rows stored before this version get their email on the next one.
ALTER TABLE org_members ADD COLUMN email TEXT NOT NULL DEFAULT '';
`;

export const v005: Migration = { version: 5, sql };

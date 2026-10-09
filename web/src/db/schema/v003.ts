import type { Migration } from '@/db/local';

// Applied migration: never edit. Add a new version instead (§9.3).
//
// Server-written columns become nullable locally, so a queued create shows at once without a
// fabricated value: NULL means "not yet confirmed by the server" (created and due times,
// owner). SQLite cannot drop NOT NULL in place, so these tables are rebuilt; rowids (rid) are
// copied, which keeps the search index valid. Triggers naming the rebuilt tables are dropped
// first and recreated after, since a rename is refused while a trigger names a missing table.

const bool = (col: string, def = '0') => `${col} INTEGER NOT NULL DEFAULT ${def} CHECK (${col} IN (0, 1))`;

const searchBody = (contact: string) => `
  INSERT INTO contact_search (rowid, org_id, body)
  SELECT c.rid, c.org_id, concat_ws(' ', c.full_name, c.address,
    (SELECT group_concat(value || ' ' || coalesce(normalised, ''), ' ') FROM contact_phones WHERE contact_id = c.id),
    (SELECT group_concat(value, ' ') FROM contact_emails WHERE contact_id = c.id),
    (SELECT group_concat(tag, ' ') FROM contact_tags WHERE contact_id = c.id))
  FROM contacts c WHERE c.id = ${contact};`;

const reindex = (contact: string) => `
  DELETE FROM contact_search WHERE rowid = (SELECT rid FROM contacts WHERE id = ${contact});
  ${searchBody(contact)}`;

const CHILDREN = ['contact_phones', 'contact_emails', 'contact_tags'];

const dropChildTriggers = CHILDREN.map(
  (t) => `DROP TRIGGER ${t}_search_ai; DROP TRIGGER ${t}_search_au; DROP TRIGGER ${t}_search_ad;`,
).join('\n');

const childTriggers = (table: string) => `
CREATE TRIGGER ${table}_search_ai AFTER INSERT ON ${table} BEGIN ${reindex('new.contact_id')} END;
CREATE TRIGGER ${table}_search_au AFTER UPDATE ON ${table} BEGIN
  ${reindex('old.contact_id')}
  ${reindex('new.contact_id')}
END;
CREATE TRIGGER ${table}_search_ad AFTER DELETE ON ${table} BEGIN ${reindex('old.contact_id')} END;`;

/** Replaces `table` by one created with `create` (named `<table>_v3`), copying `columns`. */
const rebuild = (table: string, columns: string, create: string, indexes: string) => `
${create}
INSERT INTO ${table}_v3 (${columns}) SELECT ${columns} FROM ${table};
DROP TABLE ${table};
ALTER TABLE ${table}_v3 RENAME TO ${table};
${indexes}`;

const sql = `
DROP TRIGGER contacts_search_ai;
DROP TRIGGER contacts_search_au;
DROP TRIGGER contacts_cascade_ad;
${dropChildTriggers}

${rebuild(
  'contacts',
  'rid, id, org_id, full_name, address, photo_path, level_id, source, source_ref, archived, archived_at, created_by, created_at, updated_at',
  `CREATE TABLE contacts_v3 (
  rid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  address TEXT NOT NULL,
  photo_path TEXT,
  level_id TEXT,
  source TEXT NOT NULL,
  source_ref TEXT,
  ${bool('archived')},
  archived_at TEXT,
  created_by TEXT,
  created_at TEXT,
  updated_at TEXT
);`,
  `CREATE INDEX contacts_org_name ON contacts (org_id, archived, full_name);
CREATE INDEX contacts_level ON contacts (org_id, level_id);`,
)}

${rebuild(
  'contact_pools',
  'contact_id, pool_id, org_id, added_by, added_at',
  `CREATE TABLE contact_pools_v3 (
  contact_id TEXT NOT NULL,
  pool_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  added_by TEXT,
  added_at TEXT,
  PRIMARY KEY (contact_id, pool_id)
);`,
  `CREATE INDEX contact_pools_pool ON contact_pools (pool_id);
CREATE INDEX contact_pools_org ON contact_pools (org_id);`,
)}

${rebuild(
  'contact_field_values',
  'contact_id, field_id, org_id, value, updated_at',
  `CREATE TABLE contact_field_values_v3 (
  contact_id TEXT NOT NULL,
  field_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT,
  PRIMARY KEY (contact_id, field_id)
);`,
  `CREATE INDEX contact_field_values_field ON contact_field_values (field_id);
CREATE INDEX contact_field_values_org ON contact_field_values (org_id);`,
)}

${rebuild(
  'timeline_entries',
  'id, org_id, contact_id, kind, event_type, data, body, call_outcome, author_id, created_at, occurred_at, occurred_at_changed, edited_at, deleted_at, deleted_by, bulk_operation_id',
  `CREATE TABLE timeline_entries_v3 (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  event_type TEXT,
  data TEXT NOT NULL CHECK (json_valid(data)),
  body TEXT NOT NULL,
  call_outcome TEXT,
  author_id TEXT,
  created_at TEXT,
  occurred_at TEXT NOT NULL,
  ${bool('occurred_at_changed')},
  edited_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  bulk_operation_id TEXT
);`,
  `CREATE INDEX timeline_contact ON timeline_entries (contact_id, occurred_at);
CREATE INDEX timeline_org ON timeline_entries (org_id);`,
)}

${rebuild(
  'reminders',
  'id, org_id, contact_id, title, due_date, due_time, visibility, owner_id, assignee_id, done, done_at, done_by, created_at, timezone, due_at',
  `CREATE TABLE reminders_v3 (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT NOT NULL,
  due_time TEXT,
  visibility TEXT NOT NULL,
  owner_id TEXT,
  assignee_id TEXT,
  ${bool('done')},
  done_at TEXT,
  done_by TEXT,
  created_at TEXT,
  timezone TEXT NOT NULL,
  due_at TEXT
);`,
  `CREATE INDEX reminders_contact ON reminders (contact_id);
CREATE INDEX reminders_due ON reminders (org_id, done, due_at);`,
)}

CREATE TRIGGER contacts_search_ai AFTER INSERT ON contacts BEGIN ${searchBody('new.id')} END;
CREATE TRIGGER contacts_search_au AFTER UPDATE ON contacts BEGIN
  DELETE FROM contact_search WHERE rowid = old.rid;
  ${searchBody('new.id')}
END;

CREATE TRIGGER contacts_cascade_ad AFTER DELETE ON contacts BEGIN
  DELETE FROM contact_search WHERE rowid = old.rid;
  DELETE FROM contact_pools WHERE contact_id = old.id;
  DELETE FROM contact_phones WHERE contact_id = old.id;
  DELETE FROM contact_emails WHERE contact_id = old.id;
  DELETE FROM contact_tags WHERE contact_id = old.id;
  DELETE FROM contact_field_values WHERE contact_id = old.id;
  DELETE FROM timeline_entries WHERE contact_id = old.id;
  DELETE FROM reminders WHERE contact_id = old.id;
END;

${CHILDREN.map(childTriggers).join('\n')}
`;

export const v003: Migration = { version: 3, sql };

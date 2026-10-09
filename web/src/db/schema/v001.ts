import type { Migration } from '@/db/local';

// Applied migration: never edit. Add a new version instead (§9.3).

const bool = (col: string, def = '0') => `${col} INTEGER NOT NULL DEFAULT ${def} CHECK (${col} IN (0, 1))`;

// Digits only, so "+91 98450-12345" and "919845012345" share trigram substrings.
const digits = (expr: string) =>
  `replace(replace(replace(replace(replace(replace(replace(coalesce(${expr}, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '+', ''), '.', ''), '/', '')`;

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

const childTriggers = (table: string) => `
CREATE TRIGGER ${table}_search_ai AFTER INSERT ON ${table} BEGIN ${reindex('new.contact_id')} END;
CREATE TRIGGER ${table}_search_au AFTER UPDATE ON ${table} BEGIN
  ${reindex('old.contact_id')}
  ${reindex('new.contact_id')}
END;
CREATE TRIGGER ${table}_search_ad AFTER DELETE ON ${table} BEGIN ${reindex('old.contact_id')} END;`;

const sql = `
CREATE TABLE orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  default_country TEXT
);

CREATE TABLE org_members (
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE former_members (
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  removed_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE pool_members (
  pool_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (pool_id, user_id)
);

CREATE TABLE pools (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  color TEXT NOT NULL,
  ${bool('archived')},
  created_at TEXT NOT NULL
);
CREATE INDEX pools_org ON pools (org_id);

-- This account's role per pool, from list_pools (implicit = org owner/admin, §2.3, §2.5).
CREATE TABLE my_pool_roles (
  pool_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  role TEXT NOT NULL,
  ${bool('implicit')}
);
CREATE INDEX my_pool_roles_org ON my_pool_roles (org_id);

CREATE TABLE levels (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX levels_org ON levels (org_id, position);

CREATE TABLE field_definitions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  ${bool('archived')},
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX field_definitions_org ON field_definitions (org_id, position);

CREATE TABLE field_options (
  id TEXT PRIMARY KEY,
  field_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  label TEXT NOT NULL,
  ${bool('archived')},
  position INTEGER NOT NULL
);
CREATE INDEX field_options_field ON field_options (field_id, position);
CREATE INDEX field_options_org ON field_options (org_id);

CREATE TABLE field_groups (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX field_groups_org ON field_groups (org_id);

CREATE TABLE field_group_members (
  group_id TEXT NOT NULL,
  field_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  PRIMARY KEY (group_id, field_id)
);
CREATE INDEX field_group_members_field ON field_group_members (field_id);
CREATE INDEX field_group_members_org ON field_group_members (org_id);

-- rid is local only: an explicit rowid keeps FTS rowids stable across VACUUM.
CREATE TABLE contacts (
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX contacts_org_name ON contacts (org_id, archived, full_name);
CREATE INDEX contacts_level ON contacts (org_id, level_id);

CREATE TABLE contact_pools (
  contact_id TEXT NOT NULL,
  pool_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  added_by TEXT,
  added_at TEXT NOT NULL,
  PRIMARY KEY (contact_id, pool_id)
);
CREATE INDEX contact_pools_pool ON contact_pools (pool_id);
CREATE INDEX contact_pools_org ON contact_pools (org_id);

CREATE TABLE contact_phones (
  rid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  contact_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  position INTEGER NOT NULL,
  normalised TEXT
);
CREATE INDEX contact_phones_contact ON contact_phones (contact_id, position);
CREATE INDEX contact_phones_normalised ON contact_phones (normalised);
CREATE INDEX contact_phones_org ON contact_phones (org_id);

CREATE TABLE contact_emails (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  position INTEGER NOT NULL,
  normalised TEXT
);
CREATE INDEX contact_emails_contact ON contact_emails (contact_id, position);
CREATE INDEX contact_emails_normalised ON contact_emails (normalised);
CREATE INDEX contact_emails_org ON contact_emails (org_id);

CREATE TABLE contact_tags (
  contact_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (contact_id, tag)
);
CREATE INDEX contact_tags_tag ON contact_tags (org_id, tag);

CREATE TABLE contact_field_values (
  contact_id TEXT NOT NULL,
  field_id TEXT NOT NULL,
  org_id TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (contact_id, field_id)
);
CREATE INDEX contact_field_values_field ON contact_field_values (field_id);
CREATE INDEX contact_field_values_org ON contact_field_values (org_id);

CREATE TABLE timeline_entries (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  event_type TEXT,
  data TEXT NOT NULL CHECK (json_valid(data)),
  body TEXT NOT NULL,
  call_outcome TEXT,
  author_id TEXT,
  created_at TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  ${bool('occurred_at_changed')},
  edited_at TEXT,
  deleted_at TEXT,
  deleted_by TEXT,
  bulk_operation_id TEXT
);
CREATE INDEX timeline_contact ON timeline_entries (contact_id, occurred_at);
CREATE INDEX timeline_org ON timeline_entries (org_id);

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT NOT NULL,
  due_time TEXT,
  visibility TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  assignee_id TEXT,
  ${bool('done')},
  done_at TEXT,
  done_by TEXT,
  created_at TEXT NOT NULL,
  timezone TEXT NOT NULL,
  due_at TEXT NOT NULL
);
CREATE INDEX reminders_contact ON reminders (contact_id);
CREATE INDEX reminders_due ON reminders (org_id, done, due_at);

CREATE TABLE match_marks (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  contact_a TEXT,
  contact_b TEXT,
  value TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX match_marks_a ON match_marks (contact_a);
CREATE INDEX match_marks_b ON match_marks (contact_b);
CREATE INDEX match_marks_value ON match_marks (value);

-- Pending mutations in push order (ord). id is the client mutation id sent to sync_push.
CREATE TABLE outbox (
  ord INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  type TEXT NOT NULL,
  args TEXT NOT NULL CHECK (json_valid(args)),
  contact_id TEXT,
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT
);
CREATE INDEX outbox_org ON outbox (org_id, ord);
CREATE INDEX outbox_contact ON outbox (contact_id);

-- One row per stream: 'org:<org_id>' for sync_pull, 'marks' for sync_pull_marks.
CREATE TABLE sync_cursor (
  stream TEXT PRIMARY KEY,
  cursor INTEGER NOT NULL DEFAULT 0 CHECK (cursor >= 0),
  updated_at TEXT
);

CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Search index: rowid = contacts.rid. Rebuilt per contact by the triggers below.
CREATE VIRTUAL TABLE contact_search USING fts5(
  org_id UNINDEXED,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);

-- Phone digit substrings: rowid = contact_phones.rid.
CREATE VIRTUAL TABLE phone_digits USING fts5(digits, tokenize = 'trigram');

CREATE TRIGGER contacts_search_ai AFTER INSERT ON contacts BEGIN ${searchBody('new.id')} END;
CREATE TRIGGER contacts_search_au AFTER UPDATE ON contacts BEGIN
  DELETE FROM contact_search WHERE rowid = old.rid;
  ${searchBody('new.id')}
END;

-- Children have no foreign keys (pull pages may deliver them before their contact), so a
-- contact delete (server delete, access_revoked purge, org wipe) removes them here.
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

CREATE TRIGGER field_groups_cascade_ad AFTER DELETE ON field_groups BEGIN
  DELETE FROM field_group_members WHERE group_id = old.id;
END;

${childTriggers('contact_phones')}
${childTriggers('contact_emails')}
${childTriggers('contact_tags')}

CREATE TRIGGER contact_phones_digits_ai AFTER INSERT ON contact_phones BEGIN
  INSERT INTO phone_digits (rowid, digits) VALUES (new.rid, ${digits('new.value')} || ' ' || ${digits('new.normalised')});
END;
CREATE TRIGGER contact_phones_digits_au AFTER UPDATE ON contact_phones BEGIN
  DELETE FROM phone_digits WHERE rowid = old.rid;
  INSERT INTO phone_digits (rowid, digits) VALUES (new.rid, ${digits('new.value')} || ' ' || ${digits('new.normalised')});
END;
CREATE TRIGGER contact_phones_digits_ad AFTER DELETE ON contact_phones BEGIN
  DELETE FROM phone_digits WHERE rowid = old.rid;
END;
`;

export const v001: Migration = { version: 1, sql };

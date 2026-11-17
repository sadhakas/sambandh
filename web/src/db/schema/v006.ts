import type { Migration } from '@/db/local';

// Applied migration: never edit. Add a new version instead (§9.3).

// 0.4.0 (SPEC v3): about line and assignee on contacts, phone parts, call channel, members' names.
// Rows stored before this version get the new values on the next sync, so the new columns are
// nullable here (the server's are not); search is rebuilt so it covers the about line (§3.6).

const searchBody = (where: string) => `
  INSERT INTO contact_search (rowid, org_id, body)
  SELECT c.rid, c.org_id, concat_ws(' ', c.full_name, c.about, c.address,
    (SELECT group_concat(value || ' ' || coalesce(normalised, ''), ' ') FROM contact_phones WHERE contact_id = c.id),
    (SELECT group_concat(value, ' ') FROM contact_emails WHERE contact_id = c.id),
    (SELECT group_concat(tag, ' ') FROM contact_tags WHERE contact_id = c.id))
  FROM contacts c ${where};`;

const reindex = (contact: string) => `
  DELETE FROM contact_search WHERE rowid = (SELECT rid FROM contacts WHERE id = ${contact});
  ${searchBody(`WHERE c.id = ${contact}`)}`;

const CHILDREN = ['contact_phones', 'contact_emails', 'contact_tags'];

const childTriggers = (table: string) => `
DROP TRIGGER ${table}_search_ai;
DROP TRIGGER ${table}_search_au;
DROP TRIGGER ${table}_search_ad;
CREATE TRIGGER ${table}_search_ai AFTER INSERT ON ${table} BEGIN ${reindex('new.contact_id')} END;
CREATE TRIGGER ${table}_search_au AFTER UPDATE ON ${table} BEGIN
  ${reindex('old.contact_id')}
  ${reindex('new.contact_id')}
END;
CREATE TRIGGER ${table}_search_ad AFTER DELETE ON ${table} BEGIN ${reindex('old.contact_id')} END;`;

const sql = `
ALTER TABLE contacts ADD COLUMN about TEXT;
ALTER TABLE contacts ADD COLUMN assignee_id TEXT;
CREATE INDEX contacts_assignee ON contacts (org_id, assignee_id);
ALTER TABLE contact_phones ADD COLUMN country_code TEXT;
ALTER TABLE contact_phones ADD COLUMN national_number TEXT;
ALTER TABLE timeline_entries ADD COLUMN call_channel TEXT;
ALTER TABLE org_members ADD COLUMN full_name TEXT;
ALTER TABLE former_members ADD COLUMN full_name TEXT;

DROP TRIGGER contacts_search_ai;
DROP TRIGGER contacts_search_au;
CREATE TRIGGER contacts_search_ai AFTER INSERT ON contacts BEGIN ${searchBody('WHERE c.id = new.id')} END;
CREATE TRIGGER contacts_search_au AFTER UPDATE ON contacts BEGIN
  DELETE FROM contact_search WHERE rowid = old.rid;
  ${searchBody('WHERE c.id = new.id')}
END;
${CHILDREN.map(childTriggers).join('\n')}

DELETE FROM contact_search;
${searchBody('')}
`;

export const v006: Migration = { version: 6, sql };

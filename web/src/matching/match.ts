import type { LocalDbOps } from '@/db/local';
import { normaliseEmail, normalisePhone } from './normalise';

export interface MatchOptions {
  /** Archived contacts are left out of matching unless asked. */
  includeArchived?: boolean;
}

export interface Match {
  id: string;
  /** Normalised phones and emails shared with the contact it matches. */
  on: string[];
}

export interface Channel {
  kind: 'phone' | 'email';
  contact_id: string;
  value: string;
  key: string | null;
}

type ChannelRow = {
  kind: 'phone' | 'email';
  rid: string;
  contact_id: string;
  value: string;
  normalised: string | null;
  country: string | null;
  position: number;
};

const ids = (values: Iterable<string>) => JSON.stringify([...values]);

/*
 * A synced row carries the server's normalised value; a row written locally has none until
 * it syncs, so it is normalised here exactly as the server will (same function, the org's
 * default country from the local orgs row).
 */
function withKey(r: ChannelRow): Channel {
  const key = r.normalised ?? (r.kind === 'phone' ? normalisePhone(r.value, r.country) : normaliseEmail(r.value));
  return { kind: r.kind, contact_id: r.contact_id, value: r.value, key };
}

const PHONES = `SELECT 'phone' AS kind, p.id AS rid, p.contact_id, p.value, p.normalised, o.default_country AS country, p.position
  FROM contact_phones p LEFT JOIN orgs o ON o.id = p.org_id`;
const EMAILS = `SELECT 'email' AS kind, e.id AS rid, e.contact_id, e.value, e.normalised, NULL AS country, e.position
  FROM contact_emails e`;

/** Phones and emails of the given contacts, in display order. */
export async function channelsOf(db: LocalDbOps, contactIds: readonly string[]): Promise<Channel[]> {
  const rows = await db.query<ChannelRow>(
    `SELECT * FROM (
       ${PHONES} WHERE p.contact_id IN (SELECT value FROM json_each(:ids))
       UNION ALL
       ${EMAILS} WHERE e.contact_id IN (SELECT value FROM json_each(:ids))
     ) ORDER BY kind DESC, contact_id, position, rid`,
    { ':ids': ids(contactIds) },
  );
  return rows.map(withKey);
}

/** Phones and emails anywhere in this account's db whose key is one of `keys`. */
async function holdersOf(db: LocalDbOps, keys: ReadonlySet<string>): Promise<Channel[]> {
  const emailKeys = [...keys].filter((k) => k.includes('@'));
  const phoneKeys = [...keys].filter((k) => !k.includes('@'));
  // An unsynced phone has no normalised value yet: its raw digits always contain the key's
  // national part (at least the last length-minus-3 digits), found through the trigram index.
  const unsynced = phoneKeys.length
    ? `UNION ${PHONES} WHERE p.normalised IS NULL AND p.rid IN (SELECT rowid FROM phone_digits WHERE phone_digits MATCH :suffixes)`
    : '';
  const rows = await db.query<ChannelRow>(
    `${PHONES} WHERE p.normalised IN (SELECT value FROM json_each(:phones))
     ${unsynced}
     UNION
     ${EMAILS} WHERE e.normalised IN (SELECT value FROM json_each(:emails)) OR e.normalised IS NULL`,
    {
      ':phones': ids(phoneKeys),
      ':emails': ids(emailKeys),
      ...(phoneKeys.length ? { ':suffixes': phoneKeys.map((k) => `"${k.slice(4)}"`).join(' OR ') } : {}),
    },
  );
  return rows.map(withKey).filter((c) => c.key !== null && keys.has(c.key));
}

/**
 * Contacts this account holds that share a normalised phone or email with each of `contactIds`
 * (§3.8). Matching is direct, not transitive: two contacts that each match a third are not
 * linked to each other through it. "Ignore for matching" values and "not the same person"
 * pairs from this account's marks are honoured. Everything comes from the account's own local
 * db, so it never crosses accounts.
 */
export async function findMatches(
  db: LocalDbOps,
  contactIds: readonly string[],
  opts: MatchOptions = {},
): Promise<Map<string, Match[]>> {
  const out = new Map<string, Match[]>(contactIds.map((id) => [id, []]));
  const ignored = new Set(
    (await db.query<{ value: string }>("SELECT value FROM match_marks WHERE kind = 'ignore_value'")).map((m) => m.value),
  );
  const keysOf = new Map<string, Set<string>>();
  for (const c of await channelsOf(db, contactIds)) {
    if (c.key === null || ignored.has(c.key)) continue;
    keysOf.set(c.contact_id, (keysOf.get(c.contact_id) ?? new Set()).add(c.key));
  }
  const allKeys = new Set([...keysOf.values()].flatMap((s) => [...s]));
  if (allKeys.size === 0) return out;

  const holders = new Map<string, Set<string>>();
  for (const c of await holdersOf(db, allKeys)) holders.set(c.key!, (holders.get(c.key!) ?? new Set()).add(c.contact_id));
  const candidates = new Set([...holders.values()].flatMap((s) => [...s]));
  const usable = new Set(
    (
      await db.query<{ id: string }>(
        'SELECT id FROM contacts WHERE id IN (SELECT value FROM json_each(:ids)) AND (:archived OR archived = 0)',
        { ':ids': ids(candidates), ':archived': opts.includeArchived ? 1 : 0 },
      )
    ).map((c) => c.id),
  );
  const apart = new Set(
    (
      await db.query<{ a: string; b: string }>(
        `SELECT contact_a AS a, contact_b AS b FROM match_marks WHERE kind = 'not_same_person'
         AND (contact_a IN (SELECT value FROM json_each(:ids)) OR contact_b IN (SELECT value FROM json_each(:ids)))`,
        { ':ids': ids(contactIds) },
      )
    ).flatMap((m) => [`${m.a}|${m.b}`, `${m.b}|${m.a}`]),
  );

  for (const id of contactIds) {
    const on = new Map<string, string[]>();
    for (const key of keysOf.get(id) ?? []) {
      for (const other of holders.get(key) ?? []) {
        if (other === id || !usable.has(other) || apart.has(`${id}|${other}`)) continue;
        on.set(other, [...(on.get(other) ?? []), key]);
      }
    }
    out.set(
      id,
      [...on].sort(([a], [b]) => a.localeCompare(b)).map(([other, keys]) => ({ id: other, on: keys.sort() })),
    );
  }
  return out;
}

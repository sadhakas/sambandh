import type { LocalDbOps } from '@/db/local';

export type SearchOptions = {
  text: string;
  /** null searches every org of this account ("All orgs", §3.8); never other accounts. */
  orgId: string | null;
  includeArchived?: boolean;
  limit?: number;
};

export type SearchHit = { id: string; org_id: string; full_name: string };

const TOKEN = /[\p{L}\p{N}]+/gu;

/** FTS5 query: every word must match as a prefix. Null when there is nothing to search. */
export function matchQuery(text: string): string | null {
  const tokens = text.match(TOKEN);
  return tokens ? tokens.map((t) => `"${t}"*`).join(' ') : null;
}

/** Trigram query over phone digits, when the input is phone-like with at least 3 digits. */
export function phoneQuery(text: string): string | null {
  if (!/^[\d\s+().\-/]+$/.test(text)) return null;
  const d = text.replace(/\D/g, '');
  return d.length >= 3 ? `"${d}"` : null;
}

const TEXT_HITS = 'SELECT rowid AS rid, rank AS score FROM contact_search WHERE contact_search MATCH :match';
// Digit matches rank ahead of word matches.
const PHONE_HITS = `SELECT c.rid, -1e9 AS score FROM phone_digits d
  JOIN contact_phones p ON p.rid = d.rowid
  JOIN contacts c ON c.id = p.contact_id
  WHERE phone_digits MATCH :phone`;

/** Local full-text search over name, address, phones, emails and tags (§3.6, §8.1). */
export async function searchContacts(db: LocalDbOps, opts: SearchOptions): Promise<SearchHit[]> {
  const match = matchQuery(opts.text);
  const phone = phoneQuery(opts.text);
  const hits = [match && TEXT_HITS, phone && PHONE_HITS].filter(Boolean).join(' UNION ALL ');
  if (!hits) return [];
  return db.query<SearchHit>(
    `SELECT c.id, c.org_id, c.full_name
     FROM (SELECT rid, min(score) AS score FROM (${hits}) GROUP BY rid) h
     JOIN contacts c ON c.rid = h.rid
     WHERE (:org IS NULL OR c.org_id = :org) AND (:archived OR c.archived = 0)
     ORDER BY h.score, c.full_name
     LIMIT :limit`,
    {
      ...(match ? { ':match': match } : {}),
      ...(phone ? { ':phone': phone } : {}),
      ':org': opts.orgId,
      ':archived': opts.includeArchived ? 1 : 0,
      ':limit': opts.limit ?? 50,
    },
  );
}

import type { LocalDbOps } from '@/db/local';
import { searchContacts } from '@/db/schema';
import { channelsOf, findMatches, type Match, type MatchOptions } from './match';

/** A contact as shown in the unified view, labelled with the org and pools holding it. */
export interface MatchSource {
  id: string;
  orgId: string;
  orgName: string;
  fullName: string;
  address: string;
  archived: boolean;
  pools: { id: string; name: string }[];
}

/** One value of the unified view; `from` is null for the opened contact's own values. */
export interface UnifiedValue {
  value: string;
  key: string | null;
  from: MatchSource | null;
}

export interface UnifiedContact {
  contact: MatchSource;
  matches: { contact: MatchSource; on: string[] }[];
  names: UnifiedValue[];
  addresses: UnifiedValue[];
  phones: UnifiedValue[];
  emails: UnifiedValue[];
}

export interface UnifiedOptions extends MatchOptions {
  /** The pool the contact was opened from: its matches come first. */
  poolId?: string;
}

const ids = (values: Iterable<string>) => JSON.stringify([...values]);

export async function sourcesOf(db: LocalDbOps, contactIds: readonly string[]): Promise<Map<string, MatchSource>> {
  const rows = await db.query<{
    id: string;
    org_id: string;
    org_name: string;
    full_name: string;
    address: string;
    archived: number;
  }>(
    `SELECT c.id, c.org_id, coalesce(o.name, '') AS org_name, c.full_name, c.address, c.archived
     FROM contacts c LEFT JOIN orgs o ON o.id = c.org_id WHERE c.id IN (SELECT value FROM json_each(:ids))`,
    { ':ids': ids(contactIds) },
  );
  const pools = await db.query<{ contact_id: string; id: string; name: string }>(
    `SELECT cp.contact_id, p.id, p.name FROM contact_pools cp JOIN pools p ON p.id = cp.pool_id
     WHERE cp.contact_id IN (SELECT value FROM json_each(:ids)) ORDER BY p.name, p.id`,
    { ':ids': ids(contactIds) },
  );
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        orgId: r.org_id,
        orgName: r.org_name,
        fullName: r.full_name,
        address: r.address,
        archived: r.archived === 1,
        pools: pools.filter((p) => p.contact_id === r.id).map((p) => ({ id: p.id, name: p.name })),
      },
    ]),
  );
}

/** Same pool first, then the same org, then other orgs by name (§3.8). */
function byContext(anchor: MatchSource, poolId?: string) {
  const rank = (s: MatchSource) =>
    poolId !== undefined && s.pools.some((p) => p.id === poolId) ? 0 : s.orgId === anchor.orgId ? 1 : 2;
  return (a: MatchSource, b: MatchSource) =>
    rank(a) - rank(b) ||
    a.orgName.localeCompare(b.orgName) ||
    a.fullName.localeCompare(b.fullName) ||
    a.id.localeCompare(b.id);
}

/** Own values first; then values of the matches that differ from everything listed so far. */
function merge(own: { value: string; key: string | null }[], others: { value: string; key: string | null; from: MatchSource }[]) {
  const id = (v: { value: string; key: string | null }) => v.key ?? `raw:${v.value.trim()}`;
  const out: UnifiedValue[] = own.map((v) => ({ ...v, from: null }));
  const seen = new Set(out.map(id));
  for (const v of others) {
    if (seen.has(id(v))) continue;
    seen.add(id(v));
    out.push(v);
  }
  return out;
}

/**
 * The detail screen's unified view (§3.8): the opened contact plus every contact of this
 * account that matches it, across pools and orgs. Nothing is merged or overwritten: values
 * that differ are listed under the opened contact's own, labelled with their org and pools.
 * Null when this account does not hold the contact.
 */
export async function unifiedContact(
  db: LocalDbOps,
  contactId: string,
  opts: UnifiedOptions = {},
): Promise<UnifiedContact | null> {
  const matches: Match[] = (await findMatches(db, [contactId], opts)).get(contactId) ?? [];
  const sources = await sourcesOf(db, [contactId, ...matches.map((m) => m.id)]);
  const contact = sources.get(contactId);
  if (!contact) return null;
  const ordered = matches
    .map((m) => ({ contact: sources.get(m.id)!, on: m.on }))
    .filter((m) => m.contact)
    .sort((a, b) => byContext(contact, opts.poolId)(a.contact, b.contact));
  const others = ordered.map((m) => m.contact);
  const channels = await channelsOf(db, [contactId, ...others.map((o) => o.id)]);
  const values = (kind: 'phone' | 'email') => {
    const of = (id: string) => channels.filter((c) => c.kind === kind && c.contact_id === id);
    return merge(
      of(contactId),
      others.flatMap((o) => of(o.id).map((c) => ({ value: c.value, key: c.key, from: o }))),
    );
  };
  const text = (pick: (s: MatchSource) => string) => {
    const has = (s: MatchSource) => pick(s).trim() !== '';
    return merge(
      has(contact) ? [{ value: pick(contact), key: null }] : [],
      others.filter(has).map((o) => ({ value: pick(o), key: null, from: o })),
    );
  };
  return {
    contact,
    matches: ordered,
    names: text((s) => s.fullName),
    addresses: text((s) => s.address),
    phones: values('phone'),
    emails: values('email'),
  };
}

export interface AllOrgsSearch extends MatchOptions {
  text: string;
  limit?: number;
}

export interface UnifiedHit {
  contact: MatchSource;
  matches: MatchSource[];
}

/**
 * "All orgs" search (§3.8): local search over every org of this account, with matching
 * contacts shown as one entry. Each contact appears once: a hit already shown as another
 * entry's match is not repeated.
 */
export async function searchAllOrgs(db: LocalDbOps, opts: AllOrgsSearch): Promise<UnifiedHit[]> {
  const hits = await searchContacts(db, {
    text: opts.text,
    orgId: null,
    includeArchived: opts.includeArchived,
    limit: opts.limit,
  });
  const matches = await findMatches(
    db,
    hits.map((h) => h.id),
    opts,
  );
  const shown = new Set<string>();
  const groups: { lead: string; members: string[] }[] = [];
  for (const h of hits) {
    if (shown.has(h.id)) continue;
    shown.add(h.id);
    const members = (matches.get(h.id) ?? []).map((m) => m.id).filter((id) => !shown.has(id));
    for (const id of members) shown.add(id);
    groups.push({ lead: h.id, members });
  }
  const sources = await sourcesOf(db, [...shown]);
  return groups.map((g) => {
    const contact = sources.get(g.lead)!;
    const members = g.members.map((id) => sources.get(id)!).sort(byContext(contact));
    return { contact, matches: members };
  });
}

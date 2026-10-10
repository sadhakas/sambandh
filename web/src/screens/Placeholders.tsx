import { useCallback, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope } from '@/shell';

function Screen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mx-auto max-w-3xl p-4">
      <h1 className="text-lg font-semibold">{title}</h1>
      <div className="mt-2 text-sm text-neutral-600">{children}</div>
    </section>
  );
}

function useCount(sql: string, orgId: string | null, poolId: string | null): number | undefined {
  const query = useCallback(
    (db: LocalDb) =>
      orgId ? db.query<{ n: number }>(sql, [orgId, poolId, poolId]).then((r) => r[0]?.n ?? 0) : Promise.resolve(0),
    [sql, orgId, poolId],
  );
  return useLocalQuery(query).data;
}

const IN_POOL = 'AND (? IS NULL OR EXISTS (SELECT 1 FROM contact_pools cp WHERE cp.contact_id = c.id AND cp.pool_id = ?))';

/** Replaced by the contact detail screen (C2-05). */
export function ContactDetailScreen() {
  const { contactId = '' } = useParams();
  const query = useCallback(
    (db: LocalDb) => db.query<{ full_name: string }>('SELECT full_name FROM contacts WHERE id = ?', [contactId]),
    [contactId],
  );
  const { data } = useLocalQuery(query);
  return (
    <Screen title={data?.[0]?.full_name ?? 'Contact'}>
      {data !== undefined && data.length === 0 && <p>This contact is not on this device.</p>}
      <Link to="/contacts" className="underline">
        Back to contacts
      </Link>
    </Screen>
  );
}

/** Replaced by the reminder views (C2-08). */
export function RemindersScreen() {
  const { org, pool } = useScope();
  const n = useCount(
    `SELECT count(*) AS n FROM reminders r JOIN contacts c ON c.id = r.contact_id WHERE r.org_id = ? AND r.done = 0 ${IN_POOL}`,
    org?.id ?? null,
    pool?.id ?? null,
  );
  return <Screen title="Reminders">{n === undefined ? 'Loading…' : `${n} open ${n === 1 ? 'reminder' : 'reminders'}`}</Screen>;
}

/** Replaced by the level board (C2-09). */
export function LevelsScreen() {
  const { org } = useScope();
  const orgId = org?.id ?? null;
  const query = useCallback(
    (db: LocalDb) => db.query<{ id: string; name: string }>('SELECT id, name FROM levels WHERE org_id = ? ORDER BY position', [orgId]),
    [orgId],
  );
  const { data } = useLocalQuery(query);
  return (
    <Screen title="Levels">
      {data === undefined ? 'Loading…' : data.length === 0 ? 'No levels yet' : (
        <ul className="list-disc pl-5">
          {data.map((l) => (
            <li key={l.id}>{l.name}</li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

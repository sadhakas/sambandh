import { useCallback, type ReactNode } from 'react';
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

import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { loadPools } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Badge, Field, OfflineNote, fieldClass } from './parts';
import { useAdminAction, useOnline } from './useAdminAction';

export const DEFAULT_POOL_COLOR = '#64748b';

/** Pools of the org (§2.1): org owners and admins see and create every pool, pool admins see theirs. */
export function PoolsTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadPools(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  const [adding, setAdding] = useState(false);
  if (!org || !data) return <LoadingState className="px-0">Loading pools…</LoadingState>;

  return (
    <div className="flex flex-col gap-3">
      {!online && <OfflineNote>You are offline. Pool changes need a connection.</OfflineNote>}
      {data.manageAll &&
        (adding ? (
          <NewPoolForm orgId={org.id} online={online} onDone={() => setAdding(false)} />
        ) : (
          <div>
            <Button size="sm" onClick={() => setAdding(true)}>
              New pool
            </Button>
          </div>
        ))}
      {data.pools.length === 0 ? (
        <BlankState className="px-0" blank={{ kind: 'empty', title: 'No pools yet', hint: 'Create a pool to start adding contacts.' }} />
      ) : (
        <ul aria-label="Pools" className="divide-y divide-border rounded-md border border-border">
          {data.pools.map((p) => (
            <li key={p.id}>
              <Link
                to={p.id}
                className="flex items-start gap-3 p-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
              >
                <span aria-hidden className="mt-1 size-3 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium">{p.name}</span>
                    {p.archived && <Badge>archived</Badge>}
                  </span>
                  {p.description && <span className="break-words text-sm text-neutral-600">{p.description}</span>}
                  <span className="text-xs text-neutral-600">
                    {p.members === 1 ? '1 member' : `${p.members} members`}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewPoolForm({ orgId, online, onDone }: { orgId: string; online: boolean; onDone: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(DEFAULT_POOL_COLOR);
  // One id per form, so a retried create after a lost answer makes no second pool.
  const [id] = useState(() => crypto.randomUUID());
  const { busy, run } = useAdminAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      'Creating the pool',
      (api) => api.createPool({ id, orgId, name, description: description.trim(), color }),
      `Pool ${name.trim()} created.`,
    );
    if (ok) onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New pool" className="flex flex-col gap-3 rounded-md border border-border p-3">
      <PoolFields name={name} description={description} color={color} onName={setName} onDescription={setDescription} onColor={setColor} />
      <div className="flex gap-2">
        <Button type="submit" disabled={!online || busy || !name.trim()}>
          Create pool
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function PoolFields(p: {
  name: string;
  description: string;
  color: string;
  onName: (v: string) => void;
  onDescription: (v: string) => void;
  onColor: (v: string) => void;
}) {
  return (
    <>
      <Field label="Name">
        {(id) => <input id={id} className={fieldClass} value={p.name} onChange={(e) => p.onName(e.target.value)} required autoFocus />}
      </Field>
      <Field label="Description">
        {(id) => <input id={id} className={fieldClass} value={p.description} onChange={(e) => p.onDescription(e.target.value)} />}
      </Field>
      <Field label="Colour">
        {(id) => (
          <input
            id={id}
            type="color"
            className="h-10 w-16 rounded-md border border-border bg-background p-1"
            value={p.color}
            onChange={(e) => p.onColor(e.target.value)}
          />
        )}
      </Field>
    </>
  );
}

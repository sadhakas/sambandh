import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { loadPools } from '@/admin';
import { Boxes, ChevronRight, Plus } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/input';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { PoolMark, rowClass, rowLink, rowText, rowTitle, TableHead } from './layout';
import { Badge, Field, OfflineNote } from './parts';
import { useAdminAction, useOnline } from './useAdminAction';

export const DEFAULT_POOL_COLOR = '#64748b';

const COLS = 'lg:grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1.3fr)_6.5rem_1rem]';
/** The colour picker drawn as a swatch the height of the boxes beside it. */
const swatchClass =
  'h-11 shrink-0 cursor-pointer rounded-xl border border-border-strong/80 bg-card p-1 shadow-xs transition-colors hover:border-border-strong focus-visible:outline-2 mouse:h-9';

/** Pools of the org (§2.1): org owners and admins see and create every pool, pool admins see theirs. */
export function PoolsTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadPools(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (!org || !data) return <LoadingState>Loading pools…</LoadingState>;

  return (
    <>
      {!online && <OfflineNote>You are offline. Pool changes need a connection.</OfflineNote>}
      {data.manageAll && <NewPoolForm orgId={org.id} online={online} />}
      <Card className="overflow-hidden">
        {data.pools.length === 0 ? (
          <BlankState icon={Boxes} blank={{ kind: 'empty', title: 'No pools yet', hint: 'Create a pool to start adding contacts.' }} />
        ) : (
          <>
            <TableHead cols={COLS}>
              <span className="col-span-2">Pool</span>
              <span>Description</span>
              <span className="text-right">Members</span>
            </TableHead>
            <ul aria-label="Pools" className="divide-y divide-border">
              {data.pools.map((p) => (
                <li key={p.id}>
                  <Link to={p.id} className={cn(rowClass, rowLink, 'grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 lg:gap-x-4', COLS)}>
                    <PoolMark color={p.color} />
                    <span className="flex min-w-0 flex-col gap-0.5 lg:contents">
                      <span className="flex flex-wrap items-center gap-2 lg:col-start-2">
                        <span className={rowTitle}>{p.name}</span>
                        {p.archived && <Badge>archived</Badge>}
                      </span>
                      {p.description && <span className={cn(rowText, 'lg:col-start-3')}>{p.description}</span>}
                      <span className="text-[13px] text-muted-foreground tabular-nums lg:col-start-4 lg:text-right">
                        {p.members === 1 ? '1 member' : `${p.members} members`}
                      </span>
                    </span>
                    <ChevronRight aria-hidden className="size-4 text-subtle lg:col-start-5" />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}

/** Always open: a name and a colour make a pool; a description is optional. */
function NewPoolForm({ orgId, online }: { orgId: string; online: boolean }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(DEFAULT_POOL_COLOR);
  // One id per pool being made, so a retried create after a lost answer makes no second pool.
  const [id, setId] = useState(() => crypto.randomUUID());
  const { busy, run } = useAdminAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      'Creating the pool',
      (api) => api.createPool({ id, orgId, name, description: description.trim(), color }),
      `Pool ${name.trim()} created.`,
    );
    if (ok) {
      setName('');
      setDescription('');
      setColor(DEFAULT_POOL_COLOR);
      setId(crypto.randomUUID());
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New pool" className="surface flex flex-col gap-3 p-3 md:p-4">
      <div className="flex flex-wrap gap-2">
        <input type="color" aria-label="Colour" className={cn(swatchClass, 'w-11 mouse:w-9')} value={color} onChange={(e) => setColor(e.target.value)} />
        <input
          aria-label="New pool name"
          placeholder="New pool, e.g. Parents"
          className={cn(inputClass, 'w-auto flex-1 basis-40')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <Button type="submit" loading={busy} disabled={!online || !name.trim()} className="max-sm:w-11 max-sm:px-0">
          <Plus aria-hidden className="size-4 max-sm:size-5" />
          <span className="max-sm:sr-only">Create</span>
        </Button>
      </div>
      {name.trim() && (
        <input
          aria-label="Description (optional)"
          placeholder="Description (optional)"
          className={cn('rise-in', inputClass)}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      )}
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
        {(id) => <input id={id} className={inputClass} value={p.name} onChange={(e) => p.onName(e.target.value)} required autoFocus />}
      </Field>
      <Field label="Description">{(id) => <input id={id} className={inputClass} value={p.description} onChange={(e) => p.onDescription(e.target.value)} />}</Field>
      <Field label="Colour">
        {(id) => <input id={id} type="color" className={cn(swatchClass, 'w-16')} value={p.color} onChange={(e) => p.onColor(e.target.value)} />}
      </Field>
    </>
  );
}

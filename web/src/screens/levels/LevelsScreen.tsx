import { useCallback, useDeferredValue, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Input } from '@/components/ui/input';
import { loadLevelContacts } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { contactsBlank, noPoolsBlank, scopeAccess } from '@/runtime';
import { NoOrgState, useDownload, useLocalQuery, useScope } from '@/shell';
import { LevelBoard } from './LevelBoard';
import { LevelList } from './LevelList';

type View = 'board' | 'list';

const VIEWS: { value: View; label: string }[] = [
  { value: 'board', label: 'Board' },
  { value: 'list', label: 'List' },
];

const tab =
  'inline-flex h-9 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2';

/** §6.6: the current org's contacts grouped by level, as a board or a list, following the header's pool. */
export function LevelsScreen() {
  const { org, pool } = useScope();
  const orgId = org?.id ?? null;
  const poolId = pool?.id ?? null;
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'list' ? 'list' : 'board';
  const q = params.get('q') ?? '';

  // Search text is typed into local state; the address follows, the query lags behind typing.
  const [text, setText] = useState(q);
  useEffect(() => {
    if (text === q) return;
    setParams(
      () => {
        // The live address, not this render's params: a view change may already be in the address but not yet rendered.
        const next = new URLSearchParams(window.location.search);
        if (text) next.set('q', text);
        else next.delete('q');
        return next;
      },
      { replace: true },
    );
  }, [text, q, setParams]);
  const search = useDeferredValue(q);

  const query = useCallback(
    (db: LocalDb) => (orgId ? loadLevelContacts(db, { orgId, poolId }, search) : Promise.resolve(null)),
    [orgId, poolId, search],
  );
  const { data } = useLocalQuery(query);
  const access = scopeAccess(org, pool);
  const { downloading } = useDownload();
  const noPools = noPoolsBlank(access);
  const href = (v: View) => `?${new URLSearchParams({ ...(v === 'list' && { view: v }), ...(q && { q }) })}`;

  if (!org)
    return (
      <section className="mx-auto max-w-3xl" aria-labelledby="levels-title">
        <h1 id="levels-title" className="px-4 pt-4 text-lg font-semibold">
          Levels
        </h1>
        <NoOrgState />
      </section>
    );

  return (
    <section className={cn('mx-auto', view === 'board' ? 'max-w-7xl' : 'max-w-3xl')} aria-labelledby="levels-title">
      <div className="flex flex-col gap-3 p-4 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 id="levels-title" className="text-lg font-semibold">
            Levels
          </h1>
          <nav aria-label="Level views" className="flex gap-1">
            {VIEWS.map((v) => (
              <Link
                key={v.value}
                to={href(v.value)}
                replace
                aria-current={view === v.value ? 'page' : undefined}
                className={cn(tab, view === v.value ? 'bg-primary text-primary-foreground' : 'border border-border hover:bg-muted')}
              >
                {v.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="relative max-w-md">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search contacts"
            placeholder="Search name, phone, email, tag"
            className="pl-9"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {data && !noPools && data.levels.length === 0 && (
          <p className="text-sm text-muted-foreground">This organisation has no levels yet. Org admins add them.</p>
        )}
      </div>
      {!org ? (
        <NoOrgState />
      ) : !data ? (
        <LoadingState>Loading levels…</LoadingState>
      ) : noPools ? (
        <BlankState blank={noPools} />
      ) : data.contacts.length === 0 && view === 'list' ? (
        <BlankState blank={contactsBlank(access, { narrowed: Boolean(q.trim()), downloading, poolChosen: pool !== null })} />
      ) : view === 'board' ? (
        <LevelBoard data={data} text={q} />
      ) : (
        <LevelList data={data} />
      )}
    </section>
  );
}

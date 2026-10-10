import { useCallback, useDeferredValue, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { loadLevelContacts } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useScope } from '@/shell';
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
      (p) => {
        const next = new URLSearchParams(p);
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
  const href = (v: View) => `?${new URLSearchParams({ ...(v === 'list' && { view: v }), ...(q && { q }) })}`;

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
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-500" />
          <Input
            type="search"
            aria-label="Search contacts"
            placeholder="Search name, phone, email, tag"
            className="pl-9"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {data && data.levels.length === 0 && (
          <p className="text-sm text-neutral-600">This organisation has no levels yet. Org admins add them.</p>
        )}
      </div>
      {!org ? (
        <p className="p-4 text-sm text-neutral-600">No organisation yet.</p>
      ) : !data ? (
        <p role="status" className="p-4 text-sm text-neutral-600">
          Loading levels…
        </p>
      ) : data.contacts.length === 0 && view === 'list' ? (
        <p className="p-4 text-sm text-neutral-600">{q.trim() ? 'No contacts match.' : 'No contacts yet.'}</p>
      ) : view === 'board' ? (
        <LevelBoard data={data} text={q} />
      ) : (
        <LevelList data={data} />
      )}
    </section>
  );
}

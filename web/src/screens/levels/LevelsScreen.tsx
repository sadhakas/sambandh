import { useCallback, useDeferredValue, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Info, Layers, List, Search, SquareKanban, type LucideIcon } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Input } from '@/components/ui/input';
import { loadLevelContacts } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { contactsBlank, noPoolsBlank, scopeAccess } from '@/runtime';
import { NoOrgState, useDownload, useLocalQuery, useScope, PageHeader } from '@/shell';
import { LevelBoard } from './LevelBoard';
import { LevelList } from './LevelList';

type View = 'board' | 'list';

const VIEWS: { value: View; label: string; icon: LucideIcon }[] = [
  { value: 'board', label: 'Board', icon: SquareKanban },
  { value: 'list', label: 'List', icon: List },
];

/** The board fills what the shell leaves of the window, so every lane scrolls under its own name. */
const BOARD_HEIGHT =
  'h-[calc(100dvh-var(--header-h)-3.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1px)] md:h-[calc(100dvh-var(--header-h)-1px)]';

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
      <section aria-labelledby="levels-title">
        <PageHeader titleId="levels-title" title="Levels" />
        <NoOrgState />
      </section>
    );

  const board = view === 'board' && Boolean(data) && !noPools;
  return (
    <section className={cn('mx-auto flex w-full flex-col', board ? BOARD_HEIGHT : 'max-w-3xl')} aria-labelledby="levels-title">
      <PageHeader titleId="levels-title" title="Levels" />
      <div className="flex shrink-0 flex-col gap-3 px-4 pt-4 pb-3 md:px-8 md:pt-6 md:pb-4">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1 md:max-w-xs">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle mouse:left-2.5" />
            <Input
              type="search"
              aria-label="Search contacts"
              placeholder="Search name, phone, email, tag"
              className="pl-9 mouse:pl-8"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <nav aria-label="Level views" className="ml-auto flex shrink-0 rounded-xl bg-muted p-0.5">
            {VIEWS.map(({ value, label, icon: Icon }) => (
              <Link
                key={value}
                to={href(value)}
                replace
                aria-current={view === value ? 'page' : undefined}
                className={cn(
                  'inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-sm font-medium transition-[background-color,color,box-shadow] focus-visible:outline-2 sm:px-3 mouse:h-8 mouse:min-w-0 mouse:text-[13px]',
                  view === value ? 'bg-card text-foreground shadow-sm dark:bg-border-strong/60' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon aria-hidden className="size-[18px] mouse:size-4" />
                <span className="max-sm:sr-only">{label}</span>
              </Link>
            ))}
          </nav>
        </div>
        {data && !noPools && data.levels.length === 0 && (
          <p className="flex items-start gap-2 rounded-xl border border-info/25 bg-info-soft px-3 py-2.5 text-sm text-info-foreground">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            This organisation has no levels yet. Org admins add them.
          </p>
        )}
      </div>
      {!data ? (
        <LoadingState>Loading levels…</LoadingState>
      ) : noPools ? (
        <BlankState blank={noPools} icon={Layers} />
      ) : data.contacts.length === 0 && view === 'list' ? (
        <BlankState blank={contactsBlank(access, { narrowed: Boolean(q.trim()), downloading, poolChosen: pool !== null })} icon={Layers} />
      ) : view === 'board' ? (
        <LevelBoard data={data} text={q} />
      ) : (
        <div className="pb-4 md:px-8 md:pb-6">
          <LevelList data={data} />
        </div>
      )}
    </section>
  );
}

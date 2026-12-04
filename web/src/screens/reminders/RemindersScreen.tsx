import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BlankState, LoadingState } from '@/components/BlankState';
import { cn } from '@/lib/utils';
import type { LocalDb } from '@/db/local';
import { loadReminders, type ReminderView, type ReminderWho } from '@/reminders';
import { noPoolsBlank, scopeAccess } from '@/runtime';
import { NoOrgState, useLocalQuery, useScope, useSession } from '@/shell';
import { ReminderRow } from './ReminderRow';
import { useNow } from './useNow';

const VIEWS: { value: ReminderView; label: string; empty: string; hint: string }[] = [
  { value: 'due', label: 'Due', empty: 'Nothing due', hint: 'Add reminders from a contact.' },
  { value: 'overdue', label: 'Overdue', empty: 'Nothing overdue', hint: 'Reminders past their due time show here.' },
  { value: 'done', label: 'Done', empty: 'No completed reminders', hint: 'Reminders marked done show here.' },
];

const WHO: { value: ReminderWho; label: string }[] = [
  { value: 'mine', label: 'Mine' },
  { value: 'all', label: 'Everyone' },
];

const tab =
  'inline-flex h-9 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2';

function viewOf(v: string | null): ReminderView {
  return v === 'overdue' || v === 'done' ? v : 'due';
}

/** §6.5 views: due and overdue (and done) reminders of the current org and pool, mine or everyone's. */
export function RemindersScreen() {
  const { org, pool } = useScope();
  const { session } = useSession();
  const userId = session.accountId;
  const orgId = org?.id ?? null;
  const poolId = pool?.id ?? null;
  const [params] = useSearchParams();
  const view = viewOf(params.get('view'));
  const who: ReminderWho = params.get('who') === 'all' ? 'all' : 'mine';
  const now = useNow();
  const current = VIEWS.find((v) => v.value === view) ?? VIEWS[0]!;
  const query = useCallback(
    (db: LocalDb) => (orgId ? loadReminders(db, { userId, orgId, poolId, who, view, now }) : Promise.resolve(null)),
    [userId, orgId, poolId, who, view, now],
  );
  const { data } = useLocalQuery(query);
  const href = (v: ReminderView, w: ReminderWho) => `?${new URLSearchParams({ view: v, ...(w === 'all' && { who: w }) })}`;

  if (!org)
    return (
      <section className="mx-auto max-w-3xl" aria-labelledby="reminders-title">
        <h1 id="reminders-title" className="px-4 pt-4 text-lg font-semibold">
          Reminders
        </h1>
        <NoOrgState />
      </section>
    );

  return (
    <section className="mx-auto max-w-3xl" aria-labelledby="reminders-title">
      <div className="flex flex-col gap-3 p-4 pb-2">
        <h1 id="reminders-title" className="text-lg font-semibold">
          Reminders
        </h1>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav aria-label="Reminder views" className="flex gap-1">
            {VIEWS.map((v) => {
              const n = data?.counts[v.value];
              return (
                <Link
                  key={v.value}
                  to={href(v.value, who)}
                  replace
                  aria-current={view === v.value ? 'page' : undefined}
                  className={cn(tab, view === v.value ? 'bg-primary text-primary-foreground' : 'border border-border hover:bg-muted')}
                >
                  {v.label}
                  {v.value !== 'done' && n !== undefined && n > 0 && <span className="ml-1">({n})</span>}
                </Link>
              );
            })}
          </nav>
          <div role="group" aria-label="Whose reminders" className="flex gap-1">
            {WHO.map((w) => (
              <Link
                key={w.value}
                to={href(view, w.value)}
                replace
                aria-current={who === w.value ? 'true' : undefined}
                className={cn(tab, who === w.value ? 'bg-muted ring-1 ring-border' : 'text-muted-foreground hover:bg-muted')}
              >
                {w.label}
              </Link>
            ))}
          </div>
        </div>
      </div>
      <div className="px-4">
        {!org ? (
          <NoOrgState className="px-0" />
        ) : !data ? (
          <LoadingState className="px-0">Loading reminders…</LoadingState>
        ) : data.items.length === 0 ? (
          <BlankState blank={noPoolsBlank(scopeAccess(org, pool)) ?? { kind: 'empty', title: current.empty, hint: current.hint }} className="px-0" />
        ) : (
          <ul aria-label={`${current.label} reminders`}>
            {data.items.map((r) => (
              <ReminderRow key={r.id} item={r} now={now} showContact />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

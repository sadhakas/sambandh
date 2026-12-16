import { Fragment, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bell, CircleCheckBig, ListChecks, type LucideIcon } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Page } from '@/components/Page';
import { CountBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { LocalDb } from '@/db/local';
import { dueText, loadReminders, type ReminderItem, type ReminderView, type ReminderWho } from '@/reminders';
import { noPoolsBlank, scopeAccess } from '@/runtime';
import { NoOrgState, useLocalQuery, useScope, useSession, PageHeader } from '@/shell';
import { ReminderRow } from './ReminderRow';
import { useNow } from './useNow';

const VIEWS: { value: ReminderView; label: string; empty: string; hint: string; icon: LucideIcon }[] = [
  { value: 'due', label: 'Due', empty: 'Nothing due', hint: 'Add reminders from a contact.', icon: Bell },
  { value: 'overdue', label: 'Overdue', empty: 'Nothing overdue', hint: 'Reminders past their due time show here.', icon: CircleCheckBig },
  { value: 'done', label: 'Done', empty: 'No completed reminders', hint: 'Reminders marked done show here.', icon: ListChecks },
];

const WHO: { value: ReminderWho; label: string }[] = [
  { value: 'mine', label: 'Mine' },
  { value: 'all', label: 'Everyone' },
];

const track = 'flex rounded-xl bg-muted p-0.5';
const segment = (on: boolean) =>
  cn(
    'inline-flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-3.5 text-sm font-medium whitespace-nowrap transition-[background-color,color,box-shadow] focus-visible:outline-2 mouse:h-8 mouse:px-3 mouse:text-[13px]',
    on ? 'bg-card text-foreground shadow-sm dark:bg-border-strong/60' : 'text-muted-foreground hover:text-foreground',
  );

function viewOf(v: string | null): ReminderView {
  return v === 'overdue' || v === 'done' ? v : 'due';
}

interface DayGroup {
  day: string;
  items: ReminderItem[];
}

/** Runs of reminders due on the same day, each day named in the reminder's own zone. */
function byDay(items: readonly ReminderItem[], now: Date): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const item of items) {
    const day = dueText({ dueDate: item.dueDate, dueTime: null, timeZone: item.timeZone }, { now });
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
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
  const groups = useMemo(() => (data && view !== 'done' ? byDay(data.items, now) : []), [data, view, now]);
  const href = (v: ReminderView, w: ReminderWho) => `?${new URLSearchParams({ view: v, ...(w === 'all' && { who: w }) })}`;

  if (!org)
    return (
      <section aria-labelledby="reminders-title">
        <PageHeader titleId="reminders-title" title="Reminders" />
        <NoOrgState />
      </section>
    );

  return (
    <section aria-labelledby="reminders-title">
      <PageHeader titleId="reminders-title" title="Reminders" />
      <Page className="max-w-3xl gap-3 md:gap-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <nav aria-label="Reminder views" className={cn(track, 'sm:inline-flex')}>
            {VIEWS.map((v) => {
              const n = data?.counts[v.value];
              const counted = v.value !== 'done' && n !== undefined && n > 0;
              return (
                <Link key={v.value} to={href(v.value, who)} replace aria-current={view === v.value ? 'page' : undefined} className={cn(segment(view === v.value), 'flex-1 sm:flex-none')}>
                  {v.label}
                  {counted && (
                    <>
                      <CountBadge aria-hidden tone={v.value === 'overdue' ? 'danger' : 'neutral'} className={cn(v.value === 'due' && view === 'due' && 'bg-accent text-accent-foreground')}>
                        {n}
                      </CountBadge>
                      <span className="sr-only"> ({n})</span>
                    </>
                  )}
                </Link>
              );
            })}
          </nav>
          <div role="group" aria-label="Whose reminders" className={cn(track, 'self-start sm:self-auto')}>
            {WHO.map((w) => (
              <Link key={w.value} to={href(view, w.value)} replace aria-current={who === w.value ? 'true' : undefined} className={cn(segment(who === w.value), 'h-9 mouse:h-8')}>
                {w.label}
              </Link>
            ))}
          </div>
        </div>
        <Card className="overflow-hidden">
          {!data ? (
            <LoadingState>Loading reminders…</LoadingState>
          ) : data.items.length === 0 ? (
            <BlankState icon={current.icon} blank={noPoolsBlank(scopeAccess(org, pool)) ?? { kind: 'empty', title: current.empty, hint: current.hint }} />
          ) : (
            <ul aria-label={`${current.label} reminders`}>
              {view === 'done'
                ? data.items.map((r) => <ReminderRow key={r.id} item={r} now={now} showContact />)
                : groups.map((g) => (
                    <Fragment key={g.items[0]!.id}>
                      <li className="flex items-baseline gap-2 border-t border-border px-4 pt-3.5 pb-1 first:border-t-0 md:px-5 [&+li]:before:hidden">
                        <h2 className={cn('text-[13px] font-semibold tracking-normal', view === 'overdue' && 'text-danger-foreground')}>{g.day}</h2>
                        <span aria-hidden className="text-[13px] text-subtle tabular-nums">
                          {g.items.length}
                        </span>
                      </li>
                      {g.items.map((r) => (
                        <ReminderRow key={r.id} item={r} now={now} showContact grouped />
                      ))}
                    </Fragment>
                  ))}
            </ul>
          )}
        </Card>
      </Page>
    </section>
  );
}

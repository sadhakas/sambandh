import { useCallback, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Clock, CloudUpload, Globe, Lock, UserPlus, Users, type LucideIcon } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { selectClass } from '@/components/ui/input';
import { entryTimeText } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { assignReminder, deviceTimeZone, setReminderDone } from '@/mutations';
import { assigneeChoices, dayIn, dueText, type ReminderItem } from '@/reminders';
import { useLocalQuery, useSession } from '@/shell';
import { useAction } from '../useAction';

export { selectClass };

function AssignForm({ item, onDone }: { item: ReminderItem; onDone: () => void }) {
  const { session } = useSession();
  const id = useId();
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => assigneeChoices(db, item.contactId, userId), [item.contactId, userId]);
  const { data: choices } = useLocalQuery(query);
  const { busy, run } = useAction();
  const current = item.assigneeId && !choices?.some((c) => c.id === item.assigneeId) ? item.assigneeId : null;
  // Choosing a person assigns at once; there is nothing else to confirm.
  const assign = async (to: string) => {
    const name = choices?.find((c) => c.id === to)?.name;
    const ok = await run(
      'assign_reminder',
      (ctx) => assignReminder(ctx, item.id, to || null),
      to ? `Assigned to ${name ?? 'them'}` : 'Assigned to you',
      (ctx) => assignReminder(ctx, item.id, item.assigneeId),
    );
    if (ok) onDone();
  };
  return (
    <div className="pop-in mt-2.5 flex items-center gap-2 rounded-xl bg-muted/60 p-1.5 pl-3">
      <label htmlFor={id} className="shrink-0 text-sm font-medium mouse:text-[13px]">
        Assign to
      </label>
      <select
        id={id}
        className={cn(selectClass, 'min-w-0 flex-1 sm:max-w-56')}
        value={item.assigneeId ?? ''}
        disabled={busy || choices === undefined}
        onChange={(e) => void assign(e.target.value)}
        autoFocus
      >
        <option value="">Me</option>
        {current && <option value={current}>{item.assignee}</option>}
        {choices?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={onDone}>
        Cancel
      </Button>
    </div>
  );
}

function people(item: ReminderItem): string[] {
  return [
    item.owner !== 'You' && `From ${item.owner}`,
    item.assignee && `Assigned to ${item.assignee}`,
  ].filter((s): s is string => Boolean(s));
}

function DueChip({ tone, icon: Icon, children }: { tone: BadgeTone; icon: LucideIcon; children: string }) {
  return (
    <Badge tone={tone} className="h-6 tabular-nums mouse:h-5">
      <Icon aria-hidden className="size-3" />
      {children}
    </Badge>
  );
}

/**
 * One reminder (§6.5): done for owner and assignee, reassign for the owner. Under a day heading
 * (`grouped`) the row shows only its time; on its own it names the day too.
 */
export function ReminderRow({
  item,
  now,
  showContact = false,
  grouped = false,
}: {
  item: ReminderItem;
  now: Date;
  showContact?: boolean;
  grouped?: boolean;
}) {
  const id = useId();
  const [assigning, setAssigning] = useState(false);
  const { busy, run } = useAction();
  const due = dueText(item, { now, deviceZone: deviceTimeZone() });
  const full = item.overdue ? `Overdue · ${due}` : due;
  const day = dueText({ dueDate: item.dueDate, dueTime: null, timeZone: item.timeZone }, { now });
  // What the day heading does not already say: the time, and the zone when it is not this device's.
  const rest = due.startsWith(day) ? due.slice(day.length).replace(/^,?\s*/, '') : due;
  const zoneOnly = /^\(.*\)$/.test(rest);
  const tone: BadgeTone = item.done ? 'neutral' : item.overdue ? 'danger' : item.dueDate === dayIn(now, item.timeZone) ? 'primary' : 'neutral';
  const done = item.done
    ? item.doneBy && item.doneAt
      ? `Done by ${item.doneBy}, ${entryTimeText(item.doneAt)}`
      : 'Done'
    : null;
  const notes = [...people(item), done].filter((s): s is string => Boolean(s));
  return (
    <li
      className="group relative before:absolute before:top-0 before:right-0 before:left-[3.25rem] before:border-t before:border-border first:before:hidden md:before:left-[3.5rem] mouse:before:left-[2.875rem] md:mouse:before:left-[3.125rem]"
      data-overdue={item.overdue || undefined}
    >
      <div className="flex items-start gap-3 px-4 py-3 md:px-5 mouse:gap-2.5 mouse:py-2.5">
        {item.canDone ? (
          <label className="-m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center mouse:-m-1.5 mouse:size-8">
            <input
              id={`${id}-done`}
              type="checkbox"
              className="round size-6 mouse:size-5"
              aria-label={`Done: ${item.title}`}
              checked={item.done}
              disabled={busy}
              onChange={(e) => {
                const value = e.target.checked;
                void run(
                  'set_reminder_done',
                  (ctx) => setReminderDone(ctx, item.id, value),
                  value ? 'Marked done' : 'Reopened',
                  (ctx) => setReminderDone(ctx, item.id, !value),
                );
              }}
            />
          </label>
        ) : (
          <span aria-hidden className="size-6 shrink-0 mouse:size-5" />
        )}
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              'text-[15px] leading-6 font-medium break-words mouse:text-sm mouse:leading-5',
              item.done && 'text-muted-foreground line-through decoration-border-strong',
            )}
          >
            {item.title}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground mouse:text-[13px]">
            {grouped ? (
              <>
                <span className="sr-only">{full}</span>
                {rest && (
                  <span aria-hidden className="contents">
                    <DueChip tone={zoneOnly ? 'neutral' : tone} icon={zoneOnly ? Globe : Clock}>
                      {zoneOnly ? rest.slice(1, -1) : rest}
                    </DueChip>
                  </span>
                )}
              </>
            ) : (
              <DueChip tone={tone} icon={Calendar}>
                {full}
              </DueChip>
            )}
            {showContact && (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Link
                  to={`/contacts/${item.contactId}`}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded-md font-medium text-foreground/85 underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2"
                >
                  <Avatar name={item.contactName} className="size-5 text-[9px]" />
                  <span className="truncate">{item.contactName}</span>
                </Link>
                {item.contactArchived && <span className="shrink-0"> (archived)</span>}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              {item.visibility === 'shared' ? <Users aria-hidden className="size-3.5 text-subtle" /> : <Lock aria-hidden className="size-3.5 text-subtle" />}
              {item.visibility === 'shared' ? 'Shared' : 'Private'}
            </span>
            {notes.map((n) => (
              <span key={n}>{n}</span>
            ))}
            {item.pending && (
              <span className="inline-flex items-center gap-1">
                <CloudUpload aria-hidden className="size-3.5" />
                not synced yet
              </span>
            )}
          </div>
          {assigning && <AssignForm item={item} onDone={() => setAssigning(false)} />}
        </div>
        {item.canAssign && !item.done && !assigning && (
          <Button
            size="icon"
            variant="ghost"
            className="-my-2.5 -mr-2.5 text-muted-foreground mouse:-my-1.5 mouse:-mr-2 mouse:size-8 mouse:opacity-0 mouse:group-hover:opacity-100 mouse:focus-visible:opacity-100"
            onClick={() => setAssigning(true)}
            aria-label={`Assign: ${item.title}`}
            title="Assign"
          >
            <UserPlus aria-hidden className="size-[18px] mouse:size-4" />
          </Button>
        )}
      </div>
    </li>
  );
}

import { useCallback, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { entryTimeText } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { assignReminder, deviceTimeZone, setReminderDone } from '@/mutations';
import { assigneeChoices, dueText, type ReminderItem } from '@/reminders';
import { useLocalQuery, useSession } from '@/shell';
import { useAction } from '../useAction';

export const selectClass = 'h-9 min-w-0 max-w-full rounded-xl border border-border bg-card shadow-xs px-2 text-sm focus-visible:outline-2';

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
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-sm">
        Assign to
      </label>
      <select
        id={id}
        className={selectClass}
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
      <Button type="button" size="sm" variant="ghost" onClick={onDone}>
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

/** One reminder (§6.5): done for owner and assignee, reassign for the owner. */
export function ReminderRow({ item, now, showContact = false }: { item: ReminderItem; now: Date; showContact?: boolean }) {
  const id = useId();
  const [assigning, setAssigning] = useState(false);
  const { busy, run } = useAction();
  const due = dueText(item, { now, deviceZone: deviceTimeZone() });
  const done = item.done
    ? item.doneBy && item.doneAt
      ? `Done by ${item.doneBy}, ${entryTimeText(item.doneAt)}`
      : 'Done'
    : null;
  const meta = [item.visibility === 'shared' ? 'Shared' : 'Private', ...people(item), done, item.pending && 'not synced yet'].filter(
    (s): s is string => Boolean(s),
  );
  return (
    <li className="border-b border-border py-3 last:border-b-0" data-overdue={item.overdue || undefined}>
      <div className="flex items-start gap-3">
        {item.canDone ? (
          <input
            id={`${id}-done`}
            type="checkbox"
            className="mt-1 size-5 shrink-0"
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
        ) : (
          <span aria-hidden className="mt-1 size-5 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <p className={`break-words font-medium ${item.done ? 'text-muted-foreground line-through' : ''}`}>{item.title}</p>
          <p className="text-sm">
            <span className={item.overdue ? 'font-medium text-red-700 dark:text-red-300' : 'text-foreground/80'}>
              {item.overdue ? `Overdue · ${due}` : due}
            </span>
            {showContact && (
              <>
                {' · '}
                <Link to={`/contacts/${item.contactId}`} className="underline">
                  {item.contactName}
                </Link>
                {item.contactArchived && <span className="text-muted-foreground"> (archived)</span>}
              </>
            )}
          </p>
          <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            {meta.map((m) => (
              <span key={m} className={m === 'not synced yet' ? 'italic' : undefined}>
                {m}
              </span>
            ))}
          </p>
          {assigning && <AssignForm item={item} onDone={() => setAssigning(false)} />}
        </div>
        {item.canAssign && !item.done && !assigning && (
          <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => setAssigning(true)} aria-label={`Assign: ${item.title}`}>
            Assign
          </Button>
        )}
      </div>
    </li>
  );
}

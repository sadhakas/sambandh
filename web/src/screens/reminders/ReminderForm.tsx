import { useCallback, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { DayChips } from '@/components/DayChips';
import { Input, inputClass, selectClass } from '@/components/ui/input';
import { dayFromToday } from '@/lib/dates';
import { cn } from '@/lib/utils';
import type { LocalDb } from '@/db/local';
import { createReminder, deviceTimeZone } from '@/mutations';
import { assigneeChoices } from '@/reminders';
import { useLocalQuery, useSession } from '@/shell';
import { useAction } from '../useAction';

const labelClass = 'text-sm font-medium mouse:text-[13px]';

/**
 * New reminder on a contact (§6.5): title, date, optional time, in this device's IANA zone.
 * Shared and assigning others are offered to editors and admins only (UX; the database decides).
 */
export function ReminderForm({ contactId, canShare, onDone }: { contactId: string; canShare: boolean; onDone: () => void }) {
  const { session } = useSession();
  const id = useId();
  const userId = session.accountId;
  const query = useCallback(
    (db: LocalDb) => (canShare ? assigneeChoices(db, contactId, userId) : Promise.resolve([])),
    [canShare, contactId, userId],
  );
  const { data: choices } = useLocalQuery(query);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(() => dayFromToday(1));
  const [dueTime, setDueTime] = useState('');
  const [shared, setShared] = useState(false);
  const [assignee, setAssignee] = useState('');
  const { busy, run } = useAction();
  const zone = deviceTimeZone();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      'create_reminder',
      (ctx) =>
        createReminder(ctx, {
          contactId,
          title,
          dueDate,
          dueTime: dueTime || null,
          visibility: canShare && shared ? 'shared' : 'private',
          assigneeId: (canShare && assignee) || null,
        }),
      'Reminder added',
    );
    if (ok) onDone();
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label="New reminder"
      className="rise-in mx-4 mb-4 flex flex-col gap-3.5 rounded-xl border border-border bg-muted/40 p-3.5 md:mx-5 md:p-4"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className={labelClass}>
          Reminder
        </label>
        <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What to do" required autoFocus />
      </div>
      <div className="flex flex-col gap-1.5">
        <span aria-hidden className={labelClass}>
          Due
        </span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
          <DayChips label="Due" value={dueDate} onChange={setDueDate} />
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
            <label htmlFor={`${id}-date`} className="sr-only">
              Due date
            </label>
            <input
              id={`${id}-date`}
              type="date"
              title="Due date"
              className={cn(inputClass, 'min-w-0 flex-1 sm:w-auto sm:flex-none')}
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              required
            />
            <label htmlFor={`${id}-time`} className="sr-only">
              Time (optional)
            </label>
            <input
              id={`${id}-time`}
              type="time"
              title="Time (optional)"
              className={cn(inputClass, 'w-auto min-w-28 flex-none')}
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
            />
          </div>
        </div>
        <p className="text-[13px] text-muted-foreground mouse:text-xs">Time zone: {zone}</p>
      </div>
      {canShare && (
        <div className="flex flex-col gap-3 border-t border-border pt-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm mouse:text-[13px]">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Shared with everyone who can see this contact
          </label>
          <div className="flex items-center gap-2">
            <label htmlFor={`${id}-assignee`} className="shrink-0 text-sm mouse:text-[13px]">
              Assign to
            </label>
            <select
              id={`${id}-assignee`}
              className={cn(selectClass, 'min-w-0 flex-1 sm:flex-none')}
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
            >
              <option value="">Me</option>
              {choices?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={busy} disabled={!title.trim() || !dueDate}>
          Add reminder
        </Button>
      </div>
    </form>
  );
}

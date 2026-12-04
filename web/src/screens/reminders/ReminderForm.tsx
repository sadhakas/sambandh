import { useCallback, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { DayChips } from '@/components/DayChips';
import { dayFromToday } from '@/lib/dates';
import type { LocalDb } from '@/db/local';
import { createReminder, deviceTimeZone } from '@/mutations';
import { assigneeChoices } from '@/reminders';
import { useLocalQuery, useSession } from '@/shell';
import { useAction } from '../useAction';
import { selectClass } from './ReminderRow';

const fieldClass =
  'w-full rounded-xl border border-border bg-card shadow-xs px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';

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
    <form onSubmit={(e) => void submit(e)} aria-label="New reminder" className="mb-3 flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-title`} className="text-sm font-medium">
          Reminder
        </label>
        <input
          id={`${id}-title`}
          className={fieldClass}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="What to do"
          required
          autoFocus
        />
      </div>
      <DayChips label="Due" value={dueDate} onChange={setDueDate} />
      <div className="flex flex-wrap gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-date`} className="text-sm font-medium">
            Due date
          </label>
          <input
            id={`${id}-date`}
            type="date"
            className={`${fieldClass} h-10 py-1`}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-time`} className="text-sm font-medium">
            Time (optional)
          </label>
          <input
            id={`${id}-time`}
            type="time"
            className={`${fieldClass} h-10 py-1`}
            value={dueTime}
            onChange={(e) => setDueTime(e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Time zone: {zone}</p>
      {canShare && (
        <>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Shared with everyone who can see this contact
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${id}-assignee`} className="text-sm">
              Assign to
            </label>
            <select id={`${id}-assignee`} className={selectClass} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Me</option>
              {choices?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!title.trim() || !dueDate}>
          Add reminder
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

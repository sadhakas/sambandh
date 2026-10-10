import { useCallback, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  CALL_OUTCOMES,
  entryTimeText,
  loadTimeline,
  localDateTimeValue,
  outcomeText,
  type TimelineItem,
  type TimelineKind,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import {
  addNote,
  changeTimelineTime,
  deleteTimelineEntry,
  editTimelineEntry,
  type CallOutcome,
  type MutationContext,
} from '@/mutations';
import { actionErrorText } from '@/runtime';
import { useLocalQuery, useRuntime, useSession } from '@/shell';
import { Section } from './Section';

const fieldClass =
  'w-full rounded-md border border-border bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';
const selectClass = 'h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-2';

const KINDS: { value: TimelineKind | ''; label: string }[] = [
  { value: '', label: 'All entries' },
  { value: 'note', label: 'Notes' },
  { value: 'call', label: 'Calls' },
  { value: 'event', label: 'Automatic events' },
];

/** Runs a local-first timeline action; a refused precheck becomes a notice. Returns success. */
function useAction() {
  const { session } = useSession();
  const { notices } = useRuntime();
  const [busy, setBusy] = useState(false);
  const run = async (type: string, action: (ctx: MutationContext) => Promise<unknown>): Promise<boolean> => {
    const ctx = session.mutationContext();
    if (!ctx) return false;
    setBusy(true);
    try {
      await action(ctx);
      return true;
    } catch (e) {
      notices.push({ kind: 'error', text: actionErrorText(type, e) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function AddNote({ contactId }: { contactId: string }) {
  const id = useId();
  const [body, setBody] = useState('');
  const { busy, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run('add_note', (ctx) => addNote(ctx, contactId, { body }))) setBody('');
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="mb-4 flex flex-col gap-2">
      <label htmlFor={id} className="sr-only">
        Note
      </label>
      <textarea
        id={id}
        rows={2}
        className={fieldClass}
        placeholder="Write a note"
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div>
        <Button type="submit" size="sm" disabled={busy || !body.trim()}>
          Add note
        </Button>
      </div>
    </form>
  );
}

type Mode = 'view' | 'edit' | 'time' | 'delete';

function EditForm({ item, onDone }: { item: TimelineItem; onDone: () => void }) {
  const id = useId();
  const [body, setBody] = useState(item.body);
  const [outcome, setOutcome] = useState<CallOutcome>(item.outcome ?? 'reached');
  const { busy, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const changes = item.kind === 'call' ? { body, outcome } : { body };
    if (await run('edit_timeline_entry', (ctx) => editTimelineEntry(ctx, item.id, changes))) onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-2 flex flex-col gap-2">
      {item.kind === 'call' && (
        <div>
          <label htmlFor={`${id}-outcome`} className="mr-2 text-sm">
            Outcome
          </label>
          <select
            id={`${id}-outcome`}
            className={selectClass}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as CallOutcome)}
          >
            {CALL_OUTCOMES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <label htmlFor={`${id}-body`} className="sr-only">
        {item.kind === 'call' ? 'Call note' : 'Note'}
      </label>
      <textarea
        id={`${id}-body`}
        rows={3}
        className={fieldClass}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        autoFocus
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || (item.kind === 'note' && !body.trim())}>
          Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function TimeForm({ item, onDone }: { item: TimelineItem; onDone: () => void }) {
  const id = useId();
  const [value, setValue] = useState(localDateTimeValue(item.occurredAt));
  const { busy, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run('change_timeline_time', (ctx) => changeTimelineTime(ctx, item.id, new Date(value)))) onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-2 flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm">
          When it happened
        </label>
        <input
          id={id}
          type="datetime-local"
          className={`${fieldClass} h-9 py-1`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoFocus
        />
      </div>
      <Button type="submit" size="sm" disabled={busy || !value}>
        Save time
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}

function DeleteConfirm({ item, onDone }: { item: TimelineItem; onDone: () => void }) {
  const { busy, run } = useAction();
  const what = item.kind === 'call' ? 'call log' : 'note';
  return (
    <div role="group" aria-label={`Delete this ${what}?`} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      <span>Delete this {what}?</span>
      <Button
        size="sm"
        disabled={busy}
        onClick={() => void run('delete_timeline_entry', (ctx) => deleteTimelineEntry(ctx, item.id)).then((ok) => ok && onDone())}
      >
        Delete
      </Button>
      <Button size="sm" variant="outline" onClick={onDone} autoFocus>
        Cancel
      </Button>
    </div>
  );
}

function kindLabel(item: TimelineItem): string {
  if (item.kind === 'note') return 'Note';
  if (item.kind === 'call') return `Call · ${outcomeText(item.outcome)}`;
  return 'Update';
}

function Entry({ item }: { item: TimelineItem }) {
  const [mode, setMode] = useState<Mode>('view');
  const done = () => setMode('view');
  const marks = [
    item.occurredAtChanged && item.createdAt && `time changed, added ${entryTimeText(item.createdAt)}`,
    item.occurredAtChanged && !item.createdAt && 'time changed',
    item.editedAt && 'edited',
    item.pending && 'not synced yet',
  ].filter(Boolean);
  return (
    <li className="border-b border-border py-3 last:border-b-0" data-kind={item.kind}>
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-neutral-600">
        {item.kind !== 'event' && <span className="font-semibold text-neutral-800">{kindLabel(item)}</span>}
        <span className="break-all">{item.author}</span>
        <time dateTime={item.occurredAt}>{entryTimeText(item.occurredAt)}</time>
        {marks.map((m) => (
          <span key={String(m)} className="italic">
            {m}
          </span>
        ))}
      </div>
      {item.kind === 'event' ? (
        <p className="mt-0.5 text-sm text-neutral-700">{item.text}</p>
      ) : (
        mode !== 'edit' && item.body && <p className="mt-1 whitespace-pre-wrap break-words">{item.body}</p>
      )}
      {mode === 'edit' && <EditForm item={item} onDone={done} />}
      {mode === 'time' && <TimeForm item={item} onDone={done} />}
      {mode === 'delete' && <DeleteConfirm item={item} onDone={done} />}
      {mode === 'view' && (item.canEdit || item.canDelete) && (
        <div className="mt-1 flex flex-wrap gap-1">
          {item.canEdit && (
            <>
              <Button size="sm" variant="outline" className="h-8" onClick={() => setMode('edit')}>
                Edit
              </Button>
              <Button size="sm" variant="outline" className="h-8" onClick={() => setMode('time')}>
                Change time
              </Button>
            </>
          )}
          {item.canDelete && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => setMode('delete')}>
              Delete
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** §6.1, §6.2, §6.7: the contact's timeline with notes, calls and automatic events. */
export function Timeline({ contactId }: { contactId: string }) {
  const { session } = useSession();
  const userId = session.accountId;
  const id = useId();
  const [kind, setKind] = useState<TimelineKind | ''>('');
  const [authorId, setAuthorId] = useState('');
  const query = useCallback(
    (db: LocalDb) => loadTimeline(db, contactId, { userId, kind: kind || null, authorId: authorId || null }),
    [contactId, userId, kind, authorId],
  );
  const { data } = useLocalQuery(query);
  if (!data) return null;
  const filtered = kind !== '' || authorId !== '';
  return (
    <Section title="Timeline">
      {data.canAdd && <AddNote contactId={contactId} />}
      {data.total > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          <label htmlFor={`${id}-kind`} className="sr-only">
            Kind of entry
          </label>
          <select id={`${id}-kind`} className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as TimelineKind | '')}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          <label htmlFor={`${id}-author`} className="sr-only">
            Author
          </label>
          <select id={`${id}-author`} className={selectClass} value={authorId} onChange={(e) => setAuthorId(e.target.value)}>
            <option value="">Everyone</option>
            {data.authors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {data.items.length === 0 ? (
        <p className="text-sm text-neutral-600">{filtered ? 'No entries match these filters.' : 'Nothing on the timeline yet.'}</p>
      ) : (
        <ol aria-label="Timeline entries">
          {data.items.map((item) => (
            <Entry key={item.id} item={item} />
          ))}
        </ol>
      )}
    </Section>
  );
}

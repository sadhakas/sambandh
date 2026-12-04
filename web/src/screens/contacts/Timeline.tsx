import { useCallback, useId, useState, type FormEvent } from 'react';
import { Clock, Pencil, Trash2 } from 'lucide-react';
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
import { addNote, changeTimelineTime, deleteTimelineEntry, editTimelineEntry, type CallOutcome } from '@/mutations';
import { useLocalQuery, useSession } from '@/shell';
import { useAction, useDeferredAction } from '../useAction';
import { usePendingKeys } from '../usePendingKeys';
import { Section } from './Section';

const fieldClass =
  'w-full rounded-xl border border-border bg-card shadow-xs px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';
const selectClass = 'h-9 min-w-0 max-w-full rounded-xl border border-border bg-card shadow-xs px-2 text-sm focus-visible:outline-2';

const KINDS: { value: TimelineKind | ''; label: string }[] = [
  { value: '', label: 'All entries' },
  { value: 'note', label: 'Notes' },
  { value: 'call', label: 'Calls' },
  { value: 'event', label: 'Automatic events' },
];

function AddNote({ contactId }: { contactId: string }) {
  const id = useId();
  const [body, setBody] = useState('');
  const { busy, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await run('add_note', (ctx) => addNote(ctx, contactId, { body }), 'Note added')) setBody('');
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
        <Button type="submit" size="sm" loading={busy} disabled={!body.trim()}>
          Add note
        </Button>
      </div>
    </form>
  );
}

type Mode = 'view' | 'edit' | 'time';

function EditForm({ item, onDone }: { item: TimelineItem; onDone: () => void }) {
  const id = useId();
  const [body, setBody] = useState(item.body);
  const [outcome, setOutcome] = useState<CallOutcome | ''>(item.outcome ?? '');
  const { busy, run } = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const changes = item.kind === 'call' ? { body, ...(outcome && { outcome }) } : { body };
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
            onChange={(e) => setOutcome(e.target.value as CallOutcome | '')}
          >
            {!item.outcome && <option value="">Not set</option>}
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

function kindLabel(item: TimelineItem): string {
  if (item.kind === 'note') return 'Note';
  if (item.kind === 'call') {
    return [item.channel === 'whatsapp' ? 'WhatsApp call' : 'Call', outcomeText(item.outcome)].filter(Boolean).join(' · ');
  }
  return 'Update';
}

const entryAction =
  'inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95 focus-visible:outline-2 motion-reduce:transition-none';

function Entry({ item }: { item: TimelineItem }) {
  const [mode, setMode] = useState<Mode>('view');
  const done = () => setMode('view');
  const { run } = useAction();
  const defer = useDeferredAction();
  const what = item.kind === 'call' ? 'Call log' : 'Note';
  // Deleting cannot be undone on the server, so it waits for the Undo offer to run out (§6.7).
  const remove = () =>
    defer(`timeline:${item.id}`, `${what} deleted`, () => void run('delete_timeline_entry', (ctx) => deleteTimelineEntry(ctx, item.id)));
  const marks = [
    item.occurredAtChanged && item.createdAt && `time changed, added ${entryTimeText(item.createdAt)}`,
    item.occurredAtChanged && !item.createdAt && 'time changed',
    item.editedAt && 'edited',
    item.pending && 'not synced yet',
  ].filter(Boolean);
  return (
    <li className="border-b border-border py-3 last:border-b-0" data-kind={item.kind}>
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        {item.kind !== 'event' && <span className="font-semibold text-foreground">{kindLabel(item)}</span>}
        <span className="break-all">{item.author}</span>
        <time dateTime={item.occurredAt}>{entryTimeText(item.occurredAt)}</time>
        {marks.map((m) => (
          <span key={String(m)} className="italic">
            {m}
          </span>
        ))}
      </div>
      {item.kind === 'event' ? (
        <p className="mt-0.5 text-sm text-foreground/80">{item.text}</p>
      ) : (
        mode !== 'edit' && item.body && <p className="mt-1 whitespace-pre-wrap break-words">{item.body}</p>
      )}
      {mode === 'edit' && <EditForm item={item} onDone={done} />}
      {mode === 'time' && <TimeForm item={item} onDone={done} />}
      {mode === 'view' && (item.canEdit || item.canDelete) && (
        <div className="-ml-2 mt-0.5 flex gap-0.5">
          {item.canEdit && (
            <>
              <button type="button" className={entryAction} aria-label="Edit" onClick={() => setMode('edit')}>
                <Pencil aria-hidden className="size-3.5" />
              </button>
              <button type="button" className={entryAction} aria-label="Change time" onClick={() => setMode('time')}>
                <Clock aria-hidden className="size-3.5" />
              </button>
            </>
          )}
          {item.canDelete && (
            <button type="button" className={entryAction} aria-label="Delete" onClick={remove}>
              <Trash2 aria-hidden className="size-3.5" />
            </button>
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
  const pending = usePendingKeys();
  if (!data) return null;
  const filtered = kind !== '' || authorId !== '';
  const items = data.items.filter((item) => !pending.has(`timeline:${item.id}`));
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
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{filtered ? 'No entries match these filters.' : 'Nothing on the timeline yet.'}</p>
      ) : (
        <ol aria-label="Timeline entries">
          {items.map((item) => (
            <Entry key={item.id} item={item} />
          ))}
        </ol>
      )}
    </Section>
  );
}

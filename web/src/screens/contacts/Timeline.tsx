import { useCallback, useId, useState, type FormEvent } from 'react';
import { Clock, History, Pencil, Phone, StickyNote, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fieldClass, selectClass } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { WhatsAppIcon } from '@/components/WhatsAppIcon';
import { cn } from '@/lib/utils';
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

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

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
    <form
      onSubmit={(e) => void submit(e)}
      className="mb-5 rounded-xl border border-border-strong/80 bg-card shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:shadow-[0_0_0_3px_color-mix(in_oklch,var(--color-ring)_24%,transparent)]"
    >
      <label htmlFor={id} className="sr-only">
        Note
      </label>
      <textarea
        id={id}
        rows={2}
        className="block max-h-60 min-h-[4.25rem] w-full resize-none [field-sizing:content] bg-transparent px-3 pt-2.5 text-base leading-relaxed outline-none focus-visible:shadow-none! mouse:min-h-[3.5rem] mouse:text-sm"
        placeholder="Write a note"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim()) e.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="flex items-center justify-end gap-2.5 px-2 pb-2">
        <span aria-hidden className="hidden items-center gap-1 text-xs text-subtle mouse:flex">
          <Kbd>{MOD}</Kbd>
          <Kbd>↵</Kbd>
        </span>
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
        <div className="flex items-center">
          <label htmlFor={`${id}-outcome`} className="mr-2 text-sm font-medium mouse:text-[13px]">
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
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium mouse:text-[13px]">
          When it happened
        </label>
        <input
          id={id}
          type="datetime-local"
          className={cn(fieldClass, 'w-auto')}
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

const quietSelect = 'h-9 text-sm mouse:h-7 mouse:text-[13px]';

const entryAction =
  'inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-hover hover:text-foreground active:scale-95 focus-visible:outline-2 motion-reduce:transition-none mouse:size-7';

/** The timeline is one turmeric thread; what people did are knots on it, what the system noted are beads. */
function EntryIcon({ item }: { item: TimelineItem }) {
  if (item.kind === 'event')
    return (
      <span aria-hidden className="relative z-10 flex size-7 shrink-0 items-center justify-center">
        <span className="size-[9px] rounded-full border-2 border-signal bg-card ring-4 ring-card" />
      </span>
    );
  const call = item.kind === 'call';
  return (
    <span
      aria-hidden
      className={cn(
        'relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-card',
        call ? (item.channel === 'whatsapp' ? 'bg-success-soft' : 'bg-primary text-primary-foreground') : 'bg-accent text-accent-foreground',
      )}
    >
      {call ? item.channel === 'whatsapp' ? <WhatsAppIcon className="size-4" /> : <Phone className="size-3.5" /> : <StickyNote className="size-3.5" />}
    </span>
  );
}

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
  const event = item.kind === 'event';
  return (
    <li
      className={cn(
        'group relative flex gap-3 before:absolute before:top-7 before:bottom-0 before:left-[13px] before:w-0.5 before:-translate-x-1/2 before:rounded-full before:bg-signal/75 last:pb-0 last:before:hidden',
        event ? 'pb-1.5' : 'pb-4',
      )}
      data-kind={item.kind}
    >
      <EntryIcon item={item} />
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-[13px] leading-6 text-muted-foreground">
            {!event && <span className="text-sm font-semibold text-foreground">{kindLabel(item)}</span>}
            {event && <span className="text-foreground/80">{item.text}</span>}
            <span className="break-all">{item.author}</span>
            <time dateTime={item.occurredAt} className="figures">
              {entryTimeText(item.occurredAt)}
            </time>
            {marks.map((m) => (
              <span key={String(m)} className="italic">
                {m}
              </span>
            ))}
          </div>
          {mode === 'view' && (item.canEdit || item.canDelete) && (
            <div className="-my-0.5 -mr-1.5 flex shrink-0 transition-opacity focus-within:opacity-100 mouse:opacity-0 mouse:group-hover:opacity-100">
              {item.canEdit && (
                <>
                  <button type="button" className={entryAction} aria-label="Edit" title="Edit" onClick={() => setMode('edit')}>
                    <Pencil aria-hidden className="size-3.5" />
                  </button>
                  <button type="button" className={entryAction} aria-label="Change time" title="Change time" onClick={() => setMode('time')}>
                    <Clock aria-hidden className="size-3.5" />
                  </button>
                </>
              )}
              {item.canDelete && (
                <button type="button" className={entryAction} aria-label="Delete" title="Delete" onClick={remove}>
                  <Trash2 aria-hidden className="size-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
        {!event && mode !== 'edit' && item.body && (
          <p className="mt-0.5 text-[15px] leading-relaxed break-words whitespace-pre-wrap mouse:text-sm">{item.body}</p>
        )}
        {mode === 'edit' && <EditForm item={item} onDone={done} />}
        {mode === 'time' && <TimeForm item={item} onDone={done} />}
      </div>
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
  const filters = data.total > 0 && (
    <div className="flex flex-wrap gap-1.5">
      <label htmlFor={`${id}-kind`} className="sr-only">
        Kind of entry
      </label>
      <select id={`${id}-kind`} className={cn(selectClass, quietSelect)} value={kind} onChange={(e) => setKind(e.target.value as TimelineKind | '')}>
        {KINDS.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-author`} className="sr-only">
        Author
      </label>
      <select id={`${id}-author`} className={cn(selectClass, quietSelect)} value={authorId} onChange={(e) => setAuthorId(e.target.value)}>
        <option value="">Everyone</option>
        {data.authors.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <Section title="Timeline" action={filters}>
      {data.canAdd && <AddNote contactId={contactId} />}
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-6 text-center text-sm text-muted-foreground">
          <History aria-hidden className="mb-1 size-5 text-subtle" />
          <p>{filtered ? 'No entries match these filters.' : 'Nothing on the timeline yet.'}</p>
        </div>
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

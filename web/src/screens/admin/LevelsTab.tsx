import { useCallback, useEffect, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import { loadLevelList, moveInOrder, type LevelEntry, type LevelList } from '@/admin';
import { ArrowDown, ArrowUp, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/input';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { gutter, rowIcon, rowTitle } from './layout';
import { Field, OfflineNote, ReadOnlyNote, selectClass } from './parts';
import { RenameForm } from './RenameForm';
import { useAdminAction, useOnline } from './useAdminAction';

type Moved = MutableRefObject<{ id: string; delta: -1 | 1; from: number } | null>;

const contactsText = (n: number) => (n === 1 ? '1 contact' : `${n} contacts`);
/** On a phone the row's icon buttons sit on their own line, so these two have room to say what they do. */
const phoneText = 'max-sm:w-auto max-sm:gap-1.5 max-sm:px-2.5 max-sm:text-sm max-sm:font-medium';

/** The org's ordered levels (§6.6): org owners and admins add, rename, reorder and delete them. */
export function LevelsTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadLevelList(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  const movedRef: Moved = useRef(null);
  if (!org || !data) return <LoadingState>Loading levels…</LoadingState>;

  return (
    <div className="flex w-full max-w-2xl flex-col gap-4 md:gap-6">
      {data.manage && !online && <OfflineNote>You are offline. Level changes need a connection.</OfflineNote>}
      {!data.manage && <ReadOnlyNote>Org owners and admins manage levels. You can read them here.</ReadOnlyNote>}
      {data.manage && <NewLevelForm key={data.levels.length} orgId={org.id} online={online} />}
      <Card className="overflow-hidden">
        {data.levels.length === 0 ? (
          <BlankState
            icon={Layers}
            blank={{
              kind: 'empty',
              title: 'No levels yet',
              hint: data.manage ? 'Levels are an ordered list, such as Lead, Met, Active. Each contact can have one.' : 'Contacts have no level to choose from.',
            }}
          />
        ) : (
          <ol aria-label="Levels" className="divide-y divide-border">
            {data.levels.map((l, i) => (
              <LevelRow key={l.id} level={l} index={i} data={data} orgId={org.id} online={online} movedRef={movedRef} />
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}

function NewLevelForm({ orgId, online }: { orgId: string; online: boolean }) {
  const [name, setName] = useState('');
  // A new id once the level shows up (the tab re-keys this form), so a retry adds no second level.
  const [id] = useState(() => crypto.randomUUID());
  const { busy, run } = useAdminAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run('Adding the level', (api) => api.createLevel(id, orgId, name), `Level ${name.trim()} added.`);
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Add a level" className="surface grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 p-3 md:p-4">
      <Field label="New level">{(fid) => <input id={fid} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required />}</Field>
      <Button type="submit" disabled={!online || busy || !name.trim()}>
        <Plus aria-hidden className="size-4" />
        Add level
      </Button>
    </form>
  );
}

function LevelRow({
  level,
  index,
  data,
  orgId,
  online,
  movedRef,
}: {
  level: LevelEntry;
  index: number;
  data: LevelList;
  orgId: string;
  online: boolean;
  movedRef: Moved;
}) {
  const [mode, setMode] = useState<'view' | 'rename' | 'delete'>('view');
  const { busy, run } = useAdminAction();
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  const first = index === 0;
  const last = index === data.levels.length - 1;

  // The row moved in the list: once the sync has brought the new order and its buttons are enabled
  // again, put focus back on the one that moved it (or the other one at an end).
  useEffect(() => {
    const m = movedRef.current;
    if (m?.id !== level.id || m.from === index || busy) return;
    movedRef.current = null;
    const target = m.delta < 0 ? (first ? down : up) : last ? up : down;
    target.current?.focus();
  }, [index, first, last, busy, level.id, movedRef]);

  const move = async (delta: -1 | 1) => {
    const order = moveInOrder(
      data.levels.map((l) => l.id),
      level.id,
      delta,
    );
    movedRef.current = { id: level.id, delta, from: index };
    const ok = await run('Moving the level', (api) => api.reorderLevels(orgId, order));
    if (!ok) movedRef.current = null;
  };
  const rename = async (name: string) => {
    const ok = await run('Renaming the level', (api) => api.renameLevel(level.id, name), `Level renamed to ${name.trim()}.`);
    if (ok) setMode('view');
    return !!ok;
  };
  const off = !online || busy;

  return (
    <li className={cn(gutter, 'flex flex-col gap-2 py-2.5')} aria-label={level.name}>
      {mode === 'rename' ? (
        <RenameForm label={`New name for ${level.name}`} value={level.name} online={online} busy={busy} onSave={rename} onCancel={() => setMode('view')} />
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center sm:gap-3">
          <span className="flex min-w-0 flex-1 flex-col leading-snug">
            <span className={cn(rowTitle, 'flex items-baseline gap-2')}>
              <span className="w-5 shrink-0 text-right font-normal text-muted-foreground tabular-nums">{index + 1}. </span>
              {level.name}
            </span>
            <span className="pl-7 text-[13px] text-muted-foreground tabular-nums mouse:text-xs">{contactsText(level.contacts)} on this device</span>
          </span>
          {data.manage && mode === 'view' && (
            <div className="flex shrink-0 items-center gap-0.5 max-sm:-mr-2 max-sm:-mb-1.5 max-sm:pl-4">
              <Button ref={up} size="icon" variant="ghost" className={rowIcon} disabled={off || first} onClick={() => void move(-1)} aria-label={`Move ${level.name} up`} title="Move up">
                <ArrowUp aria-hidden className="size-4.5 mouse:size-4" />
              </Button>
              <Button
                ref={down}
                size="icon"
                variant="ghost"
                className={rowIcon}
                disabled={off || last}
                onClick={() => void move(1)}
                aria-label={`Move ${level.name} down`}
                title="Move down"
              >
                <ArrowDown aria-hidden className="size-4.5 mouse:size-4" />
              </Button>
              <span aria-hidden className="mx-1 h-5 w-px bg-border max-sm:invisible max-sm:flex-1" />
              <Button size="icon" variant="ghost" className={cn(rowIcon, phoneText)} disabled={off} onClick={() => setMode('rename')} aria-label={`Rename ${level.name}`} title="Rename">
                <Pencil aria-hidden className="size-4" />
                <span className="sm:hidden">Rename</span>
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className={cn(rowIcon, phoneText, 'hover:bg-danger-soft hover:text-danger-foreground')}
                disabled={off}
                onClick={() => setMode('delete')}
                aria-label={`Delete ${level.name}`}
                title="Delete"
              >
                <Trash2 aria-hidden className="size-4" />
                <span className="sm:hidden">Delete</span>
              </Button>
            </div>
          )}
        </div>
      )}
      {mode === 'delete' && <DeleteLevel level={level} data={data} online={online} onCancel={() => setMode('view')} />}
    </li>
  );
}

/** Deleting a level that contacts use needs them movedRef to another level or cleared (§6.6). */
function DeleteLevel({ level, data, online, onCancel }: { level: LevelEntry; data: LevelList; online: boolean; onCancel: () => void }) {
  const others = data.levels.filter((l) => l.id !== level.id);
  // The device may not hold every contact at this level: a refusal from the server asks for the choice too.
  const [refused, setRefused] = useState(false);
  const inUse = level.contacts > 0 || refused;
  const [choice, setChoice] = useState<'move' | 'clear'>(others.length > 0 ? 'move' : 'clear');
  const [target, setTarget] = useState(others[0]?.id ?? '');
  const { busy, run } = useAdminAction();
  const targetName = others.find((l) => l.id === target)?.name;

  const remove = async (e: FormEvent) => {
    e.preventDefault();
    const moveTo = inUse && choice === 'move' ? target : null;
    const ok = await run('Deleting the level', (api) => api.deleteLevel(level.id, { moveTo, clear: inUse && choice === 'clear' }), `Level ${level.name} deleted.`);
    if (!ok && !inUse) setRefused(true);
  };

  return (
    <form
      onSubmit={(e) => void remove(e)}
      aria-label={`Delete ${level.name}?`}
      className="pop-in mb-1 flex flex-col gap-2 rounded-xl border border-border bg-muted/60 p-3 text-sm"
    >
      <p className="font-semibold">Delete {level.name}?</p>
      {inUse ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 leading-relaxed text-muted-foreground">
            {level.contacts > 0 ? `${contactsText(level.contacts)} on this device have this level.` : 'Contacts still have this level.'} What should
            they get instead?
          </legend>
          {others.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex min-h-11 items-center gap-2.5 mouse:min-h-8">
                <input type="radio" name={`delete-${level.id}`} checked={choice === 'move'} onChange={() => setChoice('move')} />
                Move them to
              </label>
              <select aria-label="Level to move them to" className={selectClass} value={target} disabled={choice !== 'move'} onChange={(e) => setTarget(e.target.value)}>
                {others.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <label className="flex min-h-11 items-center gap-2.5 mouse:min-h-8">
            <input type="radio" name={`delete-${level.id}`} checked={choice === 'clear'} onChange={() => setChoice('clear')} />
            Leave them without a level
          </label>
        </fieldset>
      ) : (
        <p className="text-muted-foreground">No contact on this device has this level.</p>
      )}
      <div className="mt-1 flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="danger" disabled={!online || busy || (inUse && choice === 'move' && !targetName)} autoFocus>
          {inUse && choice === 'move' && targetName ? `Delete and move to ${targetName}` : 'Delete level'}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

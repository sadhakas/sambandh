import { useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { EMPTY_FILTER, filterToParams, levelColumns, NO_LEVEL, type LevelColumn, type LevelContacts } from '@/contacts';
import { LevelSelect, useMoveLevel } from './LevelSelect';

/** Cards rendered per column; the rest are one link away in the contact list. */
export const COLUMN_LIMIT = 50;

const DRAG_TYPE = 'application/x-sambandh-contact';

function Column({ column, data, text }: { column: LevelColumn; data: LevelContacts; text: string }) {
  const { move } = useMoveLevel();
  const [over, setOver] = useState(false);
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);
  const onDrop = (e: DragEvent) => {
    setOver(false);
    const contact = data.contacts.find((c) => c.id === e.dataTransfer.getData(DRAG_TYPE));
    if (!contact) return;
    e.preventDefault();
    void move(contact, column.id);
  };
  const all = `/contacts?${filterToParams({ ...EMPTY_FILTER, text, level: [column.id ?? NO_LEVEL] })}`;
  return (
    <section
      aria-label={column.name}
      className={cn(
        'flex flex-col rounded-lg border border-border bg-muted/40 md:w-72 md:shrink-0',
        over && 'ring-2 ring-primary',
      )}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <h2 className="flex items-baseline justify-between gap-2 px-3 py-2 text-sm font-semibold">
        <span className="truncate">{column.name}</span>
        <span className="font-normal text-muted-foreground">{column.count}</span>
      </h2>
      {column.count === 0 ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">No contacts</p>
      ) : (
        <ul aria-label={`${column.name} contacts`} className="flex flex-col gap-2 px-2 pb-2">
          {column.contacts.map((c) => (
            <li
              key={c.id}
              draggable={c.canEdit}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, c.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              className={cn('rounded-lg border border-border bg-card p-2', c.canEdit && 'cursor-grab')}
            >
              <Link
                to={`/contacts/${c.id}`}
                className="block truncate font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {c.fullName}
              </Link>
              {c.queued && <span className="block text-xs text-muted-foreground">not synced yet</span>}
              {c.canEdit && (
                <div className="mt-1">
                  <LevelSelect contact={c} levels={data.levels} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {column.count > column.contacts.length && (
        <Link to={all} className="px-3 pb-3 text-sm underline focus-visible:outline-2 focus-visible:outline-offset-2">
          Show all {column.count} in the contact list
        </Link>
      )}
    </section>
  );
}

/** §6.6 board: one column per level in order, then "No level"; cards move by drag or by their level choice. */
export function LevelBoard({ data, text }: { data: LevelContacts; text: string }) {
  const columns = levelColumns(data, COLUMN_LIMIT);
  return (
    <div className="flex flex-col gap-3 px-4 pb-4 md:flex-row md:items-start md:overflow-x-auto">
      {columns.map((column) => (
        <Column key={column.id ?? NO_LEVEL} column={column} data={data} text={text} />
      ))}
    </div>
  );
}

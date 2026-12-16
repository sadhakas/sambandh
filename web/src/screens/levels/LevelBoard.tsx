import { useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, GripVertical } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { CountBadge } from '@/components/ui/badge';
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
        'flex min-h-0 w-[85%] max-w-sm shrink-0 snap-center flex-col rounded-2xl bg-foreground/[0.035] ring-1 ring-border/80 transition-[background-color,box-shadow] duration-150 ring-inset md:w-auto md:max-w-none md:min-w-64 md:flex-1 md:basis-0 md:snap-start dark:bg-foreground/[0.03]',
        over && 'bg-accent/70 ring-2 ring-primary dark:bg-accent/40',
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
      <h2 className="flex shrink-0 items-center gap-2 px-3.5 pt-3 pb-2 text-[15px] font-semibold mouse:text-sm">
        <span className="min-w-0 truncate">{column.name}</span>
        <CountBadge className="bg-card text-muted-foreground shadow-xs ring-1 ring-border">{column.count}</CountBadge>
      </h2>
      {column.count === 0 ? (
        <p className="mx-2 mb-2 rounded-xl border border-dashed border-border-strong/80 px-3 py-6 text-center text-sm text-muted-foreground mouse:text-[13px]">No contacts</p>
      ) : (
        <ul aria-label={`${column.name} contacts`} className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-y-contain px-2 pt-px pb-2">
          {column.contacts.map((c) => (
            <li
              key={c.id}
              draggable={c.canEdit}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, c.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              className={cn(
                'group/card flex shrink-0 items-center gap-2.5 rounded-xl bg-card py-1.5 pr-1 pl-2.5 shadow-surface transition-shadow duration-150 mouse:py-2 mouse:pr-1.5',
                c.canEdit ? 'mouse:cursor-grab mouse:hover:shadow-md mouse:active:cursor-grabbing' : 'py-2.5 pr-2.5',
              )}
            >
              <Avatar name={c.fullName} className="size-8 text-xs mouse:size-7 mouse:text-[11px]" />
              <span className="min-w-0 flex-1">
                <Link
                  to={`/contacts/${c.id}`}
                  draggable={false}
                  className="block truncate rounded-sm text-[15px] font-medium underline-offset-4 hover:underline focus-visible:outline-2 mouse:text-sm"
                >
                  {c.fullName}
                </Link>
                {c.queued && <span className="block text-xs text-muted-foreground">not synced yet</span>}
              </span>
              {c.canEdit && (
                <>
                  <GripVertical
                    aria-hidden
                    className="hidden size-4 shrink-0 text-subtle opacity-0 transition-opacity group-hover/card:opacity-100 mouse:block motion-reduce:transition-none"
                  />
                  <LevelSelect contact={c} levels={data.levels} compact />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {column.count > column.contacts.length && (
        <Link
          to={all}
          className="mx-2 mb-2 inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 mouse:text-[13px]"
        >
          Show all {column.count} in the contact list
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      )}
    </section>
  );
}

/**
 * §6.6 board: one column per level in order, then "No level"; cards move by drag or by their
 * level choice. Lanes share the width on a desk and are swiped through one at a time on a phone;
 * each scrolls on its own, so its name stays in sight.
 */
export function LevelBoard({ data, text }: { data: LevelContacts; text: string }) {
  const columns = levelColumns(data, COLUMN_LIMIT);
  return (
    <div className="flex min-h-0 flex-1 snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 pb-4 max-md:no-scrollbar md:snap-proximity md:scroll-px-8 md:px-8 md:pb-6">
      {columns.map((column) => (
        <Column key={column.id ?? NO_LEVEL} column={column} data={data} text={text} />
      ))}
    </div>
  );
}

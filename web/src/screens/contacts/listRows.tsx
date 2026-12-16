import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { Hash, Phone, StickyNote, UserRound } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/ui/badge';
import { WhatsAppIcon } from '@/components/WhatsAppIcon';
import { fieldDateText, lastContactedText, type ContactListRow, type FieldChoice } from '@/contacts';
import { cn } from '@/lib/utils';
import { formatPhone, telHref, whatsappHref } from '@/phone';
import type { ListView } from '@/runtime';
import { useSession } from '@/shell';

const rowAction =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full transition hover:bg-hover active:scale-95 focus-visible:outline-2 motion-reduce:transition-none mouse:size-8 mouse:rounded-lg';

const propChip = 'inline-flex h-7 max-w-56 shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 text-xs whitespace-nowrap';

export function parseValues(json: string | null | undefined): Record<string, unknown> {
  try {
    const v: unknown = json ? JSON.parse(json) : {};
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A field's value as row text: option labels, a date, a number, or the text itself. */
function valueText(field: FieldChoice, value: unknown): string | null {
  const label = (id: unknown) => field.options.find((o) => o.id === id)?.label;
  if (value === null || value === undefined || value === '' || value === false) return null;
  if (field.type === 'boolean') return field.name;
  if (field.type === 'multi_select' && Array.isArray(value)) return value.map(label).filter(Boolean).join(', ') || null;
  if (field.type === 'select') return label(value) ?? null;
  if (field.type === 'date' && typeof value === 'string') return fieldDateText(value);
  return String(value);
}

export interface RowContext {
  now: Date;
  view: ListView;
  fields: Map<string, FieldChoice>;
  nameOf: ((id: string) => string) | undefined;
  canSelect: boolean;
  onSetField: (row: ContactListRow, field: FieldChoice, value: string | null) => void;
  onHold: (id: string) => void;
}

/** Which lines one row shows. The row and its height both come from this, so they always agree. */
export function rowShape(row: ContactListRow, ctx: Pick<RowContext, 'view' | 'fields' | 'nameOf'>) {
  const { view } = ctx;
  const values = parseValues(row.field_json);
  const tags = view.tags && row.tag_list ? row.tag_list.split('\u001f') : [];
  const assignee = view.assignee && row.assignee_id && ctx.nameOf ? ctx.nameOf(row.assignee_id) : null;
  const fields = view.fields
    .map((id) => ctx.fields.get(id))
    .filter((f): f is FieldChoice => f !== undefined)
    .filter((f) => (f.type === 'select' && row.can_edit) || valueText(f, values[f.id]) !== null);
  return {
    values,
    tags,
    assignee,
    fields,
    details: Boolean(
      (view.about && (row.about || row.phone)) || (view.level && row.level_name) || (view.lastContacted && row.last_contacted),
    ),
    note: view.lastNote && Boolean(row.last_note),
    chips: Boolean(assignee) || tags.length > 0 || fields.length > 0,
  };
}

/** A row's height, from what it shows: the name, then a details line, a note line and a chip row where it has them. */
export function rowHeight(shape: ReturnType<typeof rowShape>, photo: boolean): number {
  const text = 24 + (shape.details ? 20 : 0) + (shape.note ? 20 : 0);
  return Math.max(photo ? 68 : 56, 28 + text) + (shape.chips ? 36 : 0);
}

/** Every row of the desk's table is one line. */
export const TABLE_ROW = 44;
export const SELECT_ROW = 68;

const HOLD_MS = 450;
/** A hold ends in a release; the tap that release makes must not open or toggle anything. */
let ignoreTapsUntil = 0;

const onRowLink = (t: EventTarget) => t instanceof Element && t.closest('[data-row-link]') !== null;

/** Press and hold, right-click, or the x key on a row's name, for selecting (§5.4). */
function useHold(onHold: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const from = useRef({ x: 0, y: 0 });
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !onRowLink(e.target)) return;
      from.current = { x: e.clientX, y: e.clientY };
      stop();
      timer.current = window.setTimeout(() => {
        ignoreTapsUntil = Date.now() + 700;
        navigator.vibrate?.(12);
        onHold();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 8) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (Date.now() < ignoreTapsUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (!onRowLink(e.target)) return;
      e.preventDefault();
      onHold();
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'x' && !e.metaKey && !e.ctrlKey && !e.altKey && onRowLink(e.target)) {
        e.preventDefault();
        onHold();
      }
    },
  };
}

function fieldOptions(field: FieldChoice, current: string) {
  const known = field.options.some((o) => o.id === current);
  return (
    <>
      <option value="">—</option>
      {field.options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
      {current && !known && <option value={current}>(archived option)</option>}
    </>
  );
}

/** A select field changed right from the row (editors only, §7.1 UX). */
function SelectProp({ row, field, value, onSet }: { row: ContactListRow; field: FieldChoice; value: unknown; onSet: RowContext['onSetField'] }) {
  const current = typeof value === 'string' ? value : '';
  return (
    <label className={cn(propChip, 'relative pr-0 transition-colors hover:bg-border', current && 'bg-accent text-accent-foreground')}>
      <span className="opacity-70">{field.name}</span>
      <select
        aria-label={`${field.name} for ${row.full_name}`}
        className="h-7 max-w-36 truncate bg-transparent pr-6 pl-0.5 text-xs font-medium focus-visible:shadow-none!"
        value={current}
        onChange={(e) => onSet(row, field, e.target.value || null)}
      >
        {fieldOptions(field, current)}
      </select>
    </label>
  );
}

function Actions({ row }: { row: ContactListRow }) {
  const { session } = useSession();
  const whatsapp = whatsappHref(row.phone_normalised);
  return (
    <>
      {row.phone && (
        <a
          href={telHref(row.phone, row.phone_normalised)}
          aria-label={`Call ${row.full_name}`}
          title="Call"
          onClick={() => session.startCall(row.id, row.phone ?? '')}
          className={cn(rowAction, 'text-primary')}
        >
          <Phone aria-hidden className="size-[19px] mouse:size-4" />
        </a>
      )}
      {whatsapp && (
        <a href={whatsapp} target="_blank" rel="noreferrer noopener" aria-label={`WhatsApp ${row.full_name}`} title="WhatsApp" className={rowAction}>
          <WhatsAppIcon className="size-5 mouse:size-[18px]" />
        </a>
      )}
    </>
  );
}

/** A contact row on a phone: the name opens it; Call and WhatsApp act straight from the list (§3.6). */
export function ContactRow({ row, ctx }: { row: ContactListRow; ctx: RowContext }) {
  const { view, now } = ctx;
  const last = view.lastContacted && row.last_contacted ? lastContactedText(row.last_contacted, now) : null;
  const details = [
    view.about && (row.about || (row.phone && formatPhone(row.phone_normalised ?? row.phone, null))),
    view.level && row.level_name,
    last,
  ]
    .filter(Boolean)
    .join(' · ');
  const { values, tags, assignee, fields, note, chips } = rowShape(row, ctx);
  const props = fields.map((f) =>
    f.type === 'select' && row.can_edit ? (
      <SelectProp key={f.id} row={row} field={f} value={values[f.id]} onSet={ctx.onSetField} />
    ) : (
      <span key={f.id} className={propChip}>
        {f.type !== 'boolean' && <span className="opacity-70">{f.name}</span>}
        <span className="truncate font-medium">{valueText(f, values[f.id])}</span>
      </span>
    ),
  );
  const hold = useHold(() => ctx.onHold(row.id));
  return (
    <div
      {...hold}
      className={cn(
        'relative flex h-full flex-col justify-center transition-colors after:absolute after:right-0 after:bottom-0 after:h-px after:bg-border mouse:hover:bg-hover',
        view.photo ? 'after:left-[4.25rem]' : 'after:left-4',
      )}
    >
      <div className="flex min-h-0 items-center pr-1.5">
        <Link
          to={`/contacts/${row.id}`}
          viewTransition
          aria-keyshortcuts="x"
          data-row-link
          draggable={false}
          className="flex min-w-0 flex-1 items-center gap-3 py-1 pl-4 select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          {view.photo && <Avatar name={row.full_name} className="size-10 text-sm" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base leading-6 font-medium">{row.full_name}</span>
            {details && (
              <span className="block truncate text-sm leading-5 text-muted-foreground" data-testid="row-details">
                {details}
              </span>
            )}
            {note && (
              <span className="flex items-center gap-1 truncate text-sm leading-5 text-muted-foreground">
                <StickyNote aria-hidden className="size-3.5 shrink-0 text-subtle" />
                <span className="truncate">{row.last_note}</span>
              </span>
            )}
          </span>
        </Link>
        <Actions row={row} />
      </div>
      {chips && (
        <div className={cn('no-scrollbar mt-1.5 flex items-center gap-1 overflow-x-auto pr-4', view.photo ? 'pl-[68px]' : 'pl-4')}>
          {assignee && (
            <span className={propChip}>
              <UserRound aria-hidden className="size-3 opacity-70" />
              <span className="truncate">{assignee}</span>
            </span>
          )}
          {props}
          {tags.slice(0, 3).map((t) => (
            <span key={t} className={cn(propChip, 'border border-border bg-transparent')}>
              <Hash aria-hidden className="size-3 opacity-60" />
              {t}
            </span>
          ))}
          {tags.length > 3 && <span className="text-xs text-muted-foreground">+{tags.length - 3}</span>}
        </div>
      )}
    </div>
  );
}

/** The table's columns, from what the view shows; the head and every row share them. */
export function tableColumns(view: ListView, fields: readonly FieldChoice[]): string {
  return [
    '1.5rem',
    'minmax(10rem,1.4fr)',
    view.about && 'minmax(7rem,1.6fr)',
    view.about && '9.5rem',
    view.level && 'minmax(4rem,6.5rem)',
    view.assignee && 'minmax(5rem,9rem)',
    view.tags && 'minmax(0,1.2fr)',
    ...fields.map(() => 'minmax(0,1fr)'),
    view.lastNote && 'minmax(0,1.6fr)',
    view.lastContacted && '6.5rem',
    '4.25rem',
  ]
    .filter(Boolean)
    .join(' ');
}

const tableGrid = 'grid items-center gap-x-4 px-4';

/** The fields the view asks for that this org still has, in the view's order. */
export function shownFields(view: ListView, fields: Map<string, FieldChoice>): FieldChoice[] {
  return view.fields.map((id) => fields.get(id)).filter((f): f is FieldChoice => f !== undefined);
}

export function TableHead({ view, fields, columns }: { view: ListView; fields: readonly FieldChoice[]; columns: string }) {
  return (
    <div
      aria-hidden
      className={cn(tableGrid, 'sticky top-(--header-h) z-20 h-9 border-b border-border bg-card text-xs font-medium text-muted-foreground')}
      style={{ gridTemplateColumns: columns }}
    >
      <span />
      <span>Name</span>
      {view.about && <span>About</span>}
      {view.about && <span>Phone</span>}
      {view.level && <span>Level</span>}
      {view.assignee && <span>Assigned to</span>}
      {view.tags && <span>Tags</span>}
      {fields.map((f) => (
        <span key={f.id} className="truncate">
          {f.name}
        </span>
      ))}
      {view.lastNote && <span>Last note</span>}
      {view.lastContacted && <span className="text-right">Last contacted</span>}
      <span />
    </div>
  );
}

/** A contact row at a desk: one line, a column per property, the whole row opens the contact. */
export function TableRow({ row, ctx, columns }: { row: ContactListRow; ctx: RowContext; columns: string }) {
  const { view, now } = ctx;
  const values = parseValues(row.field_json);
  const tags = view.tags && row.tag_list ? row.tag_list.split('\u001f') : [];
  const assignee = view.assignee && row.assignee_id && ctx.nameOf ? ctx.nameOf(row.assignee_id) : null;
  const hold = useHold(() => ctx.onHold(row.id));
  const quiet = 'truncate text-muted-foreground';
  return (
    <div
      {...hold}
      className={cn(tableGrid, 'group relative h-full border-b border-border text-sm transition-colors hover:bg-hover has-[[data-row-link]:focus-visible]:bg-hover')}
      style={{ gridTemplateColumns: columns }}
    >
      <span className="relative z-10 flex items-center">
        {ctx.canSelect && (
          <input
            type="checkbox"
            aria-label={`Select ${row.full_name}`}
            checked={false}
            onChange={() => ctx.onHold(row.id)}
            className="transition-opacity focus-visible:opacity-100 mouse:opacity-0 mouse:group-hover:opacity-100"
          />
        )}
      </span>
      <Link
        to={`/contacts/${row.id}`}
        viewTransition
        aria-keyshortcuts="x"
        data-row-link
        draggable={false}
        className="flex min-w-0 items-center gap-2.5 font-medium outline-none select-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
      >
        {view.photo && <Avatar name={row.full_name} className="size-7 text-[11px]" />}
        <span className="truncate">{row.full_name}</span>
      </Link>
      {view.about && <span className={quiet}>{row.about}</span>}
      {view.about && <span className={cn(quiet, 'tabular-nums')}>{row.phone && formatPhone(row.phone_normalised ?? row.phone, null)}</span>}
      {view.level && <span className="flex min-w-0">{row.level_name && <Badge className="max-w-full truncate">{row.level_name}</Badge>}</span>}
      {view.assignee && (
        <span className="flex min-w-0 items-center gap-1.5">
          {assignee && (
            <>
              <Avatar name={assignee} className="size-5 text-[9px]" />
              <span className="truncate">{assignee}</span>
            </>
          )}
        </span>
      )}
      {view.tags && (
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
          {tags.slice(0, 2).map((t) => (
            <Badge key={t} tone="outline" className="min-w-0 shrink truncate">
              {t}
            </Badge>
          ))}
          {tags.length > 2 && <span className="shrink-0 text-xs text-muted-foreground">+{tags.length - 2}</span>}
        </span>
      )}
      {shownFields(view, ctx.fields).map((f) => {
        const value = values[f.id];
        if (f.type === 'select' && row.can_edit) {
          const current = typeof value === 'string' ? value : '';
          return (
            <select
              key={f.id}
              aria-label={`${f.name} for ${row.full_name}`}
              className={cn(
                'relative z-10 -ml-1.5 h-7 w-[calc(100%+0.375rem)] min-w-0 rounded-md border border-transparent bg-transparent pl-1.5 text-[13px] hover:border-border-strong hover:bg-card',
                !current && 'text-subtle',
              )}
              value={current}
              onChange={(e) => ctx.onSetField(row, f, e.target.value || null)}
            >
              {fieldOptions(f, current)}
            </select>
          );
        }
        return (
          <span key={f.id} className={quiet}>
            {valueText(f, value)}
          </span>
        );
      })}
      {view.lastNote && <span className={quiet}>{row.last_note}</span>}
      {view.lastContacted && (
        <span className={cn(quiet, 'text-right tabular-nums')}>{row.last_contacted && lastContactedText(row.last_contacted, now)}</span>
      )}
      <span className="relative z-10 -mr-1.5 flex items-center justify-end">
        <Actions row={row} />
      </span>
    </div>
  );
}

/** A row in select mode (§5.4): the whole row toggles, by pointer or by Space and Enter. */
export function SelectRow({ row, selected, table, onToggle }: { row: ContactListRow; selected: boolean; table: boolean; onToggle: (id: string) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={() => Date.now() >= ignoreTapsUntil && onToggle(row.id)}
      className={cn(
        'relative flex h-full w-full cursor-pointer items-center text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 aria-checked:bg-accent/60',
        table ? 'gap-4 border-b border-border px-4 text-sm' : 'gap-3 px-4 after:absolute after:right-0 after:bottom-0 after:left-[3.75rem] after:h-px after:bg-border',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex shrink-0 items-center justify-center border-[1.5px] transition-colors',
          table ? 'size-[1.125rem] rounded-[0.3125rem]' : 'size-7 rounded-full',
          selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong bg-card',
        )}
      >
        {selected && (
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={table ? 'size-3' : 'size-4'}>
            <path d="m2.5 6.2 2.4 2.4 4.6-5" />
          </svg>
        )}
      </span>
      {table ? (
        <>
          <span className="min-w-0 shrink truncate font-medium">{row.full_name}</span>
          {row.phone && <span className="truncate text-muted-foreground tabular-nums">{formatPhone(row.phone_normalised ?? row.phone, null)}</span>}
        </>
      ) : (
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-medium">{row.full_name}</span>
          {row.phone && <span className="block truncate text-sm text-muted-foreground tabular-nums">{formatPhone(row.phone_normalised ?? row.phone, null)}</span>}
        </span>
      )}
    </button>
  );
}

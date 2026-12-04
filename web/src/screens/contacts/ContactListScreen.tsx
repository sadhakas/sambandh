import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, Check, Hash, Phone, Plus, Search, StickyNote, UserRound, X } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { SkeletonRows } from '@/components/Skeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { VirtualList } from '@/components/VirtualList';
import { WhatsAppIcon } from '@/components/WhatsAppIcon';
import {
  activeFilterCount,
  fieldDateText,
  filterFromParams,
  filterToParams,
  lastContactedText,
  listContacts,
  loadFilterChoices,
  memberNames,
  type ContactFilter,
  type ContactListRow,
  type FieldChoice,
  type ListExtras,
} from '@/contacts';
import { BlankState } from '@/components/BlankState';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { setContactFieldValue } from '@/mutations';
import { contactsBlank, DEFAULT_LIST_VIEW, scopeAccess, type ListView } from '@/runtime';
import { formatPhone, telHref, whatsappHref } from '@/phone';
import { NoOrgState, PageHeader, useDownload, useLocalQuery, useScope, useSession } from '@/shell';
import { useAction } from '../useAction';
import { MoveContactsSheet } from './MoveContactsSheet';
import { BulkEditPanel } from './BulkEditPanel';
import { ContactFilters, ViewMenu } from './ContactFilters';


const rowAction =
  'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 transition hover:bg-muted active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none';

const propChip = 'inline-flex h-7 max-w-56 shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 text-xs whitespace-nowrap';

function parseValues(json: string | null | undefined): Record<string, unknown> {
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

interface RowContext {
  now: Date;
  view: ListView;
  fields: Map<string, FieldChoice>;
  nameOf: ((id: string) => string) | undefined;
  onSetField: (row: ContactListRow, field: FieldChoice, value: string | null) => void;
  onHold: (id: string) => void;
}

/** Which lines one row shows. The row and its height both come from this, so they always agree. */
function rowShape(row: ContactListRow, ctx: Pick<RowContext, 'view' | 'fields' | 'nameOf'>) {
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
function rowHeight(shape: ReturnType<typeof rowShape>, photo: boolean): number {
  const text = 24 + (shape.details ? 20 : 0) + (shape.note ? 20 : 0);
  return Math.max(photo ? 68 : 56, 28 + text) + (shape.chips ? 36 : 0);
}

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

/** A select field changed right from the row (editors only, §7.1 UX). */
function SelectProp({ row, field, value, onSet }: { row: ContactListRow; field: FieldChoice; value: unknown; onSet: RowContext['onSetField'] }) {
  const current = typeof value === 'string' ? value : '';
  const known = field.options.some((o) => o.id === current);
  return (
    <label className={cn(propChip, 'relative pr-0 transition-colors hover:bg-border', current && 'bg-accent text-accent-foreground')}>
      <span className="opacity-70">{field.name}</span>
      <select
        aria-label={`${field.name} for ${row.full_name}`}
        className="h-7 max-w-36 truncate bg-transparent pr-6 pl-0.5 text-xs font-medium focus-visible:outline-none"
        value={current}
        onChange={(e) => onSet(row, field, e.target.value || null)}
      >
        <option value="">—</option>
        {field.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
        {current && !known && <option value={current}>(archived option)</option>}
      </select>
    </label>
  );
}

/** A contact row: the name opens it; Call and WhatsApp act straight from the list (§3.6). */
function ContactRow({ row, ctx }: { row: ContactListRow; ctx: RowContext }) {
  const { session } = useSession();
  const { view, now } = ctx;
  const last = view.lastContacted && row.last_contacted ? lastContactedText(row.last_contacted, now) : null;
  const details = [
    view.about && (row.about || (row.phone && formatPhone(row.phone_normalised ?? row.phone, null))),
    view.level && row.level_name,
    last,
  ]
    .filter(Boolean)
    .join(' · ');
  const whatsapp = whatsappHref(row.phone_normalised);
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
    <div {...hold} className="flex h-full flex-col justify-center border-b border-border hover:bg-muted/50">
      <div className="flex min-h-0 items-center gap-1 pr-2">
        <Link
          to={`/contacts/${row.id}`}
          viewTransition
          aria-keyshortcuts="x"
          data-row-link
          draggable={false}
          className="flex min-w-0 flex-1 items-center gap-3 py-1 pl-4 select-none [-webkit-touch-callout:none] focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          {view.photo && <Avatar name={row.full_name} />}
          <span className="min-w-0 flex-1">
            <span className="block truncate leading-6 font-medium">{row.full_name}</span>
            {details && (
              <span className="block truncate text-sm leading-5 text-muted-foreground" data-testid="row-details">
                {details}
              </span>
            )}
            {note && (
              <span className="flex items-center gap-1 truncate text-sm leading-5 text-foreground/70">
                <StickyNote aria-hidden className="size-3.5 shrink-0 opacity-60" />
                <span className="truncate">{row.last_note}</span>
              </span>
            )}
          </span>
        </Link>
        {row.phone && (
          <a
            href={telHref(row.phone, row.phone_normalised)}
            aria-label={`Call ${row.full_name}`}
            onClick={() => session.startCall(row.id, row.phone ?? '')}
            className={`${rowAction} text-primary`}
          >
            <Phone aria-hidden className="size-[18px]" />
          </a>
        )}
        {whatsapp && (
          <a href={whatsapp} target="_blank" rel="noreferrer noopener" aria-label={`WhatsApp ${row.full_name}`} className={rowAction}>
            <WhatsAppIcon />
          </a>
        )}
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

/** A row in select mode (§5.4): the whole row toggles, by pointer or by Space and Enter. */
function SelectRow({ row, selected, onToggle }: { row: ContactListRow; selected: boolean; onToggle: (id: string) => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={() => Date.now() >= ignoreTapsUntil && onToggle(row.id)}
      className="flex h-full w-full items-center gap-3 border-b border-border px-4 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      <span
        aria-hidden
        className={`flex size-5 shrink-0 items-center justify-center rounded border ${selected ? 'border-primary bg-primary text-primary-foreground' : 'border-foreground/30'}`}
      >
        {selected && <Check className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{row.full_name}</span>
        {row.phone && <span className="block truncate text-sm text-muted-foreground">{row.phone}</span>}
      </span>
    </button>
  );
}

/** §3.6: the current org's contacts from the local db, searched and filtered, virtualised. */
export function ContactListScreen() {
  const { org, pool } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const poolId = pool?.id ?? null;
  const [params, setParams] = useSearchParams();
  const paramKey = params.toString();
  const filter = useMemo(() => filterFromParams(new URLSearchParams(paramKey)), [paramKey]);
  const setFilter = useCallback((f: ContactFilter) => setParams(filterToParams(f), { replace: true }), [setParams]);

  // Search text is typed into local state; the address follows, the query lags behind typing.
  const [text, setText] = useState(filter.text);
  useEffect(() => {
    if (text !== filter.text) setFilter({ ...filter, text });
  }, [text, filter, setFilter]);
  const query = useDeferredValue(filter);

  // Levels, tags, fields and groups belong to one org: filters do not carry over to another.
  const lastOrg = useRef(orgId);
  useEffect(() => {
    if (lastOrg.current && orgId && lastOrg.current !== orgId) {
      setText('');
      setParams(new URLSearchParams(), { replace: true });
    }
    lastOrg.current = orgId;
  }, [orgId, setParams]);

  // Bulk selection (§5.4) holds contact ids; it survives filtering so a list can be built up.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const userId = session.accountId;
  const toggle = useCallback(
    (id: string) =>
      setSelected((s) => {
        const next = new Set(s);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  const stopSelecting = () => {
    setSelecting(false);
    setBulkOpen(false);
    setSelected(new Set());
  };
  // Another org: its contacts were not selected (adjusted while rendering, not in an effect).
  const [selectionOrg, setSelectionOrg] = useState(orgId);
  if (selectionOrg !== orgId) {
    setSelectionOrg(orgId);
    stopSelecting();
  }

  const filtersOn = activeFilterCount(filter);

  // What each row shows, per account and org on this device.
  const [viewOf, setViewOf] = useState(() => ({ orgId, view: orgId ? session.listView(orgId) : DEFAULT_LIST_VIEW }));
  if (viewOf.orgId !== orgId) setViewOf({ orgId, view: orgId ? session.listView(orgId) : DEFAULT_LIST_VIEW });
  const view = viewOf.view;
  const changeView = (next: ListView) => {
    setViewOf({ orgId, view: next });
    if (orgId) session.setListView(orgId, next);
  };
  const extrasKey = `${view.lastNote}|${view.tags}|${view.fields.join(',')}`;
  const extras = useMemo<ListExtras>(() => {
    const [lastNote, tags, fields] = extrasKey.split('|');
    return { lastNote: lastNote === 'true', tags: tags === 'true', fields: fields ? fields.split(',') : [] };
  }, [extrasKey]);

  const rowsQuery = useCallback(
    (db: LocalDb) => (orgId ? listContacts(db, { orgId, poolId, userId }, query, extras) : Promise.resolve([])),
    [orgId, poolId, userId, query, extras],
  );
  const wantNames = view.assignee;
  const namesQuery = useCallback(
    (db: LocalDb) => (orgId && wantNames ? memberNames(db, orgId, userId) : Promise.resolve(undefined)),
    [orgId, userId, wantNames],
  );
  const { data: nameOf } = useLocalQuery(namesQuery);
  const choicesQuery = useCallback(
    (db: LocalDb) =>
      orgId ? loadFilterChoices(db, orgId) : Promise.resolve({ levels: [], tags: [], flags: [], groups: [], fields: [] }),
    [orgId],
  );
  const { data: rows } = useLocalQuery(rowsQuery);
  const { data: choices } = useLocalQuery(choicesQuery);
  const { run } = useAction();
  const fields = useMemo(() => new Map((choices?.fields ?? []).map((f) => [f.id, f])), [choices]);
  const onSetField = (row: ContactListRow, field: FieldChoice, value: string | null) => {
      const before = parseValues(row.field_json)[field.id];
      const previous = typeof before === 'string' ? before : null;
      const label = field.options.find((o) => o.id === value)?.label;
      void run(
        'set_contact_field_value',
        (ctx) => setContactFieldValue(ctx, row.id, field.id, value),
        label ? `${field.name}: ${label} for ${row.full_name}` : `${field.name} cleared for ${row.full_name}`,
        (ctx) => setContactFieldValue(ctx, row.id, field.id, previous),
      );
  };
  const access = scopeAccess(org, pool);
  const canAdd = access.canCreateContact;
  const canSelect = canAdd;
  // Press and hold (or right-click, or x) on a row starts selecting with that row (§5.4).
  const onHold = (id: string) => {
    if (!canSelect) return;
    setSelecting(true);
    setSelected((s) => (s.has(id) ? s : new Set([...s, id])));
  };
  const rowCtx: RowContext = { now: new Date(), view, fields, nameOf, onSetField, onHold };
  const heightOf = useMemo(
    () => (r: ContactListRow) => rowHeight(rowShape(r, { view, fields, nameOf }), view.photo),
    [view, fields, nameOf],
  );

  // UX only (§7.1): creating needs editor or admin in the chosen pool, or in any of the org's pools.

  const download = useDownload();
  const narrowed = Boolean(filter.text.trim()) || filtersOn > 0 || filter.mine;
  const n = rows?.length;

  const title = <PageHeader titleId="contacts-title" title="Contacts" />;
  if (!org)
    return (
      <section className="mx-auto max-w-3xl" aria-labelledby="contacts-title">
        {title}
        <NoOrgState />
      </section>
    );

  return (
    <section className="mx-auto max-w-3xl pb-24 md:pb-8" aria-labelledby="contacts-title">
      <PageHeader titleId="contacts-title" title="Contacts">
        {n !== undefined && (
          <span data-testid="contact-count" role="status" className="mt-0.5 text-sm whitespace-nowrap text-muted-foreground">
            {n}
            <span className="sr-only"> {n === 1 ? 'contact' : 'contacts'}</span>
          </span>
        )}
      </PageHeader>
      <div className="flex flex-col gap-3 p-4 pb-2">
        {selecting && !bulkOpen && (
          <div
            role="toolbar"
            aria-label="Selection"
            className="rise-in sticky top-16 z-20 flex flex-wrap items-center gap-1.5 rounded-2xl border border-border bg-card/95 p-1.5 text-sm shadow-lg backdrop-blur"
          >
            <Button variant="ghost" size="icon-sm" aria-label="Done selecting" onClick={stopSelecting}>
              <X aria-hidden className="size-4" />
            </Button>
            <span data-testid="selected-count" role="status" className="mr-auto font-medium whitespace-nowrap">
              {selected.size} selected
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={!rows || rows.length === 0}
              onClick={() =>
                setSelected((s) =>
                  rows && rows.every((r) => s.has(r.id)) ? new Set() : new Set([...s, ...(rows ?? []).map((r) => r.id)]),
                )
              }
            >
              {rows && rows.length > 0 && rows.every((r) => selected.has(r.id)) ? 'None' : `All ${rows?.length ?? 0}`}
            </Button>
            {access.orgAdmin && pool && org.pools.length > 1 && (
              <Button variant="outline" size="sm" disabled={selected.size === 0} onClick={() => setMoveOpen(true)}>
                <ArrowRightLeft aria-hidden className="size-4" />
                Move to pool
              </Button>
            )}
            <Button size="sm" disabled={selected.size === 0} onClick={() => setBulkOpen(true)}>
              Change selected
            </Button>
          </div>
        )}
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search contacts"
            placeholder="Search name, about, phone, email, tag"
            className="h-11 rounded-2xl pl-10"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {choices && (
          <ContactFilters
            filter={filter}
            choices={choices}
            onChange={setFilter}
            view={<ViewMenu view={view} fields={choices.fields} onChange={changeView} />}
          />
        )}
      </div>
      {bulkOpen ? (
        <BulkEditPanel
          orgId={org.id}
          selected={selected}
          onClose={(done) => (done ? stopSelecting() : setBulkOpen(false))}
        />
      ) : rows === undefined ? (
        <SkeletonRows label="Loading contacts…" />
      ) : rows.length === 0 ? (
        <BlankState blank={contactsBlank(access, { narrowed, downloading: download.downloading, poolChosen: pool !== null })} />
      ) : (
        <VirtualList
          items={rows}
          rowHeight={selecting ? 68 : heightOf}
          label="Contacts"
          getKey={(r) => r.id}
          renderRow={(r) =>
            selecting ? <SelectRow row={r} selected={selected.has(r.id)} onToggle={toggle} /> : <ContactRow row={r} ctx={rowCtx} />
          }
        />
      )}
      {canAdd && !selecting && (
        <Link
          to="/contacts/new"
          viewTransition
          aria-label="Add contact"
          className="pop-in fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 inline-flex size-14 items-center justify-center gap-2 rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/30 transition hover:brightness-110 hover:shadow-xl active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none md:right-8 md:bottom-8 md:h-12 md:w-auto md:px-5"
        >
          <Plus aria-hidden className="size-6 md:size-5" />
          <span className="hidden font-medium md:inline">Add contact</span>
        </Link>
      )}
      {pool && (
        <MoveContactsSheet
          open={moveOpen}
          contactIds={[...selected]}
          from={pool}
          pools={org.pools}
          onClose={(moved) => {
            setMoveOpen(false);
            if (moved) stopSelecting();
          }}
        />
      )}
    </section>
  );
}

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, FileUp, Plus, Search, SearchX, Users, X } from 'lucide-react';
import { SkeletonRows } from '@/components/Skeleton';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { VirtualList } from '@/components/VirtualList';
import {
  activeFilterCount,
  filterFromParams,
  filterToParams,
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
import { useMedia } from '@/lib/useMedia';
import { setContactFieldValue } from '@/mutations';
import { contactsBlank, DEFAULT_LIST_VIEW, scopeAccess, type ListView } from '@/runtime';
import { NoOrgState, PageActions, PageHeader, useDownload, useLocalQuery, useScope, useSession } from '@/shell';
import { useAction } from '../useAction';
import { MoveContactsSheet } from './MoveContactsSheet';
import { BulkEditPanel } from './BulkEditPanel';
import { ContactFilters, ViewMenu } from './ContactFilters';
import {
  ContactRow,
  parseValues,
  rowHeight,
  rowShape,
  SELECT_ROW,
  SelectRow,
  shownFields,
  TABLE_ROW,
  tableColumns,
  TableHead,
  TableRow,
  type RowContext,
} from './listRows';

/** Where the default columns fit beside the sidebar; narrower windows get the two-line rows. */
const TABLE = '(min-width: 70rem)';

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));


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
  const table = useMedia(TABLE);
  const rowCtx: RowContext = { now: new Date(), view, fields, nameOf, canSelect, onSetField, onHold };
  const heightOf = useMemo(
    () => (r: ContactListRow) => rowHeight(rowShape(r, { view, fields, nameOf }), view.photo),
    [view, fields, nameOf],
  );
  const columns = useMemo(() => tableColumns(view, shownFields(view, fields)), [view, fields]);

  // "/" jumps to the search box, as in most lists with a keyboard.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      search.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const download = useDownload();
  const narrowed = Boolean(filter.text.trim()) || filtersOn > 0 || filter.mine;
  const n = rows?.length;

  if (!org)
    return (
      <section aria-labelledby="contacts-title">
        <PageHeader titleId="contacts-title" title="Contacts" />
        <NoOrgState />
      </section>
    );

  const allSelected = Boolean(rows && rows.length > 0 && rows.every((r) => selected.has(r.id)));
  return (
    <section className="flex flex-col pb-28 md:px-8 md:pt-5 md:pb-24" aria-labelledby="contacts-title">
      <PageHeader titleId="contacts-title" title="Contacts">
        {n !== undefined && (
          <span data-testid="contact-count" role="status" className="mt-0.5 text-sm whitespace-nowrap text-muted-foreground tabular-nums">
            {n}
            <span className="sr-only"> {n === 1 ? 'contact' : 'contacts'}</span>
          </span>
        )}
      </PageHeader>
      {canAdd && (
        <PageActions>
          <Link to="/contacts/import" viewTransition className={cn(buttonVariants({ variant: 'outline' }), 'max-lg:hidden')}>
            <FileUp aria-hidden className="size-4" />
            Import
          </Link>
          <Link to="/contacts/new" viewTransition className={cn(buttonVariants(), 'max-md:hidden')}>
            <Plus aria-hidden className="size-4" />
            Add contact
          </Link>
        </PageActions>
      )}
      <div className={cn('flex flex-col gap-2.5 px-4 pt-3 pb-3 md:px-0 md:pt-0 lg:flex-row lg:items-center lg:gap-3 lg:pb-4', bulkOpen && 'hidden')}>
        <div className="relative lg:w-80 lg:shrink-0">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-subtle mouse:left-2.5 mouse:size-4" />
          <Input
            ref={search}
            type="search"
            enterKeyHint="search"
            aria-label="Search contacts"
            aria-keyshortcuts="/"
            placeholder="Search name, phone, about, tag"
            className="pr-9 pl-10 mouse:pl-8.5"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (text ? setText('') : e.currentTarget.blur())}
          />
          {text ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setText('');
                search.current?.focus();
              }}
              className="absolute top-1/2 right-1 inline-flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2 mouse:size-7"
            >
              <X aria-hidden className="size-4" />
            </button>
          ) : (
            <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>
          )}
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
        <BulkEditPanel orgId={org.id} selected={selected} onClose={(done) => (done ? stopSelecting() : setBulkOpen(false))} />
      ) : (
        <div className="surface max-md:rounded-none max-md:border-y max-md:border-border max-md:shadow-none lg:overflow-clip">
          {rows === undefined ? (
            <SkeletonRows label="Loading contacts…" rows={8} />
          ) : rows.length === 0 ? (
            <BlankState
              icon={narrowed ? SearchX : Users}
              blank={contactsBlank(access, { narrowed, downloading: download.downloading, poolChosen: pool !== null })}
              className="py-16"
              action={
                narrowed ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setText('');
                      setParams(new URLSearchParams(), { replace: true });
                    }}
                  >
                    Clear search and filters
                  </Button>
                ) : (
                  canAdd && (
                    <Link to="/contacts/new" viewTransition className={buttonVariants()}>
                      <Plus aria-hidden className="size-4" />
                      Add contact
                    </Link>
                  )
                )
              }
            />
          ) : (
            <>
              {table && !selecting && <TableHead view={view} fields={shownFields(view, fields)} columns={columns} />}
              <VirtualList
                items={rows}
                rowHeight={selecting ? (table ? TABLE_ROW : SELECT_ROW) : table ? TABLE_ROW : heightOf}
                label="Contacts"
                getKey={(r) => r.id}
                renderRow={(r) =>
                  selecting ? (
                    <SelectRow row={r} table={table} selected={selected.has(r.id)} onToggle={toggle} />
                  ) : table ? (
                    <TableRow row={r} ctx={rowCtx} columns={columns} />
                  ) : (
                    <ContactRow row={r} ctx={rowCtx} />
                  )
                }
              />
            </>
          )}
        </div>
      )}
      {selecting && !bulkOpen && (
        <div
          role="toolbar"
          aria-label="Selection"
          className="rise-in fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-xl flex-wrap items-center gap-1.5 rounded-2xl bg-popover p-1.5 text-sm shadow-float md:bottom-6 md:left-[calc(var(--sidebar-w)+0.75rem)]"
        >
          <Button variant="ghost" size="icon-sm" aria-label="Done selecting" onClick={stopSelecting}>
            <X aria-hidden className="size-4" />
          </Button>
          <span data-testid="selected-count" role="status" className="mr-auto font-medium whitespace-nowrap tabular-nums">
            {selected.size} selected
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={!rows || rows.length === 0}
            onClick={() => setSelected((s) => (allSelected ? new Set() : new Set([...s, ...(rows ?? []).map((r) => r.id)])))}
          >
            {allSelected ? 'None' : `All ${rows?.length ?? 0}`}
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
      {canAdd && !selecting && (
        <Link
          to="/contacts/new"
          viewTransition
          aria-label="Add contact"
          className="pop-in fixed right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 inline-flex size-14 items-center justify-center rounded-[1.125rem] bg-primary text-primary-foreground shadow-lg ring-1 ring-primary-hover transition hover:bg-primary-hover active:scale-95 focus-visible:outline-2 motion-reduce:transition-none md:hidden"
        >
          <Plus aria-hidden className="size-6" />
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

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArrowRightLeft,
  Check,
  ListChecks,
  MessageCircle,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Smartphone,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { SkeletonRows } from '@/components/Skeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { VirtualList } from '@/components/VirtualList';
import {
  activeFilterCount,
  EMPTY_FILTER,
  filterFromParams,
  filterToParams,
  lastContactedText,
  listContacts,
  loadFilterChoices,
  type ContactFilter,
  type ContactListRow,
} from '@/contacts';
import { BlankState } from '@/components/BlankState';
import type { LocalDb } from '@/db/local';
import { phoneImportMode } from '@/device';
import { contactsBlank, scopeAccess } from '@/runtime';
import { formatPhone, telHref, whatsappHref } from '@/phone';
import { NoOrgState, useDownload, useLocalQuery, useScope, useSession } from '@/shell';
import { MoveContactsSheet } from './MoveContactsSheet';
import { BulkEditPanel } from './BulkEditPanel';
import { ContactFilters } from './ContactFilters';

const ROW_HEIGHT = 68;

const rowAction =
  'inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 transition hover:bg-muted active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none';

/** A contact row: the name opens it; Call and WhatsApp act straight from the list (§3.6). */
function ContactRow({ row, now }: { row: ContactListRow; now: Date }) {
  const { session } = useSession();
  const last = row.last_contacted ? lastContactedText(row.last_contacted, now) : null;
  const details = [row.about || (row.phone && formatPhone(row.phone_normalised ?? row.phone, null)), row.level_name, last].filter(Boolean).join(' · ');
  const whatsapp = whatsappHref(row.phone_normalised);
  return (
    <div className="flex h-full items-center gap-1 border-b border-border pr-2 hover:bg-muted/60">
      <Link
        to={`/contacts/${row.id}`}
        viewTransition
        className="flex h-full min-w-0 flex-1 items-center gap-3 pl-4 focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <Avatar name={row.full_name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{row.full_name}</span>
          {details && (
            <span className="block truncate text-sm text-muted-foreground" data-testid="row-details">
              {details}
            </span>
          )}
        </span>
      </Link>
      {row.phone && (
        <a
          href={telHref(row.phone, row.phone_normalised)}
          aria-label={`Call ${row.full_name}`}
          onClick={() => session.startCall(row.id, row.phone ?? '')}
          className={rowAction}
        >
          <Phone aria-hidden className="size-[18px]" />
        </a>
      )}
      {whatsapp && (
        <a
          href={whatsapp}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={`WhatsApp ${row.full_name}`}
          className={`${rowAction} text-emerald-700 dark:text-emerald-300`}
        >
          <MessageCircle aria-hidden className="size-[18px]" />
        </a>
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
      onClick={() => onToggle(row.id)}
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

const linkButton =
  'inline-flex h-9 shrink-0 items-center gap-1.5 self-center rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2';

/** §3.6: the current org's contacts from the local db, searched and filtered, virtualised. */
export function ContactListScreen() {
  const { org, pool } = useScope();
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
  const userId = useSession().session.accountId;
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

  const [showFilters, setShowFilters] = useState(() => activeFilterCount(filter) > 0);
  const filtersOn = activeFilterCount(filter);

  const rowsQuery = useCallback(
    (db: LocalDb) => (orgId ? listContacts(db, { orgId, poolId, userId }, query) : Promise.resolve([])),
    [orgId, poolId, userId, query],
  );
  const choicesQuery = useCallback(
    (db: LocalDb) =>
      orgId ? loadFilterChoices(db, orgId) : Promise.resolve({ levels: [], tags: [], flags: [], groups: [], fields: [] }),
    [orgId],
  );
  const { data: rows } = useLocalQuery(rowsQuery);
  const { data: choices } = useLocalQuery(choicesQuery);
  const now = new Date();

  // UX only (§7.1): creating needs editor or admin in the chosen pool, or in any of the org's pools.
  const access = scopeAccess(org, pool);
  const canAdd = access.canCreateContact;
  // §0.2: the phone's address book in the Android app, the Contact Picker where the browser
  // has it; never on iPhone or iPad (CSV there).
  const fromPhone = useMemo(() => {
    const mode = phoneImportMode();
    return mode === 'native' || mode === 'picker';
  }, []);
  const download = useDownload();
  const narrowed = Boolean(filter.text.trim()) || filtersOn > 0 || filter.mine;
  const n = rows?.length;

  if (!org)
    return (
      <section className="mx-auto max-w-3xl" aria-labelledby="contacts-title">
        <h1 id="contacts-title" className="px-4 pt-4 text-lg font-semibold">
          Contacts
        </h1>
        <NoOrgState />
      </section>
    );

  return (
    <section className="mx-auto max-w-3xl" aria-labelledby="contacts-title">
      <div className="flex flex-col gap-3 p-4 pb-2">
        <div className="flex items-baseline justify-between gap-2">
          <h1 id="contacts-title" className="text-lg font-semibold">
            Contacts
          </h1>
          {n !== undefined && (
            <span data-testid="contact-count" role="status" className="text-sm text-muted-foreground">
              {n} {n === 1 ? 'contact' : 'contacts'}
            </span>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Link to="/contacts/archive" className={`${linkButton} border border-border bg-card hover:bg-muted`}>
              <Archive aria-hidden className="size-4" />
              <span className="sr-only sm:not-sr-only">Archive</span>
            </Link>
            {canAdd && (
              <>
                {fromPhone && (
                  <Link to="/contacts/from-phone" className={`${linkButton} border border-border bg-card hover:bg-muted`}>
                    <Smartphone aria-hidden className="size-4" />
                    <span className="sr-only sm:not-sr-only">From phone</span>
                  </Link>
                )}
                <Link to="/contacts/import" className={`${linkButton} border border-border bg-card hover:bg-muted`}>
                  <Upload aria-hidden className="size-4" />
                  <span className="sr-only sm:not-sr-only">Import</span>
                </Link>
                <Button variant="outline" size="sm" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
                  <ListChecks aria-hidden className="size-4 sm:mr-1.5" />
                  <span className="sr-only sm:not-sr-only">Select</span>
                </Button>
                <Link to="/contacts/new" className={`${linkButton} bg-primary text-primary-foreground hover:opacity-90`}>
                  <Plus aria-hidden className="size-4" />
                  Add contact
              </Link>
              </>
            )}
          </div>
        </div>
        {selecting && !bulkOpen && (
          <div role="toolbar" aria-label="Selection" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 p-2 text-sm">
            <span data-testid="selected-count" role="status" className="font-medium">
              {selected.size} selected
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!rows || rows.length === 0}
              onClick={() => setSelected((s) => new Set([...s, ...(rows ?? []).map((r) => r.id)]))}
            >
              Select all {rows?.length ?? 0} shown
            </Button>
            <Button variant="outline" size="sm" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
              Clear
            </Button>
            {access.orgAdmin && pool && org.pools.length > 1 && (
              <Button variant="outline" size="sm" className="ml-auto" disabled={selected.size === 0} onClick={() => setMoveOpen(true)}>
                <ArrowRightLeft aria-hidden className="size-4" />
                Move to pool
              </Button>
            )}
            <Button
              size="sm"
              className={access.orgAdmin && pool && org.pools.length > 1 ? '' : 'ml-auto'}
              disabled={selected.size === 0}
              onClick={() => setBulkOpen(true)}
            >
              Change selected
            </Button>
            <Button variant="outline" size="sm" onClick={stopSelecting}>
              Done
            </Button>
          </div>
        )}
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search contacts"
              placeholder="Search name, about, phone, email, tag"
              className="pl-9"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <Button variant={filter.mine ? 'default' : 'outline'} aria-pressed={filter.mine} onClick={() => setFilter({ ...filter, mine: !filter.mine })}>
            <UserCheck aria-hidden className="size-4" />
            Mine
          </Button>
          <Button
            variant="outline"
            aria-expanded={showFilters}
            aria-controls="contact-filters"
            onClick={() => setShowFilters((s) => !s)}
          >
            <SlidersHorizontal aria-hidden className="size-4 sm:mr-2" />
            <span className="sr-only sm:not-sr-only">Filters</span>
            {filtersOn > 0 && <span className="ml-1">({filtersOn})</span>}
          </Button>
        </div>
        <div id="contact-filters" hidden={!showFilters}>
          {showFilters && choices && <ContactFilters filter={filter} choices={choices} onChange={setFilter} />}
        </div>
        {!showFilters && filtersOn > 0 && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>
              {filtersOn} {filtersOn === 1 ? 'filter' : 'filters'} on
            </span>
            <Button variant="outline" size="sm" onClick={() => setFilter({ ...EMPTY_FILTER, text: filter.text })}>
              <X aria-hidden className="mr-1 size-3" />
              Clear
            </Button>
          </div>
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
        <VirtualList items={rows} rowHeight={ROW_HEIGHT} label="Contacts" getKey={(r) => r.id} renderRow={(r) =>
            selecting ? <SelectRow row={r} selected={selected.has(r.id)} onToggle={toggle} /> : <ContactRow row={r} now={now} />
          }
        />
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

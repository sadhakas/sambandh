import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Search, SlidersHorizontal, X } from 'lucide-react';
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
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope } from '@/shell';
import { ContactFilters } from './ContactFilters';

const ROW_HEIGHT = 64;

function ContactRow({ row, now }: { row: ContactListRow; now: Date }) {
  const details = [row.phone, row.level_name].filter(Boolean).join(' · ');
  const last = lastContactedText(row.last_contacted, now);
  return (
    <Link
      to={`/contacts/${row.id}`}
      className="flex h-full items-center gap-3 border-b border-border px-4 hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{row.full_name}</span>
        {details && <span className="block truncate text-sm text-neutral-600">{details}</span>}
      </span>
      <span className="shrink-0 text-right text-xs text-neutral-600" data-testid="last-contacted">
        <span className="block">Last contacted</span>
        <span className="block font-medium text-neutral-800">{last}</span>
      </span>
    </Link>
  );
}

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

  const [showFilters, setShowFilters] = useState(() => activeFilterCount(filter) > 0);
  const filtersOn = activeFilterCount(filter);

  const rowsQuery = useCallback(
    (db: LocalDb) => (orgId ? listContacts(db, { orgId, poolId }, query) : Promise.resolve([])),
    [orgId, poolId, query],
  );
  const choicesQuery = useCallback(
    (db: LocalDb) =>
      orgId ? loadFilterChoices(db, orgId) : Promise.resolve({ levels: [], tags: [], flags: [], groups: [], fields: [] }),
    [orgId],
  );
  const { data: rows } = useLocalQuery(rowsQuery);
  const { data: choices } = useLocalQuery(choicesQuery);
  const now = new Date();

  // UX only (§7.1): creating needs editor or admin in one of the org's active pools.
  const canAdd = org?.pools.some((p) => p.role !== 'viewer') ?? false;
  const narrowed = Boolean(filter.text.trim()) || filtersOn > 0;
  const n = rows?.length;

  return (
    <section className="mx-auto max-w-3xl" aria-labelledby="contacts-title">
      <div className="flex flex-col gap-3 p-4 pb-2">
        <div className="flex items-baseline justify-between gap-2">
          <h1 id="contacts-title" className="text-lg font-semibold">
            Contacts
          </h1>
          {n !== undefined && (
            <span data-testid="contact-count" role="status" className="text-sm text-neutral-600">
              {n} {n === 1 ? 'contact' : 'contacts'}
            </span>
          )}
          {canAdd && (
            <Link
              to="/contacts/new"
              className="ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 self-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <Plus aria-hidden className="size-4" />
              Add contact
            </Link>
          )}
        </div>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-500" />
            <Input
              type="search"
              aria-label="Search contacts"
              placeholder="Search name, phone, email, tag"
              className="pl-9"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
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
          <div className="flex items-center gap-2 text-sm text-neutral-600">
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
      {!org ? (
        <p className="p-4 text-sm text-neutral-600">No organisation yet.</p>
      ) : rows === undefined ? (
        <p role="status" className="p-4 text-sm text-neutral-600">
          Loading contacts…
        </p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-neutral-600">{narrowed ? 'No contacts match.' : 'No contacts yet.'}</p>
      ) : (
        <VirtualList items={rows} rowHeight={ROW_HEIGHT} label="Contacts" getKey={(r) => r.id} renderRow={(r) => <ContactRow row={r} now={now} />} />
      )}
    </section>
  );
}

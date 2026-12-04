import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { loadArchive, loadArchivedPool, type ArchivedContact, type ArchivedPoolSummary } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { NoOrgState, useLocalQuery, useScope, useSession } from '@/shell';
import { Badge, fieldClass, OfflineNote, shortDate } from '../admin/parts';
import { useOnline } from '../admin/useAdminAction';
import { ArchiveActions } from './ArchiveActions';

const backLink = 'inline-flex items-center gap-1 text-sm text-muted-foreground underline focus-visible:outline-2';

function ArchivedRow({ contact }: { contact: ArchivedContact }) {
  const pools = contact.pools.map((p) => (p.archived ? `${p.name} (archived)` : p.name)).join(', ');
  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center" aria-label={contact.fullName}>
      <div className="min-w-0 flex-1">
        <Link to={`/contacts/${contact.id}`} className="block truncate font-medium underline-offset-2 hover:underline focus-visible:outline-2">
          {contact.fullName}
        </Link>
        <span className="block truncate text-sm text-muted-foreground">
          {[pools, contact.archivedAt ? `archived ${shortDate(contact.archivedAt)}` : 'archive not synced yet'].filter(Boolean).join(' · ')}
        </span>
      </div>
      <ArchiveActions
        contactId={contact.id}
        name={contact.fullName}
        choices={{ archived: true, canArchive: false, canRestore: contact.canRestore, canPurge: contact.canPurge }}
      />
    </li>
  );
}

function PoolRow({ pool }: { pool: ArchivedPoolSummary }) {
  return (
    <li>
      <Link
        to={`/contacts/archive/pools/${pool.id}`}
        className="flex items-center gap-2 p-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: pool.color }} />
        <span className="min-w-0 flex-1 truncate font-medium">{pool.name}</span>
        <span className="shrink-0 text-sm text-muted-foreground">
          {pool.contacts} {pool.contacts === 1 ? 'contact' : 'contacts'}
        </span>
      </Link>
    </li>
  );
}

/** §2.6, §3.3: archived contacts (restore, owner purge) and archived pools of the current org. */
export function ArchiveScreen() {
  const { org } = useScope();
  const userId = useSession().session.accountId;
  const online = useOnline();
  const [text, setText] = useState('');
  const orgId = org?.id;
  const query = useCallback((db: LocalDb) => (orgId ? loadArchive(db, orgId, userId, text) : Promise.resolve(null)), [orgId, userId, text]);
  const { data } = useLocalQuery(query);

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 p-4" aria-labelledby="archive-title">
      <div className="flex flex-col gap-1">
        <Link to="/contacts" className={backLink}>
          <ArrowLeft aria-hidden className="size-4" />
          Contacts
        </Link>
        <h1 id="archive-title" className="text-lg font-semibold">
          Archive
        </h1>
        {org && <p className="text-sm text-muted-foreground">{org.name}</p>}
      </div>
      {!org ? (
        <NoOrgState />
      ) : data === undefined || data === null ? (
        <LoadingState className="px-0">Loading archive…</LoadingState>
      ) : (
        <>
          {data.isOwner && !online && <OfflineNote>You are offline. Purging needs a connection; restoring works offline.</OfflineNote>}
          <section aria-labelledby="archived-contacts-title" className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="archived-contacts-title" className="text-base font-semibold">
                Archived contacts
              </h2>
              <span role="status" data-testid="archived-count" className="text-sm text-muted-foreground">
                {data.contacts.length} {data.contacts.length === 1 ? 'contact' : 'contacts'}
              </span>
            </div>
            <input
              type="search"
              aria-label="Search archived contacts"
              placeholder="Search by name"
              className={fieldClass}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {data.isOwner && (
              <p className="text-sm text-muted-foreground">As an owner you can purge an archived contact for good, for example on an erasure request.</p>
            )}
            {data.contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{text.trim() ? 'No archived contact has that name.' : 'No archived contacts.'}</p>
            ) : (
              <ul aria-label="Archived contacts" className="divide-y divide-border rounded-xl border border-border bg-card">
                {data.contacts.map((c) => (
                  <ArchivedRow key={c.id} contact={c} />
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="archived-pools-title" className="flex flex-col gap-2">
            <h2 id="archived-pools-title" className="text-base font-semibold">
              Archived pools
            </h2>
            {data.pools.length === 0 ? (
              <p className="text-sm text-muted-foreground">No archived pools.</p>
            ) : (
              <ul aria-label="Archived pools" className="divide-y divide-border rounded-xl border border-border bg-card">
                {data.pools.map((p) => (
                  <PoolRow key={p.id} pool={p} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}

/** §2.6: an archived pool's contacts, including those reachable only through the archive. */
export function ArchivedPoolScreen() {
  const { poolId = '' } = useParams();
  const userId = useSession().session.accountId;
  const query = useCallback((db: LocalDb) => loadArchivedPool(db, poolId, userId), [poolId, userId]);
  const { data } = useLocalQuery(query);

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 p-4" aria-labelledby={data ? 'archived-pool-title' : undefined}>
      <Link to="/contacts/archive" className={backLink}>
        <ArrowLeft aria-hidden className="size-4" />
        Archive
      </Link>
      {data === undefined ? (
        <LoadingState className="px-0">Loading pool…</LoadingState>
      ) : data === null ? (
        <BlankState className="px-0" blank={{ kind: 'empty', title: 'Pool not found', hint: 'It is not on this device.' }} />
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <h1 id="archived-pool-title" className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              <span aria-hidden className="size-3 rounded-full" style={{ backgroundColor: data.pool.color }} />
              <span className="break-words">{data.pool.name}</span>
              {data.pool.archived && <Badge>archived</Badge>}
            </h1>
            {data.pool.description && <p className="break-words text-sm text-muted-foreground">{data.pool.description}</p>}
          </div>
          <p className="text-sm text-muted-foreground">
            {data.pool.archived
              ? 'Pools are archived, never deleted. Its contacts stay in their other pools; those held only here are reachable through this page.'
              : 'This pool has been restored and shows in pool lists again.'}
            {data.managePools && (
              <>
                {' '}
                <Link to={`/org/pools/${data.pool.id}`} className="underline">
                  Pool settings
                </Link>
              </>
            )}
          </p>
          {data.contacts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active contacts in this pool.</p>
          ) : (
            <ul aria-label="Pool contacts" className="divide-y divide-border rounded-xl border border-border bg-card">
              {data.contacts.map((c) => (
                <li key={c.id}>
                  <Link
                    to={`/contacts/${c.id}`}
                    className="flex items-center gap-2 p-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{c.fullName}</span>
                    {c.onlyArchived && <Badge>only in archived pools</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

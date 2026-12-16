import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Archive, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Avatar } from '@/components/Avatar';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Page } from '@/components/Page';
import { Card, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { loadArchive, loadArchivedPool, type ArchivedContact, type ArchivedPoolSummary } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { NoOrgState, useLocalQuery, useScope, useSession, PageHeader } from '@/shell';
import { Badge, OfflineNote, shortDate } from '../admin/parts';
import { useOnline } from '../admin/useAdminAction';
import { ArchiveActions } from './ArchiveActions';

const COLUMNS = 'lg:grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8.5rem_minmax(8rem,auto)] lg:items-center lg:gap-x-4';
const rowLink =
  'flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 md:px-5 mouse:min-h-12';
const nameClass = 'min-w-0 flex-1 truncate text-[15px] font-medium mouse:text-sm';
const emptyClass = 'border-t border-border px-4 py-8 text-center text-sm text-muted-foreground md:px-5';

function ArchivedRow({ contact }: { contact: ArchivedContact }) {
  const pools = contact.pools.map((p) => (p.archived ? `${p.name} (archived)` : p.name)).join(', ');
  const when = contact.archivedAt ? `archived ${shortDate(contact.archivedAt)}` : 'archive not synced yet';
  return (
    <li className={`flex flex-col gap-2.5 px-4 py-3 md:px-5 ${COLUMNS}`} aria-label={contact.fullName}>
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={contact.fullName} className="opacity-80 grayscale-[0.35]" />
        <div className="min-w-0 flex-1">
          <Link
            to={`/contacts/${contact.id}`}
            className="block truncate rounded text-[15px] font-medium underline-offset-4 hover:underline focus-visible:outline-2 mouse:text-sm"
          >
            {contact.fullName}
          </Link>
          <span className="block truncate text-sm text-muted-foreground lg:hidden">{[pools, when].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      <span className="hidden truncate text-sm text-muted-foreground lg:block mouse:text-[13px]">{pools}</span>
      <span className="hidden truncate text-sm text-muted-foreground tabular-nums lg:block mouse:text-[13px]">{when}</span>
      <div className="flex min-w-0 pl-[3.25rem] lg:contents">
        <ArchiveActions
          className="lg:justify-end"
          contactId={contact.id}
          name={contact.fullName}
          choices={{ archived: true, canArchive: false, canRestore: contact.canRestore, canPurge: contact.canPurge }}
        />
      </div>
    </li>
  );
}

function PoolRow({ pool }: { pool: ArchivedPoolSummary }) {
  return (
    <li>
      <Link to={`/contacts/archive/pools/${pool.id}`} className={rowLink}>
        <span aria-hidden className="size-2.5 shrink-0 rounded-full ring-1 ring-black/5" style={{ backgroundColor: pool.color }} />
        <span className={nameClass}>{pool.name}</span>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums mouse:text-[13px]">
          {pool.contacts} {pool.contacts === 1 ? 'contact' : 'contacts'}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-subtle" />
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
    <Page role="region" aria-labelledby="archive-title">
      <PageHeader titleId="archive-title" title="Archive" back="/contacts" />
      {!org ? (
        <NoOrgState />
      ) : data === undefined || data === null ? (
        <LoadingState>Loading archive…</LoadingState>
      ) : (
        <>
          <p className="-mb-1 px-1 text-sm text-muted-foreground md:-mb-3">{org.name}</p>
          {data.isOwner && !online && <OfflineNote>You are offline. Purging needs a connection; restoring works offline.</OfflineNote>}
          <Card className="overflow-clip">
            <CardHeader
              titleId="archived-contacts-title"
              title="Archived contacts"
              description={data.isOwner && 'As an owner you can purge an archived contact for good, for example on an erasure request.'}
              action={
                <span role="status" data-testid="archived-count" className="text-sm text-muted-foreground tabular-nums mouse:text-[13px]">
                  {data.contacts.length} {data.contacts.length === 1 ? 'contact' : 'contacts'}
                </span>
              }
            />
            <div className="relative px-4 pb-4 md:px-5">
              <Search aria-hidden className="pointer-events-none absolute top-3.5 left-7 size-4 text-subtle md:left-8 mouse:top-2.5" />
              <Input
                type="search"
                aria-label="Search archived contacts"
                placeholder="Search by name"
                className="pl-9 mouse:pl-9"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            {data.contacts.length === 0 ? (
              <p className={emptyClass}>
                <Archive aria-hidden className="mx-auto mb-2 size-5 text-subtle" />
                {text.trim() ? 'No archived contact has that name.' : 'No archived contacts.'}
              </p>
            ) : (
              <>
                <div aria-hidden className={`hidden border-t border-border bg-muted/50 px-5 py-2 text-xs font-medium text-muted-foreground ${COLUMNS}`}>
                  <span>Name</span>
                  <span>Pools</span>
                  <span>Archived</span>
                  <span />
                </div>
                <ul aria-label="Archived contacts" className="divide-y divide-border border-t border-border">
                  {data.contacts.map((c) => (
                    <ArchivedRow key={c.id} contact={c} />
                  ))}
                </ul>
              </>
            )}
          </Card>
          <Card className="overflow-clip">
            <CardHeader titleId="archived-pools-title" title="Archived pools" />
            {data.pools.length === 0 ? (
              <p className={emptyClass}>No archived pools.</p>
            ) : (
              <ul aria-label="Archived pools" className="divide-y divide-border border-t border-border">
                {data.pools.map((p) => (
                  <PoolRow key={p.id} pool={p} />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}

/** §2.6: an archived pool's contacts, including those reachable only through the archive. */
export function ArchivedPoolScreen() {
  const { poolId = '' } = useParams();
  const userId = useSession().session.accountId;
  const query = useCallback((db: LocalDb) => loadArchivedPool(db, poolId, userId), [poolId, userId]);
  const { data } = useLocalQuery(query);

  return (
    <Page role={data ? 'region' : undefined} aria-labelledby={data ? 'archived-pool-title' : undefined}>
      <PageHeader
        titleId="archived-pool-title"
        title={
          data && (
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="size-2.5 shrink-0 rounded-full ring-1 ring-black/5" style={{ backgroundColor: data.pool.color }} />
              <span className="min-w-0 truncate">{data.pool.name}</span>
              {data.pool.archived && <Badge>archived</Badge>}
            </span>
          )
        }
      />
      <Link
        to="/contacts/archive"
        className="-my-1 inline-flex min-h-11 items-center gap-1 self-start rounded-lg pr-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 md:-my-2 mouse:min-h-8 mouse:text-[13px]"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Archive
      </Link>
      {data === undefined ? (
        <LoadingState>Loading pool…</LoadingState>
      ) : data === null ? (
        <BlankState icon={Archive} blank={{ kind: 'empty', title: 'Pool not found', hint: 'It is not on this device.' }} />
      ) : (
        <>
          <div className="flex flex-col gap-1.5 px-1">
            {data.pool.description && <p className="text-[15px] break-words mouse:text-sm">{data.pool.description}</p>}
            <p className="text-sm leading-relaxed text-muted-foreground">
              {data.pool.archived
                ? 'Pools are archived, never deleted. Its contacts stay in their other pools; those held only here are reachable through this page.'
                : 'This pool has been restored and shows in pool lists again.'}
              {data.managePools && (
                <>
                  {' '}
                  <Link to={`/org/pools/${data.pool.id}`} className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2">
                    Pool settings
                  </Link>
                </>
              )}
            </p>
          </div>
          <Card className="overflow-clip">
            {data.contacts.length === 0 ? (
              <p className={`${emptyClass} border-t-0`}>No active contacts in this pool.</p>
            ) : (
              <ul aria-label="Pool contacts" className="divide-y divide-border">
                {data.contacts.map((c) => (
                  <li key={c.id}>
                    <Link to={`/contacts/${c.id}`} className={rowLink}>
                      <Avatar name={c.fullName} />
                      <span className={nameClass}>{c.fullName}</span>
                      {c.onlyArchived && <Badge>only in archived pools</Badge>}
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}

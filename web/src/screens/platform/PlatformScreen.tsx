import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { PlatformOrg } from '@/platform';
import { Building2, Globe, Plus, Search } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Page } from '@/components/Page';
import { CountBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { adminErrorText } from '@/runtime';
import { useSession, PageHeader } from '@/shell';
import { gutter, SectionHead } from '../admin/layout';
import { Field, OfflineNote } from '../admin/parts';
import { useOnline } from '../admin/useAdminAction';
import { OrgCard } from './OrgCard';
import { usePlatformAction } from './usePlatformAction';

type ListState = { kind: 'loading' } | { kind: 'failed'; text: string } | { kind: 'ready'; items: PlatformOrg[] };

/**
 * Global admin console (§1.3, §1.10): create an org, invite its creator, promote an org admin
 * to owner. Online only: the global admin holds no org data on the device, and the database
 * refuses these calls for everyone else.
 */
export function PlatformScreen() {
  const { session, state } = useSession();
  const online = useOnline();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    if (!state.globalAdmin) return;
    let current = true;
    session.platformCall((api) => api.listOrgs(query)).then(
      (items) => current && setList({ kind: 'ready', items }),
      (e: unknown) => current && setList({ kind: 'failed', text: adminErrorText('Loading the organisations', e) }),
    );
    return () => {
      current = false;
    };
  }, [session, state.globalAdmin, query, online, reload]);

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    setQuery(search.trim());
    refresh();
  };

  return (
    <section aria-labelledby="platform-title">
      <PageHeader titleId="platform-title" title="Platform" />
      <Page>
        <p className="text-sm text-muted-foreground">Create organisations, invite their creators and make org admins owners.</p>
        {!state.globalAdmin ? (
          <Card>
            <BlankState
              icon={Globe}
              blank={{ kind: 'empty', title: 'Only the global admin can open this', hint: 'Organisation settings are under Organisation.' }}
            />
          </Card>
        ) : (
          <>
            {!online && <OfflineNote>You are offline. The platform console needs a connection.</OfflineNote>}
            <CreateOrgForm online={online} onCreated={(name) => (setSearch(name), setQuery(name), refresh())} />
            <section aria-labelledby="org-list-title" className="flex flex-col gap-3 md:gap-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex flex-1 items-center gap-2">
                  <h2 id="org-list-title" className="text-[15px] leading-6 font-semibold">
                    Organisations
                  </h2>
                  {list.kind === 'ready' && <CountBadge aria-hidden>{list.items.length}</CountBadge>}
                </div>
                <form role="search" onSubmit={submitSearch} className="flex w-full gap-2 sm:w-88">
                  <span className="relative min-w-0 flex-1">
                    <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
                    <input
                      type="search"
                      aria-label="Search organisations"
                      placeholder="Search by name"
                      className={cn(inputClass, 'pl-9')}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </span>
                  <Button type="submit" variant="outline">
                    Search
                  </Button>
                </form>
              </div>
              {list.kind === 'loading' ? (
                <Card>
                  <LoadingState>Loading organisations…</LoadingState>
                </Card>
              ) : list.kind === 'failed' ? (
                <Card className="flex flex-col items-start gap-3 px-4 py-4 text-sm md:px-5">
                  <p className="text-danger-foreground">{list.text}</p>
                  <Button size="sm" variant="outline" onClick={refresh}>
                    Try again
                  </Button>
                </Card>
              ) : list.items.length === 0 ? (
                <Card>
                  <BlankState
                    icon={Building2}
                    blank={{
                      kind: 'empty',
                      title: query ? 'No organisation matches' : 'No organisations yet',
                      hint: query ? 'Try another part of the name.' : 'Create one above, then invite its creator.',
                    }}
                  />
                </Card>
              ) : (
                <ul aria-label="Organisation list" className="grid gap-4 md:gap-6">
                  {list.items.map((org) => (
                    <OrgCard key={org.id} org={org} online={online} onChanged={refresh} />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </Page>
    </section>
  );
}

function CreateOrgForm({ online, onCreated }: { online: boolean; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  // Kept until the org is created, so a retry after a lost answer does not make a second one.
  const [id, setId] = useState(() => crypto.randomUUID());
  const { busy, run } = usePlatformAction();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const r = await run('Creating the organisation', (api) => api.createOrg(id, trimmed), `${trimmed} was created. Invite its creator below.`);
    if (!r) return;
    setName('');
    setId(crypto.randomUUID());
    onCreated(trimmed);
  };

  return (
    <Card aria-labelledby="create-org-title" className="overflow-hidden">
      <SectionHead title="Create organisation" titleId="create-org-title" />
      <form onSubmit={(e) => void submit(e)} className={cn(gutter, 'flex max-w-2xl flex-col gap-3 pb-4 sm:flex-row sm:items-end')} aria-label="Create organisation">
        <div className="flex-1">
          <Field label="Name">
            {(fid) => (
              <input
                id={fid}
                className={inputClass}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setId(crypto.randomUUID());
                }}
                autoComplete="off"
                required
              />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={busy || !online || !name.trim()}>
          <Plus aria-hidden className="size-4" />
          Create
        </Button>
      </form>
    </Card>
  );
}

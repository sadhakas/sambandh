import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { PlatformOrg } from '@/platform';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { adminErrorText } from '@/runtime';
import { useSession } from '@/shell';
import { Field, OfflineNote, fieldClass } from '../admin/parts';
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
    <section className="mx-auto flex max-w-3xl flex-col gap-4 p-4 pb-6" aria-labelledby="platform-title">
      <div>
        <h1 id="platform-title" className="text-lg font-semibold">
          Platform
        </h1>
        <p className="text-sm text-muted-foreground">Create organisations, invite their creators and make org admins owners.</p>
      </div>
      {!state.globalAdmin ? (
        <BlankState className="px-0" blank={{ kind: 'empty', title: 'Only the global admin can open this', hint: 'Organisation settings are under Organisation.' }} />
      ) : (
        <>
          {!online && <OfflineNote>You are offline. The platform console needs a connection.</OfflineNote>}
          <CreateOrgForm online={online} onCreated={(name) => (setSearch(name), setQuery(name), refresh())} />
          <section aria-labelledby="org-list-title" className="flex flex-col gap-2">
            <h2 id="org-list-title" className="text-base font-semibold">
              Organisations
            </h2>
            <form role="search" onSubmit={submitSearch} className="flex gap-2">
              <input
                type="search"
                aria-label="Search organisations"
                placeholder="Search by name"
                className={fieldClass}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>
            {list.kind === 'loading' ? (
              <LoadingState className="px-0">Loading organisations…</LoadingState>
            ) : list.kind === 'failed' ? (
              <div className="flex flex-col items-start gap-2 text-sm">
                <p>{list.text}</p>
                <Button size="sm" variant="outline" onClick={refresh}>
                  Try again
                </Button>
              </div>
            ) : list.items.length === 0 ? (
              <BlankState
                className="px-0"
                blank={{
                  kind: 'empty',
                  title: query ? 'No organisation matches' : 'No organisations yet',
                  hint: query ? 'Try another part of the name.' : 'Create one above, then invite its creator.',
                }}
              />
            ) : (
              <ul aria-label="Organisation list" className="flex flex-col gap-3">
                {list.items.map((org) => (
                  <OrgCard key={org.id} org={org} online={online} onChanged={refresh} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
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
    <section aria-labelledby="create-org-title" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <h2 id="create-org-title" className="text-base font-semibold">
        Create organisation
      </h2>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 sm:flex-row sm:items-end" aria-label="Create organisation">
        <div className="flex-1">
          <Field label="Name">
            {(fid) => (
              <input
                id={fid}
                className={fieldClass}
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
          Create
        </Button>
      </form>
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { inviteActions, loadInviteForm, type InviteEntry, type InviteForm, type InviteStatus } from '@/admin';
import { MailPlus } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { adminErrorText } from '@/runtime';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { InviteFormPanel } from './InviteFormPanel';
import { InviteLinkBox } from './InviteLinkBox';
import { gutter, InviteStatusBadge, RoleBadge, rowClass, rowText, rowTitle, SectionHead, TableHead } from './layout';
import { OfflineNote, selectClass, shortDate } from './parts';
import { useDeferredAction } from '../useAction';
import { usePendingKeys } from '../usePendingKeys';
import { useAdminAction, useOnline } from './useAdminAction';

const FILTERS: { value: InviteStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
];

const COLS = 'lg:grid-cols-[minmax(0,1.7fr)_7rem_5rem_10.5rem]';

type ListState = { kind: 'loading' } | { kind: 'failed'; text: string } | { kind: 'ready'; items: InviteEntry[] };

/** Invite by email with a role and pre-assigned pools, single or pasted; the status list with resend and revoke (§1.6, §1.7). */
export function InvitesTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const online = useOnline();
  const query = useCallback((db: LocalDb) => (orgId ? loadInviteForm(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data: form } = useLocalQuery(query);
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<InviteStatus | ''>('');
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    session.adminCall((api) => api.listInvites(orgId)).then(
      (items) => current && setList({ kind: 'ready', items }),
      (e: unknown) => current && setList({ kind: 'failed', text: adminErrorText('Loading the invites', e) }),
    );
    return () => {
      current = false;
    };
  }, [session, orgId, online, reload]);

  if (!org || !form) return <LoadingState>Loading…</LoadingState>;
  const shown = list.kind === 'ready' ? list.items.filter((i) => !filter || i.status === filter) : [];

  return (
    <>
      {!online && <OfflineNote>You are offline. Invites need a connection.</OfflineNote>}
      <InviteFormPanel orgId={org.id} myRole={org.role} form={form} online={online} onSent={refresh} />
      <Card aria-labelledby="invite-list-title" className="overflow-hidden">
        <SectionHead
          title="Invites"
          titleId="invite-list-title"
          action={
            <select aria-label="Show invites" className={selectClass} value={filter} onChange={(e) => setFilter(e.target.value as InviteStatus | '')}>
              {FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          }
        />
        {list.kind === 'loading' ? (
          <div className="border-t border-border">
            <LoadingState>Loading invites…</LoadingState>
          </div>
        ) : list.kind === 'failed' ? (
          <div className={cn(gutter, 'flex flex-col items-start gap-3 border-t border-border py-4 text-sm')}>
            <p className="text-danger-foreground">{list.text}</p>
            <Button size="sm" variant="outline" onClick={refresh}>
              Try again
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <div className="border-t border-border">
            <BlankState
              icon={MailPlus}
              blank={{ kind: 'empty', title: filter ? 'No invites with this status' : 'No invites yet', hint: 'Invites you send show here with their status.' }}
            />
          </div>
        ) : (
          <>
            <TableHead cols={COLS}>
              <span>Invite</span>
              <span>Role</span>
              <span>Status</span>
            </TableHead>
            <ul aria-label="Invite list" className="divide-y divide-border max-lg:border-t max-lg:border-border">
              {shown.map((i) => (
                <InviteRow key={i.id} invite={i} form={form} online={online} onChanged={refresh} />
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}

function InviteRow({ invite, form, online, onChanged }: { invite: InviteEntry; form: InviteForm; online: boolean; onChanged: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const { busy, run } = useAdminAction();
  const defer = useDeferredAction();
  const pending = usePendingKeys();
  const key = `invite:${invite.id}`;
  const actions = inviteActions(invite);

  const resend = async () => {
    const r = await run('Resending the invite', (api) => api.resendInvite(invite.id), `Invite emailed again to ${invite.email}`, false);
    if (r) {
      setLink(r.value);
      onChanged();
    }
  };
  // A revoked link cannot be revived, so the revoke waits for the Undo offer to run out.
  const revoke = () =>
    defer(key, `Invite for ${invite.email} revoked`, () =>
      void run('Revoking the invite', (api) => api.revokeInvite(invite.id), undefined, false).then((r) => r && onChanged()),
    );
  if (pending.has(key)) return null;

  return (
    <li className={cn(rowClass, 'grid-cols-[minmax(0,1fr)_auto]', COLS)} aria-label={`Invite for ${invite.email}`}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className={rowTitle}>{invite.email}</span>
        {invite.poolRoles.length > 0 && (
          <p className={rowText}>Pools: {invite.poolRoles.map((g) => `${form.poolName(g.poolId)} (${g.role})`).join(', ')}</p>
        )}
        <p className="text-[13px] text-muted-foreground tabular-nums mouse:text-xs">
          {invite.invitedBy ? `Invited by ${form.name(invite.invitedBy)}` : 'Invited'}
          {invite.createdAt && ` on ${shortDate(invite.createdAt)}`}
          {invite.status === 'pending' && invite.expiresAt && ` · expires ${shortDate(invite.expiresAt)}`}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1.5 self-start lg:contents">
        <span className="flex lg:col-start-2 lg:row-start-1">
          <RoleBadge role={invite.role}>{invite.role === 'owner' ? 'creates the org' : invite.role}</RoleBadge>
        </span>
        <span className="flex lg:col-start-3 lg:row-start-1">
          <InviteStatusBadge status={invite.status} />
        </span>
      </div>
      {(actions.resend || actions.revoke) && (
        <div className="col-span-full flex flex-wrap gap-2 lg:col-span-1 lg:col-start-4 lg:row-start-1 lg:justify-self-end">
          {actions.resend && (
            <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => void resend()}>
              Resend
            </Button>
          )}
          {actions.revoke && (
            <Button size="sm" variant="outline" disabled={!online || busy} onClick={revoke}>
              Revoke
            </Button>
          )}
        </div>
      )}
      {link && (
        <div className="col-span-full">
          <InviteLinkBox email={invite.email} token={link} />
        </div>
      )}
    </li>
  );
}

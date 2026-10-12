import { useCallback, useEffect, useState } from 'react';
import { inviteActions, loadInviteForm, type InviteEntry, type InviteForm, type InviteStatus } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { adminErrorText } from '@/runtime';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { InviteFormPanel } from './InviteFormPanel';
import { InviteLinkBox } from './InviteLinkBox';
import { Badge, ConfirmBar, OfflineNote, selectClass, shortDate } from './parts';
import { useAdminAction, useOnline } from './useAdminAction';

const FILTERS: { value: InviteStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined' },
  { value: 'expired', label: 'Expired' },
  { value: 'revoked', label: 'Revoked' },
];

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

  if (!org || !form) return <LoadingState className="px-0">Loading…</LoadingState>;
  const shown = list.kind === 'ready' ? list.items.filter((i) => !filter || i.status === filter) : [];

  return (
    <div className="flex flex-col gap-4">
      {!online && <OfflineNote>You are offline. Invites need a connection.</OfflineNote>}
      <InviteFormPanel orgId={org.id} myRole={org.role} form={form} online={online} onSent={refresh} />
      <section aria-labelledby="invite-list-title" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="invite-list-title" className="text-base font-semibold">
            Invites
          </h2>
          <select aria-label="Show invites" className={selectClass} value={filter} onChange={(e) => setFilter(e.target.value as InviteStatus | '')}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        {list.kind === 'loading' ? (
          <LoadingState className="px-0">Loading invites…</LoadingState>
        ) : list.kind === 'failed' ? (
          <div className="flex flex-col items-start gap-2 text-sm">
            <p>{list.text}</p>
            <Button size="sm" variant="outline" onClick={refresh}>
              Try again
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <BlankState
            className="px-0"
            blank={{ kind: 'empty', title: filter ? 'No invites with this status' : 'No invites yet', hint: 'Invites you send show here with their status.' }}
          />
        ) : (
          <ul aria-label="Invite list" className="divide-y divide-border rounded-md border border-border">
            {shown.map((i) => (
              <InviteRow key={i.id} invite={i} form={form} online={online} onChanged={refresh} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const STATUS_STYLE: Record<InviteStatus, string> = {
  pending: 'border-sky-300 bg-sky-50 text-sky-900',
  accepted: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  declined: 'border-neutral-300 text-neutral-700',
  expired: 'border-amber-300 bg-amber-50 text-amber-900',
  revoked: 'border-neutral-300 text-neutral-700',
};

function InviteRow({ invite, form, online, onChanged }: { invite: InviteEntry; form: InviteForm; online: boolean; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const { busy, run } = useAdminAction();
  const actions = inviteActions(invite);

  const resend = async () => {
    const r = await run('Resending the invite', (api) => api.resendInvite(invite.id), `New link for ${invite.email}. The old link no longer works.`, false);
    if (r) {
      setLink(r.value);
      onChanged();
    }
  };
  const revoke = async () => {
    const r = await run('Revoking the invite', (api) => api.revokeInvite(invite.id), `The invite for ${invite.email} was revoked.`, false);
    if (r) {
      setConfirming(false);
      setLink(null);
      onChanged();
    }
  };

  return (
    <li className="flex flex-col gap-1 p-3" aria-label={`Invite for ${invite.email}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all font-medium">{invite.email}</span>
        <Badge>{invite.role === 'owner' ? 'creates the org' : invite.role}</Badge>
        <Badge className={STATUS_STYLE[invite.status]}>{invite.status}</Badge>
      </div>
      {invite.poolRoles.length > 0 && (
        <p className="text-sm text-neutral-600">Pools: {invite.poolRoles.map((g) => `${form.poolName(g.poolId)} (${g.role})`).join(', ')}</p>
      )}
      <p className="text-xs text-neutral-600">
        {invite.invitedBy ? `Invited by ${form.name(invite.invitedBy)}` : 'Invited'}
        {invite.createdAt && ` on ${shortDate(invite.createdAt)}`}
        {invite.status === 'pending' && invite.expiresAt && ` · expires ${shortDate(invite.expiresAt)}`}
      </p>
      {link && <InviteLinkBox email={invite.email} token={link} />}
      {confirming ? (
        <ConfirmBar
          question={`Revoke the invite for ${invite.email}?`}
          detail="The link stops working. You can invite this email again later."
          confirm="Revoke"
          busy={busy}
          onConfirm={() => void revoke()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        (actions.resend || actions.revoke) && (
          <div className="flex flex-wrap gap-2">
            {actions.resend && (
              <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => void resend()}>
                Resend
              </Button>
            )}
            {actions.revoke && (
              <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => setConfirming(true)}>
                Revoke
              </Button>
            )}
          </div>
        )
      )}
    </li>
  );
}

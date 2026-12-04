import { useCallback, useState } from 'react';
import { canLeaveOrg, canRemoveMember, loadMembers, type MemberEntry, type MemberList } from '@/admin';
import { LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Badge, ConfirmBar, OfflineNote } from './parts';
import { useAdminAction, useOnline } from './useAdminAction';

/** Members of the current org with their roles (§1.4); removal and leaving (§1.12). */
export function MembersTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadMembers(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (!org || !data) return <LoadingState className="px-0">Loading members…</LoadingState>;
  const orgAdmin = data.myRole === 'owner' || data.myRole === 'admin';
  return (
    <div className="flex flex-col gap-3">
      {!online && <OfflineNote>You are offline. Removing members and leaving need a connection.</OfflineNote>}
      {orgAdmin && (
        <p className="text-sm text-muted-foreground">
          Roles are given with the invite. Pool roles are set on each pool. A removed member&apos;s notes and calls stay, labelled former member.
        </p>
      )}
      <ul aria-label="Members" className="divide-y divide-border rounded-xl border border-border bg-card">
        {data.members.map((m) => (
          <MemberRow key={m.userId} member={m} list={data} orgId={org.id} orgName={org.name} online={online} />
        ))}
      </ul>
    </div>
  );
}

function MemberRow({
  member,
  list,
  orgId,
  orgName,
  online,
}: {
  member: MemberEntry;
  list: MemberList;
  orgId: string;
  orgName: string;
  online: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = useAdminAction();
  const removable = canRemoveMember(list.myRole, list.owners, member);
  const leavable = member.you && canLeaveOrg(list.myRole, list.owners);
  const lastOwner = member.you && list.myRole === 'owner' && list.owners === 1;

  const remove = async () => {
    const ok = member.you
      ? await run('Leaving the organisation', (api) => api.leaveOrg(orgId))
      : await run('Removing the member', (api) => api.removeMember(orgId, member.userId), `${member.email} was removed from ${orgName}.`);
    if (ok) setConfirming(false);
  };

  return (
    <li className="flex flex-col gap-1 p-3" aria-label={member.email}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all font-medium">{member.email || 'Unknown member'}</span>
        {member.you && <span className="text-sm text-muted-foreground">(you)</span>}
        <Badge>{member.role}</Badge>
      </div>
      {member.pools.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {member.pools.map((p) => `${p.name}${p.archived ? ' (archived)' : ''}: ${p.role}`).join(', ')}
        </p>
      )}
      {lastOwner && <p className="text-xs text-muted-foreground">You are the only owner, so you cannot leave.</p>}
      {confirming ? (
        <ConfirmBar
          question={member.you ? `Leave ${orgName}?` : `Remove ${member.email} from ${orgName}?`}
          detail={
            member.you
              ? 'Its data will be removed from this device. You need a new invite to come back.'
              : 'They lose access at once and their data is removed from their devices. Their notes and calls stay; reminders they own go to an admin.'
          }
          confirm={member.you ? 'Leave' : 'Remove'}
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        (removable || leavable) && (
          <div>
            <Button size="sm" variant="outline" disabled={!online} onClick={() => setConfirming(true)}>
              {member.you ? 'Leave organisation' : 'Remove'}
            </Button>
          </div>
        )
      )}
    </li>
  );
}

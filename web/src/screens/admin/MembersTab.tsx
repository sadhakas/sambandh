import { useCallback, useState } from 'react';
import { canLeaveOrg, canRemoveMember, loadMembers, type MemberEntry, type MemberList } from '@/admin';
import { LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { RoleBadge, rowClass, rowText, SectionHead, TableHead, Who } from './layout';
import { Badge, ConfirmBar, OfflineNote } from './parts';
import { useAdminAction, useOnline } from './useAdminAction';

const COLS = 'lg:grid-cols-[minmax(0,1.4fr)_5.5rem_minmax(0,1.2fr)_9.5rem]';

/** Members of the current org with their roles (§1.4); removal and leaving (§1.12). */
export function MembersTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadMembers(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (!org || !data) return <LoadingState>Loading members…</LoadingState>;
  const orgAdmin = data.myRole === 'owner' || data.myRole === 'admin';
  return (
    <>
      {!online && <OfflineNote>You are offline. Removing members and leaving need a connection.</OfflineNote>}
      <Card aria-labelledby="members-title" className="overflow-hidden">
        <SectionHead
          title="Members"
          titleId="members-title"
          count={data.members.length}
          description={
            orgAdmin &&
            "Roles are given with the invite. Pool roles are set on each pool. A removed member's notes and calls stay, labelled former member."
          }
        />
        <TableHead cols={COLS}>
          <span>Member</span>
          <span>Role</span>
          <span>Pool roles</span>
        </TableHead>
        <ul aria-label="Members" className="divide-y divide-border max-lg:border-t max-lg:border-border">
          {data.members.map((m) => (
            <MemberRow key={m.userId} member={m} list={data} orgId={org.id} orgName={org.name} online={online} />
          ))}
        </ul>
      </Card>
    </>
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
    <li className={cn(rowClass, 'grid-cols-[minmax(0,1fr)_auto]', COLS)} aria-label={member.email}>
      <Who who={member.email || 'Unknown member'} note={member.you && <span className="font-normal text-muted-foreground"> (you)</span>} />
      <span className="flex lg:col-start-2">
        <RoleBadge role={member.role} />
      </span>
      {member.pools.length > 0 && (
        <p className="col-span-full flex flex-wrap gap-1.5 pl-12 lg:col-span-1 lg:col-start-3 lg:pl-0">
          {member.pools.map((p) => (
            <Badge key={p.poolId} tone="outline">
              {p.name}
              {p.archived ? ' (archived)' : ''}: {p.role}
            </Badge>
          ))}
        </p>
      )}
      {!confirming && (removable || leavable) && (
        <div className="col-span-full pl-12 lg:col-span-1 lg:col-start-4 lg:justify-self-end lg:pl-0">
          <Button size="sm" variant={member.you ? 'outline' : 'danger-outline'} disabled={!online} onClick={() => setConfirming(true)}>
            {member.you ? 'Leave organisation' : 'Remove'}
          </Button>
        </div>
      )}
      {lastOwner && <p className={cn(rowText, 'col-span-full pl-12')}>You are the only owner, so you cannot leave.</p>}
      {confirming && (
        <div className="col-span-full lg:pl-12">
          <ConfirmBar
            question={member.you ? `Leave ${orgName}?` : `Remove ${member.email} from ${orgName}?`}
            detail={
              member.you
                ? 'Its data will be removed from this device. You need a new invite to come back.'
                : 'They lose access at once and their data is removed from their devices. Their notes and calls stay; reminders they own go to an admin.'
            }
            confirm={member.you ? 'Leave' : 'Remove'}
            danger
            busy={busy}
            onConfirm={() => void remove()}
            onCancel={() => setConfirming(false)}
          />
        </div>
      )}
    </li>
  );
}

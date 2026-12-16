import { useCallback, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { loadPoolAdmin, type PoolAdmin, type PoolMemberEntry, type PoolRoleChoice } from '@/admin';
import { Archive, ArchiveRestore, Boxes, UserPlus } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useSession } from '@/shell';
import { BackLink, DetailHead, footerClass, gutter, PoolMark, RoleBadge, rowClass, rowText, SectionHead, Who } from './layout';
import { Badge, Field, OfflineNote, PoolRoleSelect } from './parts';
import { PoolFields } from './PoolsTab';
import { useDeferredAction } from '../useAction';
import { usePendingKeys } from '../usePendingKeys';
import { useAdminAction, useOnline } from './useAdminAction';

/** One pool: settings and archive for org owners and admins (§2.4, §2.6), members and roles for pool admins (§2.2). */
export function PoolScreen() {
  const { poolId = '' } = useParams();
  const { session } = useSession();
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => loadPoolAdmin(db, poolId, userId), [poolId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (data === undefined) return <LoadingState>Loading pool…</LoadingState>;
  if (data === null)
    return (
      <Card>
        <BlankState
          icon={Boxes}
          blank={{ kind: 'empty', title: 'Pool not found', hint: 'It is not on this device, or you hold no role on it.' }}
          action={<Link to=".." relative="path" className={buttonVariants({ variant: 'outline' })}>Back to pools</Link>}
        />
      </Card>
    );
  const { pool } = data;
  return (
    <>
      <DetailHead
        back={<BackLink>All pools</BackLink>}
        mark={<PoolMark color={pool.color} className="size-11" />}
        title={pool.name}
        badges={pool.archived && <Badge>archived</Badge>}
        description={pool.description}
      />
      {!online && <OfflineNote>You are offline. Pool changes need a connection.</OfflineNote>}
      <div className={cn('grid gap-4 md:gap-6', data.editSettings && 'xl:grid-cols-[19rem_minmax(0,1fr)] xl:items-start')}>
        {data.editSettings && <PoolSettings key={`${pool.name}|${pool.description}|${pool.color}`} data={data} online={online} />}
        <PoolMembers data={data} online={online} />
      </div>
    </>
  );
}

function PoolSettings({ data, online }: { data: PoolAdmin; online: boolean }) {
  const { pool } = data;
  const [name, setName] = useState(pool.name);
  const [description, setDescription] = useState(pool.description);
  const [color, setColor] = useState(pool.color);
  const { busy, run } = useAdminAction();
  const changed = name !== pool.name || description !== pool.description || color !== pool.color;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    await run(
      'Saving the pool',
      (api) =>
        api.updatePool(pool.id, {
          ...(name !== pool.name && { name }),
          ...(description !== pool.description && { description: description.trim() }),
          ...(color !== pool.color && { color }),
        }),
      'Pool saved.',
    );
  };
  // Archiving is undone by restoring, so the notice offers Undo instead of asking first.
  const archive = () =>
    run(
      pool.archived ? 'Restoring the pool' : 'Archiving the pool',
      (api) => api.setPoolArchived(pool.id, !pool.archived),
      pool.archived ? `${pool.name} restored` : `${pool.name} archived`,
      true,
      (api) => api.setPoolArchived(pool.id, pool.archived),
    );

  return (
    <Card aria-labelledby="pool-settings-title" className="overflow-hidden">
      <SectionHead level={3} title="Settings" titleId="pool-settings-title" />
      <form onSubmit={(e) => void save(e)} aria-label="Pool settings">
        <div className={cn(gutter, 'flex flex-col gap-4 pb-4')}>
          <PoolFields name={name} description={description} color={color} onName={setName} onDescription={setDescription} onColor={setColor} />
        </div>
        <div className={footerClass}>
          <Button type="submit" loading={busy} disabled={!online || !changed || !name.trim()}>
            Save
          </Button>
        </div>
      </form>
      <div className={cn(gutter, 'flex flex-col items-start gap-3 border-t border-border py-4')}>
        <p className="text-sm leading-relaxed text-muted-foreground mouse:text-[13px]">
          {pool.archived
            ? 'This pool is archived: hidden from pool lists, and its members cannot be changed.'
            : 'Pools cannot be deleted. Archiving hides a pool; contacts in it stay in their other pools.'}
        </p>
        <Button variant="outline" size="sm" disabled={!online || busy} onClick={() => void archive()}>
          {pool.archived ? <ArchiveRestore aria-hidden className="size-4" /> : <Archive aria-hidden className="size-4" />}
          {pool.archived ? 'Restore pool' : 'Archive pool'}
        </Button>
      </div>
    </Card>
  );
}

function PoolMembers({ data, online }: { data: PoolAdmin; online: boolean }) {
  return (
    <Card aria-labelledby="pool-members-title" className="overflow-hidden">
      <SectionHead
        level={3}
        title="Members"
        titleId="pool-members-title"
        count={data.members.length}
        description={data.pool.archived && 'This pool is archived. Restore it to change its members.'}
      />
      {data.manageMembers && data.candidates.length > 0 && <AddMember data={data} online={online} />}
      {data.manageMembers && data.candidates.length === 0 && (
        <p className={cn(gutter, rowText, 'border-t border-border py-3')}>Every org member is in this pool. Invite people from Invites to add more.</p>
      )}
      {data.members.length === 0 ? (
        <p className={cn(gutter, rowText, 'border-t border-border py-6 text-center')}>No one holds a role on this pool yet.</p>
      ) : (
        <ul aria-label="Pool members" className="divide-y divide-border border-t border-border">
          {data.members.map((m) => (
            <PoolMemberRow key={m.userId} member={m} data={data} online={online} />
          ))}
        </ul>
      )}
      <div className={cn(gutter, 'flex flex-col gap-1.5 border-t border-border bg-muted/40 py-3')}>
        <h4 className="text-xs font-medium text-muted-foreground">Admins through their org role</h4>
        <ul aria-label="Org admins" className="flex flex-col gap-1 text-sm text-foreground/80 mouse:text-[13px]">
          {data.implicit.map((m) => (
            <li key={m.userId} className="wrap-anywhere">
              {m.email} · admin (org, {m.role})
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function AddMember({ data, online }: { data: PoolAdmin; online: boolean }) {
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<PoolRoleChoice>('viewer');
  const { busy, run } = useAdminAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const who = data.candidates.find((c) => c.userId === userId);
    if (!who) return;
    const ok = await run('Adding the member', (api) => api.setPoolMember(data.pool.id, userId, role), `${who.email} added as ${role}.`);
    if (ok) setUserId('');
  };
  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label="Add a member"
      className={cn(gutter, 'grid gap-3 border-t border-border bg-muted/40 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end')}
    >
      <Field label="Org member">
        {(id) => (
          <Select id={id} value={userId} onChange={(e) => setUserId(e.target.value)} required>
            <option value="">Choose…</option>
            {data.candidates.map((c) => (
              <option key={c.userId} value={c.userId}>
                {c.email}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium mouse:text-[13px]" aria-hidden>
          Role
        </span>
        <PoolRoleSelect label="Role for the new member" className="w-full sm:w-28" value={role} onChange={(v) => setRole(v as PoolRoleChoice)} />
      </div>
      <Button type="submit" disabled={!online || busy || !userId}>
        <UserPlus aria-hidden className="size-4" />
        Add
      </Button>
    </form>
  );
}

function PoolMemberRow({ member, data, online }: { member: PoolMemberEntry; data: PoolAdmin; online: boolean }) {
  const { busy, run } = useAdminAction();
  const defer = useDeferredAction();
  const pending = usePendingKeys();
  const { session } = useSession();
  const you = member.userId === session.accountId;
  const key = `pool-member:${data.pool.id}:${member.userId}`;
  const setRole = (role: string) =>
    void run('Changing the role', (api) => api.setPoolMember(data.pool.id, member.userId, role as PoolRoleChoice), `${member.email} is now ${role}.`);
  // Removal purges their devices and cannot be taken back, so it waits for the Undo offer to run out.
  const remove = () =>
    defer(key, `${member.email} removed from ${data.pool.name}`, () =>
      void run('Removing from the pool', (api) => api.removePoolMember(data.pool.id, member.userId)),
    );
  if (pending.has(key)) return null;
  return (
    <li className={cn(rowClass, 'sm:grid-cols-[minmax(0,1fr)_auto]')} aria-label={member.email}>
      <Who
        who={member.email}
        note={
          <>
            {you && <span className="font-normal text-muted-foreground"> (you)</span>}
            {member.orgRole === null && <span className="font-normal text-muted-foreground"> (not an org member)</span>}
          </>
        }
      />
      {data.manageMembers ? (
        <div className="flex items-center gap-2 max-sm:pl-12">
          <PoolRoleSelect label={`Role of ${member.email}`} className="max-sm:flex-1" value={member.role} disabled={!online || busy} onChange={setRole} />
          <Button variant="outline" disabled={!online || busy} onClick={remove}>
            Remove
          </Button>
        </div>
      ) : (
        <span className="max-sm:pl-12">
          <RoleBadge role={member.role} />
        </span>
      )}
    </li>
  );
}

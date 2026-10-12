import { useCallback, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { loadPoolAdmin, type PoolAdmin, type PoolMemberEntry, type PoolRoleChoice } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useSession } from '@/shell';
import { Badge, ConfirmBar, Field, OfflineNote, PoolRoleSelect, selectClass } from './parts';
import { PoolFields } from './PoolsTab';
import { useAdminAction, useOnline } from './useAdminAction';

/** One pool: settings and archive for org owners and admins (§2.4, §2.6), members and roles for pool admins (§2.2). */
export function PoolScreen() {
  const { poolId = '' } = useParams();
  const { session } = useSession();
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => loadPoolAdmin(db, poolId, userId), [poolId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (data === undefined) return <LoadingState className="px-0">Loading pool…</LoadingState>;
  if (data === null)
    return (
      <BlankState
        className="px-0"
        blank={{ kind: 'empty', title: 'Pool not found', hint: 'It is not on this device, or you hold no role on it.' }}
        action={<Link to=".." relative="path" className="text-sm underline">Back to pools</Link>}
      />
    );
  const { pool } = data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link to=".." relative="path" className="text-sm text-neutral-600 underline">
          All pools
        </Link>
        <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
          <span aria-hidden className="size-3 rounded-full" style={{ backgroundColor: pool.color }} />
          <span className="break-words">{pool.name}</span>
          {pool.archived && <Badge>archived</Badge>}
        </h2>
        {pool.description && <p className="break-words text-sm text-neutral-600">{pool.description}</p>}
      </div>
      {!online && <OfflineNote>You are offline. Pool changes need a connection.</OfflineNote>}
      {data.editSettings && <PoolSettings key={`${pool.name}|${pool.description}|${pool.color}`} data={data} online={online} />}
      <PoolMembers data={data} online={online} />
    </div>
  );
}

function PoolSettings({ data, online }: { data: PoolAdmin; online: boolean }) {
  const { pool } = data;
  const [name, setName] = useState(pool.name);
  const [description, setDescription] = useState(pool.description);
  const [color, setColor] = useState(pool.color);
  const [confirming, setConfirming] = useState(false);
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
  const archive = async () => {
    const ok = await run(
      pool.archived ? 'Restoring the pool' : 'Archiving the pool',
      (api) => api.setPoolArchived(pool.id, !pool.archived),
      pool.archived ? `${pool.name} restored.` : `${pool.name} archived.`,
    );
    if (ok) setConfirming(false);
  };

  return (
    <section aria-labelledby="pool-settings-title" className="flex flex-col gap-3 rounded-md border border-border p-3">
      <h3 id="pool-settings-title" className="text-sm font-semibold">
        Settings
      </h3>
      <form onSubmit={(e) => void save(e)} aria-label="Pool settings" className="flex flex-col gap-3">
        <PoolFields name={name} description={description} color={color} onName={setName} onDescription={setDescription} onColor={setColor} />
        <div>
          <Button type="submit" disabled={!online || busy || !changed || !name.trim()}>
            Save
          </Button>
        </div>
      </form>
      {confirming ? (
        <ConfirmBar
          question={pool.archived ? `Restore ${pool.name}?` : `Archive ${pool.name}?`}
          detail={
            pool.archived
              ? 'It shows in pool lists again and its members can be changed.'
              : 'Pools cannot be deleted. An archived pool is hidden from pool lists and its members cannot be changed; contacts in it stay in their other pools.'
          }
          confirm={pool.archived ? 'Restore' : 'Archive'}
          busy={busy}
          onConfirm={() => void archive()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div>
          <Button variant="outline" size="sm" disabled={!online || busy} onClick={() => setConfirming(true)}>
            {pool.archived ? 'Restore pool' : 'Archive pool'}
          </Button>
        </div>
      )}
    </section>
  );
}

function PoolMembers({ data, online }: { data: PoolAdmin; online: boolean }) {
  return (
    <section aria-labelledby="pool-members-title" className="flex flex-col gap-3">
      <h3 id="pool-members-title" className="text-sm font-semibold">
        Members
      </h3>
      {data.pool.archived && <p className="text-sm text-neutral-600">This pool is archived. Restore it to change its members.</p>}
      {data.manageMembers && data.candidates.length > 0 && <AddMember data={data} online={online} />}
      {data.manageMembers && data.candidates.length === 0 && (
        <p className="text-sm text-neutral-600">Every org member is in this pool. Invite people from Invites to add more.</p>
      )}
      {data.members.length === 0 ? (
        <p className="text-sm text-neutral-600">No one holds a role on this pool yet.</p>
      ) : (
        <ul aria-label="Pool members" className="divide-y divide-border rounded-md border border-border">
          {data.members.map((m) => (
            <PoolMemberRow key={m.userId} member={m} data={data} online={online} />
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1">
        <h4 className="text-xs font-semibold text-neutral-700">Admins through their org role</h4>
        <ul aria-label="Org admins" className="text-sm text-neutral-700">
          {data.implicit.map((m) => (
            <li key={m.userId} className="break-all">
              {m.email} · admin (org, {m.role})
            </li>
          ))}
        </ul>
      </div>
    </section>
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
    <form onSubmit={(e) => void submit(e)} aria-label="Add a member" className="flex flex-wrap items-end gap-2 rounded-md border border-border p-3">
      <Field label="Org member">
        {(id) => (
          <select id={id} className={`${selectClass} w-64`} value={userId} onChange={(e) => setUserId(e.target.value)} required>
            <option value="">Choose…</option>
            {data.candidates.map((c) => (
              <option key={c.userId} value={c.userId}>
                {c.email}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium" aria-hidden>
          Role
        </span>
        <PoolRoleSelect label="Role for the new member" value={role} onChange={(v) => setRole(v as PoolRoleChoice)} />
      </div>
      <Button type="submit" size="sm" disabled={!online || busy || !userId}>
        Add
      </Button>
    </form>
  );
}

function PoolMemberRow({ member, data, online }: { member: PoolMemberEntry; data: PoolAdmin; online: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = useAdminAction();
  const { session } = useSession();
  const you = member.userId === session.accountId;
  const setRole = (role: string) =>
    void run('Changing the role', (api) => api.setPoolMember(data.pool.id, member.userId, role as PoolRoleChoice), `${member.email} is now ${role}.`);
  const remove = async () => {
    const ok = await run('Removing from the pool', (api) => api.removePoolMember(data.pool.id, member.userId), `${member.email} removed from ${data.pool.name}.`);
    if (ok) setConfirming(false);
  };
  return (
    <li className="flex flex-col gap-2 p-3" aria-label={member.email}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-all text-sm font-medium">
          {member.email}
          {you && <span className="font-normal text-neutral-600"> (you)</span>}
          {member.orgRole === null && <span className="font-normal text-neutral-600"> (not an org member)</span>}
        </span>
        {confirming ? null : data.manageMembers ? (
          <div className="flex items-center gap-2">
            <PoolRoleSelect label={`Role of ${member.email}`} value={member.role} disabled={!online || busy} onChange={setRole} />
            <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => setConfirming(true)}>
              Remove
            </Button>
          </div>
        ) : (
          <Badge>{member.role}</Badge>
        )}
      </div>
      {confirming && (
        <ConfirmBar
          question={`Remove ${member.email} from ${data.pool.name}?`}
          detail={
            you
              ? 'You lose this pool role. Contacts you can no longer reach are removed from your devices.'
              : 'Contacts they can no longer reach are removed from their devices. Their notes and calls stay.'
          }
          confirm="Remove"
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </li>
  );
}

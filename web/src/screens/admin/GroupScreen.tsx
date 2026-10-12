import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { GroupEntry, GroupList } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { ConfirmBar, OfflineNote } from './parts';
import { GroupFieldChoice, useGroups } from './GroupsTab';
import { RenameForm } from './RenameForm';
import { useAdminAction, useOnline } from './useAdminAction';

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** One field group: name, fields and delete. Groups are not stored on contacts, so a change re-classifies them all (§4.2). */
export function GroupScreen() {
  const { groupId = '' } = useParams();
  const { data } = useGroups();
  const online = useOnline();
  if (!data) return <LoadingState className="px-0">Loading group…</LoadingState>;
  const group = data.groups.find((g) => g.id === groupId);
  const back = (
    <Link to=".." relative="path" className="text-sm text-neutral-600 underline">
      All groups
    </Link>
  );
  if (!group)
    return <BlankState className="px-0" blank={{ kind: 'empty', title: 'Group not found', hint: 'It was deleted or is not on this device.' }} action={back} />;
  const name = (id: string) => data.fields.find((f) => f.id === id)?.name ?? 'Unknown field';
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        {back}
        <h2 className="break-words text-base font-semibold">{group.name}</h2>
      </div>
      {data.manage ? (
        <>
          {!online && <OfflineNote>You are offline. Group changes need a connection.</OfflineNote>}
          <GroupSettings key={`${group.name}|${group.fieldIds.join()}`} group={group} data={data} online={online} />
        </>
      ) : (
        <ul aria-label="Fields in the group" className="list-disc pl-5 text-sm">
          {group.fieldIds.length === 0 ? <li>No fields yet</li> : group.fieldIds.map((id) => <li key={id}>{name(id)}</li>)}
        </ul>
      )}
    </div>
  );
}

function GroupSettings({ group, data, online }: { group: GroupEntry; data: GroupList; online: boolean }) {
  const [fieldIds, setFieldIds] = useState<string[]>(group.fieldIds);
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = useAdminAction();
  const navigate = useNavigate();
  const rename = async (name: string) => !!(await run('Renaming the group', (api) => api.renameGroup(group.id, name), `Group renamed to ${name.trim()}.`));
  const saveFields = async (e: FormEvent) => {
    e.preventDefault();
    await run('Saving the group fields', (api) => api.setGroupFields(group.id, fieldIds), `${group.name} fields saved.`);
  };
  const remove = async () => {
    const ok = await run('Deleting the group', (api) => api.deleteGroup(group.id), `Group ${group.name} deleted.`);
    if (ok) void navigate('..', { relative: 'path' });
  };
  return (
    <>
      <section aria-labelledby="group-name-title" className="flex flex-col gap-2 rounded-md border border-border p-3">
        <h3 id="group-name-title" className="text-sm font-semibold">
          Name
        </h3>
        <RenameForm label="Group name" value={group.name} online={online} busy={busy} onSave={rename} />
      </section>
      <form onSubmit={(e) => void saveFields(e)} aria-label="Group fields" className="flex flex-col gap-3 rounded-md border border-border p-3">
        <p className="text-sm text-neutral-600">The contact form shows these fields when this group&apos;s chip is on. A field can be in several groups.</p>
        <GroupFieldChoice data={data} value={fieldIds} onChange={setFieldIds} />
        <div>
          <Button type="submit" size="sm" disabled={!online || busy || sameSet(fieldIds, group.fieldIds)}>
            Save fields
          </Button>
        </div>
      </form>
      {confirming ? (
        <ConfirmBar
          question={`Delete ${group.name}?`}
          detail="Contacts and their field values stay as they are; only the chip on the contact form goes."
          confirm="Delete"
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div>
          <Button variant="outline" size="sm" disabled={!online || busy} onClick={() => setConfirming(true)}>
            Delete group
          </Button>
        </div>
      )}
    </>
  );
}

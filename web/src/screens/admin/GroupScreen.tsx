import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Shapes, Trash2 } from 'lucide-react';
import type { GroupEntry, GroupList } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { BackLink, DetailHead, gutter, rowText, rowTitle, SectionHead } from './layout';
import { ConfirmBar, OfflineNote } from './parts';
import { GroupFieldChoice, useGroups } from './GroupsTab';
import { RenameForm } from './RenameForm';
import { useAdminAction, useOnline } from './useAdminAction';

/** One field group: name, fields and delete. Groups are not stored on contacts, so a change re-classifies them all (§4.2). */
export function GroupScreen() {
  const { groupId = '' } = useParams();
  const { data } = useGroups();
  const online = useOnline();
  if (!data) return <LoadingState>Loading group…</LoadingState>;
  const group = data.groups.find((g) => g.id === groupId);
  if (!group)
    return (
      <Card>
        <BlankState
          icon={Shapes}
          blank={{ kind: 'empty', title: 'Group not found', hint: 'It was deleted or is not on this device.' }}
          action={<BackLink>All groups</BackLink>}
        />
      </Card>
    );
  const name = (id: string) => data.fields.find((f) => f.id === id)?.name ?? 'Unknown field';
  return (
    <div className="flex w-full max-w-2xl flex-col gap-4 md:gap-6">
      <DetailHead back={<BackLink>All groups</BackLink>} title={group.name} />
      {data.manage ? (
        <>
          {!online && <OfflineNote>You are offline. Group changes need a connection.</OfflineNote>}
          <GroupSettings key={group.name} group={group} data={data} online={online} />
        </>
      ) : (
        <Card className="overflow-hidden">
          <ul aria-label="Fields in the group" className="divide-y divide-border">
            {group.fieldIds.length === 0 ? (
              <li className={cn(gutter, rowText, 'py-3')}>No fields yet</li>
            ) : (
              group.fieldIds.map((id) => (
                <li key={id} className={cn(gutter, rowTitle, 'py-3 lg:py-2.5')}>
                  {name(id)}
                </li>
              ))
            )}
          </ul>
        </Card>
      )}
    </div>
  );
}

function GroupSettings({ group, data, online }: { group: GroupEntry; data: GroupList; online: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = useAdminAction();
  const navigate = useNavigate();
  const rename = async (name: string) => !!(await run('Renaming the group', (api) => api.renameGroup(group.id, name), `Group renamed to ${name.trim()}.`));
  // Each tick saves at once: no separate save step to forget.
  const saveFields = (fieldIds: string[]) =>
    void run('Saving the group fields', (api) => api.setGroupFields(group.id, fieldIds), `${group.name} fields saved.`);
  const remove = async () => {
    const ok = await run('Deleting the group', (api) => api.deleteGroup(group.id), `Group ${group.name} deleted.`);
    if (ok) void navigate('..', { relative: 'path' });
  };
  return (
    <>
      <Card aria-labelledby="group-name-title">
        <SectionHead level={3} title="Name" titleId="group-name-title" />
        <div className={cn(gutter, 'pb-4')}>
          <RenameForm label="Group name" value={group.name} online={online} busy={busy} onSave={rename} />
        </div>
      </Card>
      <Card aria-label="Group fields" className="flex flex-col gap-4 px-4 py-4 md:px-5">
        <p className="text-sm leading-relaxed text-muted-foreground mouse:text-[13px]">
          The contact form shows these fields when this group&apos;s chip is on. A field can be in several groups. Changes save as you tap.
        </p>
        <GroupFieldChoice data={data} value={group.fieldIds} onChange={saveFields} disabled={!online || busy} />
      </Card>
      {confirming ? (
        <ConfirmBar
          question={`Delete ${group.name}?`}
          detail="Contacts and their field values stay as they are; only the chip on the contact form goes."
          confirm="Delete"
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div>
          <Button variant="danger-outline" size="sm" disabled={!online || busy} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden className="size-4" />
            Delete group
          </Button>
        </div>
      )}
    </>
  );
}

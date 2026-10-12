import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { fieldTypeLabel, loadGroups, type GroupList } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Badge, Field, OfflineNote, fieldClass } from './parts';
import { useAdminAction, useOnline } from './useAdminAction';

export const useGroups = () => {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadGroups(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  return { org, data: useLocalQuery(query).data };
};

/** Field groups of the org (§4.2): named sets of fields the entry form offers as chips (§4.3). */
export function GroupsTab() {
  const { org, data } = useGroups();
  const online = useOnline();
  const [adding, setAdding] = useState(false);
  if (!org || !data) return <LoadingState className="px-0">Loading groups…</LoadingState>;
  const name = (id: string) => data.fields.find((f) => f.id === id)?.name ?? 'Unknown field';

  return (
    <div className="flex flex-col gap-3">
      {data.manage && !online && <OfflineNote>You are offline. Group changes need a connection.</OfflineNote>}
      {!data.manage && <p className="text-sm text-neutral-600">Org owners and admins manage field groups. You can read them here.</p>}
      {data.manage &&
        (adding ? (
          <NewGroupForm orgId={org.id} data={data} online={online} onDone={() => setAdding(false)} />
        ) : (
          <div>
            <Button size="sm" onClick={() => setAdding(true)}>
              New group
            </Button>
          </div>
        ))}
      {data.groups.length === 0 ? (
        <BlankState
          className="px-0"
          blank={{
            kind: 'empty',
            title: 'No field groups yet',
            hint: data.manage
              ? 'A group, such as Student or Vendor, is a set of fields the contact form shows together.'
              : 'The contact form shows the standard fields and a search over all fields.',
          }}
        />
      ) : (
        <ul aria-label="Field groups" className="divide-y divide-border rounded-md border border-border">
          {data.groups.map((g) => (
            <li key={g.id}>
              <Link to={g.id} className="flex flex-col p-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2">
                <span className="break-words font-medium">{g.name}</span>
                <span className="break-words text-sm text-neutral-600">{g.fieldIds.map(name).join(', ') || 'No fields yet'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewGroupForm({ orgId, data, online, onDone }: { orgId: string; data: GroupList; online: boolean; onDone: () => void }) {
  const [name, setName] = useState('');
  const [fieldIds, setFieldIds] = useState<string[]>([]);
  const [id] = useState(() => crypto.randomUUID());
  const { busy, run } = useAdminAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      'Creating the group',
      async (api) => {
        await api.createGroup(id, orgId, name);
        if (fieldIds.length > 0) await api.setGroupFields(id, fieldIds);
      },
      `Group ${name.trim()} created.`,
    );
    if (ok) onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New group" className="flex flex-col gap-3 rounded-md border border-border p-3">
      <Field label="Name">
        {(fid) => <input id={fid} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />}
      </Field>
      <GroupFieldChoice data={data} value={fieldIds} onChange={setFieldIds} />
      <div className="flex gap-2">
        <Button type="submit" disabled={!online || busy || !name.trim()}>
          Create group
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Checkboxes over the org's fields; archived ones show only when already chosen, so saving keeps them. */
export function GroupFieldChoice({
  data,
  value,
  onChange,
  disabled,
}: {
  data: GroupList;
  value: readonly string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const fields = data.fields.filter((f) => !f.archived || value.includes(f.id));
  const toggle = (id: string, on: boolean) => {
    const chosen = new Set(on ? [...value, id] : value.filter((v) => v !== id));
    onChange(data.fields.filter((f) => chosen.has(f.id)).map((f) => f.id));
  };
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">Fields</legend>
      {fields.length === 0 ? (
        <p className="text-sm text-neutral-600">No fields yet. Create fields first, then add them here.</p>
      ) : (
        fields.map((f) => (
          <label key={f.id} className="flex min-h-9 flex-wrap items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={value.includes(f.id)} onChange={(e) => toggle(f.id, e.target.checked)} />
            <span className="break-words">{f.name}</span>
            <span className="text-xs text-neutral-600">{fieldTypeLabel(f.type)}</span>
            {f.archived && <Badge>archived</Badge>}
          </label>
        ))
      )}
    </fieldset>
  );
}

import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { fieldTypeLabel, loadGroups, type GroupList } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Check } from 'lucide-react';
import { Badge, OfflineNote, chipClass, fieldClass } from './parts';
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
  if (!org || !data) return <LoadingState className="px-0">Loading groups…</LoadingState>;
  const name = (id: string) => data.fields.find((f) => f.id === id)?.name ?? 'Unknown field';

  return (
    <div className="flex flex-col gap-3">
      {data.manage && !online && <OfflineNote>You are offline. Group changes need a connection.</OfflineNote>}
      {!data.manage && <p className="text-sm text-muted-foreground">Org owners and admins manage field groups. You can read them here.</p>}
      {data.manage && <NewGroupForm orgId={org.id} data={data} online={online} />}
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
        <ul aria-label="Field groups" className="divide-y divide-border rounded-xl border border-border bg-card">
          {data.groups.map((g) => (
            <li key={g.id}>
              <Link to={g.id} className="flex flex-col p-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2">
                <span className="break-words font-medium">{g.name}</span>
                <span className="break-words text-sm text-muted-foreground">{g.fieldIds.map(name).join(', ') || 'No fields yet'}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Always open: type a name and the field choice appears; Enter creates it. */
function NewGroupForm({ orgId, data, online }: { orgId: string; data: GroupList; online: boolean }) {
  const [name, setName] = useState('');
  const [fieldIds, setFieldIds] = useState<string[]>([]);
  // One id per group being made, so a retry after a lost answer makes no second group; a fresh one after success.
  const [id, setId] = useState(() => crypto.randomUUID());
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
    if (ok) {
      setName('');
      setFieldIds([]);
      setId(crypto.randomUUID());
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New group" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <div className="flex gap-2">
        <input
          aria-label="New group name"
          placeholder="New group, e.g. Student"
          className={fieldClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <Button type="submit" loading={busy} disabled={!online || !name.trim()}>
          Create
        </Button>
      </div>
      {name.trim() && <div className="rise-in"><GroupFieldChoice data={data} value={fieldIds} onChange={setFieldIds} /></div>}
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
      <legend className="mb-2 text-sm font-medium">Fields</legend>
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">No fields yet. Create fields first, then add them here.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {fields.map((f) => (
            <label key={f.id} className={chipClass} title={fieldTypeLabel(f.type)}>
              <input type="checkbox" className="peer sr-only" checked={value.includes(f.id)} onChange={(e) => toggle(f.id, e.target.checked)} />
              <Check aria-hidden className="hidden size-3.5 peer-checked:block" />
              <span className="break-words">{f.name}</span>
              {f.archived && <Badge>archived</Badge>}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

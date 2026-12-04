import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FIELD_TYPES, fieldTypeLabel, hasOptions, loadFields, parseOptionLabels, type FieldEntry, type FieldType } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Check } from 'lucide-react';
import type { GroupList } from '@/admin';
import { Badge, Field, OfflineNote, chipClass, fieldClass, selectClass } from './parts';
import { useGroups } from './GroupsTab';
import { useAdminAction, useOnline } from './useAdminAction';

/** Custom fields of the org (§4.1): org owners and admins define them, other members read them (§2.4). */
export function FieldsTab() {
  const { org } = useScope();
  const { session } = useSession();
  const orgId = org?.id ?? null;
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => (orgId ? loadFields(db, orgId, userId) : Promise.resolve(null)), [orgId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  const { data: groups } = useGroups();
  if (!org || !data) return <LoadingState className="px-0">Loading fields…</LoadingState>;
  const live = data.fields.filter((f) => !f.archived);
  const archived = data.fields.filter((f) => f.archived);

  return (
    <div className="flex flex-col gap-3">
      {data.manage && !online && <OfflineNote>You are offline. Field changes need a connection.</OfflineNote>}
      {!data.manage && <p className="text-sm text-muted-foreground">Org owners and admins manage fields. You can read them here.</p>}
      {data.manage && <NewFieldForm orgId={org.id} groups={groups ?? null} online={online} />}
      {data.fields.length === 0 ? (
        <BlankState
          className="px-0"
          blank={{
            kind: 'empty',
            title: 'No custom fields yet',
            hint: data.manage ? 'Add fields for what your contacts need beyond name, phone, email and address.' : 'Contacts have the standard fields only.',
          }}
        />
      ) : (
        <>
          {live.length > 0 && <FieldList label="Fields" fields={live} />}
          {archived.length > 0 && (
            <>
              <h2 className="pt-2 text-sm font-semibold">Archived fields</h2>
              <p className="text-sm text-muted-foreground">Hidden from forms and contact details; their values are kept.</p>
              <FieldList label="Archived fields" fields={archived} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function FieldList({ label, fields }: { label: string; fields: FieldEntry[] }) {
  return (
    <ul aria-label={label} className="divide-y divide-border rounded-xl border border-border bg-card">
      {fields.map((f) => (
        <li key={f.id}>
          <Link to={f.id} className="flex flex-col p-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2">
            <span className="flex flex-wrap items-center gap-2">
              <span className="break-words font-medium">{f.name}</span>
              <Badge>{fieldTypeLabel(f.type)}</Badge>
            </span>
            {hasOptions(f.type) && (
              <span className="break-words text-sm text-muted-foreground">
                {f.options.filter((o) => !o.archived).map((o) => o.label).join(', ') || 'No options yet'}
              </span>
            )}
            {f.groups.length > 0 && <span className="break-words text-xs text-muted-foreground">In {f.groups.join(', ')}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * Always open: a name and a type, then options and groups appear as soon as there is a name, so a
 * new field lands in the right groups in one go (a field in no group still shows on the form).
 */
function NewFieldForm({ orgId, groups, online }: { orgId: string; groups: GroupList | null; online: boolean }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [optionText, setOptionText] = useState('');
  const [inGroups, setInGroups] = useState<string[]>([]);
  // One id per field being made (and per option label), so a retry after a lost answer makes no
  // second field; fresh ones after success.
  const [id, setId] = useState(() => crypto.randomUUID());
  const [optionIds, setOptionIds] = useState(() => new Map<string, string>());
  const { busy, run } = useAdminAction();
  const labels = hasOptions(type) ? parseOptionLabels(optionText) : [];
  const optionId = (label: string) => {
    const key = label.toLowerCase();
    if (!optionIds.has(key)) optionIds.set(key, crypto.randomUUID());
    return optionIds.get(key)!;
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const options = labels.map((label) => ({ id: optionId(label), label }));
    const chosen = (groups?.groups ?? []).filter((g) => inGroups.includes(g.id));
    const ok = await run(
      'Creating the field',
      async (api) => {
        await api.createField({ id, orgId, name, type, options });
        for (const g of chosen) if (!g.fieldIds.includes(id)) await api.setGroupFields(g.id, [...g.fieldIds, id]);
      },
      `Field ${name.trim()} created.`,
    );
    if (ok) {
      setName('');
      setOptionText('');
      setInGroups([]);
      setId(crypto.randomUUID());
      setOptionIds(new Map());
    }
  };
  const live = (groups?.groups ?? []);
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New field" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="New field name"
          placeholder="New field, e.g. School"
          className={`${fieldClass} min-w-40 flex-1`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <select
          aria-label="Type"
          title="The type cannot be changed later."
          className={`${selectClass} h-10`}
          value={type}
          onChange={(e) => setType(e.target.value as FieldType)}
        >
          {FIELD_TYPES.map((t) => (
            <option key={t.type} value={t.type}>
              {t.label}
            </option>
          ))}
        </select>
        <Button type="submit" loading={busy} disabled={!online || !name.trim()}>
          Create
        </Button>
      </div>
      {name.trim() && (
        <p className="text-xs text-muted-foreground">The type cannot be changed later.</p>
      )}
      {name.trim() && hasOptions(type) && (
        <Field label="Options" hint="One per line. You can add, rename and archive options later.">
          {(fid, hintId) => (
            <textarea
              id={fid}
              aria-describedby={hintId}
              className={`${fieldClass} min-h-24`}
              value={optionText}
              onChange={(e) => setOptionText(e.target.value)}
            />
          )}
        </Field>
      )}
      {name.trim() && live.length > 0 && (
        <fieldset className="rise-in flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Show in groups</legend>
          <GroupChips groups={live} value={inGroups} onChange={setInGroups} />
        </fieldset>
      )}
    </form>
  );
}

/** The org's groups as chips; ticking one puts the field in it. */
export function GroupChips({
  groups,
  value,
  onChange,
  disabled,
}: {
  groups: GroupList['groups'];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {groups.map((g) => (
        <label key={g.id} className={chipClass}>
          <input
            type="checkbox"
            className="peer sr-only"
            checked={value.includes(g.id)}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked ? [...value, g.id] : value.filter((v) => v !== g.id))}
          />
          <Check aria-hidden className="hidden size-3.5 peer-checked:block" />
          {g.name}
        </label>
      ))}
    </div>
  );
}

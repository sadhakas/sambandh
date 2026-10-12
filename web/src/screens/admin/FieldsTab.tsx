import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FIELD_TYPES, fieldTypeLabel, hasOptions, loadFields, parseOptionLabels, type FieldEntry, type FieldType } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { Badge, Field, OfflineNote, fieldClass, selectClass } from './parts';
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
  const [adding, setAdding] = useState(false);
  if (!org || !data) return <LoadingState className="px-0">Loading fields…</LoadingState>;
  const live = data.fields.filter((f) => !f.archived);
  const archived = data.fields.filter((f) => f.archived);

  return (
    <div className="flex flex-col gap-3">
      {data.manage && !online && <OfflineNote>You are offline. Field changes need a connection.</OfflineNote>}
      {!data.manage && <p className="text-sm text-neutral-600">Org owners and admins manage fields. You can read them here.</p>}
      {data.manage &&
        (adding ? (
          <NewFieldForm orgId={org.id} online={online} onDone={() => setAdding(false)} />
        ) : (
          <div>
            <Button size="sm" onClick={() => setAdding(true)}>
              New field
            </Button>
          </div>
        ))}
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
              <p className="text-sm text-neutral-600">Hidden from forms and contact details; their values are kept.</p>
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
    <ul aria-label={label} className="divide-y divide-border rounded-md border border-border">
      {fields.map((f) => (
        <li key={f.id}>
          <Link to={f.id} className="flex flex-col p-3 hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2">
            <span className="flex flex-wrap items-center gap-2">
              <span className="break-words font-medium">{f.name}</span>
              <Badge>{fieldTypeLabel(f.type)}</Badge>
            </span>
            {hasOptions(f.type) && (
              <span className="break-words text-sm text-neutral-600">
                {f.options.filter((o) => !o.archived).map((o) => o.label).join(', ') || 'No options yet'}
              </span>
            )}
            {f.groups.length > 0 && <span className="break-words text-xs text-neutral-600">In {f.groups.join(', ')}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function NewFieldForm({ orgId, online, onDone }: { orgId: string; online: boolean; onDone: () => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [optionText, setOptionText] = useState('');
  // One id per form (and per option label), so a retry after a lost answer makes no second field.
  const [id] = useState(() => crypto.randomUUID());
  const [optionIds] = useState(() => new Map<string, string>());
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
    const ok = await run('Creating the field', (api) => api.createField({ id, orgId, name, type, options }), `Field ${name.trim()} created.`);
    if (ok) onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New field" className="flex flex-col gap-3 rounded-md border border-border p-3">
      <Field label="Name">
        {(fid) => <input id={fid} className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />}
      </Field>
      <Field label="Type" hint="The type cannot be changed later.">
        {(fid, hintId) => (
          <select id={fid} aria-describedby={hintId} className={selectClass} value={type} onChange={(e) => setType(e.target.value as FieldType)}>
            {FIELD_TYPES.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {hasOptions(type) && (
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
      <div className="flex gap-2">
        <Button type="submit" disabled={!online || busy || !name.trim()}>
          Create field
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

import { useCallback, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fieldTypeLabel, hasOptions, labelTaken, loadField, type FieldEntry, type SettingsOption } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useSession } from '@/shell';
import { Badge, Field, OfflineNote, fieldClass } from './parts';
import { GroupChips } from './FieldsTab';
import { useGroups } from './GroupsTab';
import { RenameForm } from './RenameForm';
import { useAdminAction, useOnline } from './useAdminAction';

const TAKEN = 'Another option already has this label.';

/** One custom field: name, archive and options with stable ids (§4.1). */
export function FieldScreen() {
  const { fieldId = '' } = useParams();
  const { session } = useSession();
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => loadField(db, fieldId, userId), [fieldId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (data === undefined) return <LoadingState className="px-0">Loading field…</LoadingState>;
  const back = (
    <Link to=".." relative="path" className="text-sm text-muted-foreground underline">
      All fields
    </Link>
  );
  if (data === null)
    return <BlankState className="px-0" blank={{ kind: 'empty', title: 'Field not found', hint: 'It is not on this device.' }} action={back} />;
  const { field, manage } = data;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        {back}
        <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
          <span className="break-words">{field.name}</span>
          <Badge>{fieldTypeLabel(field.type)}</Badge>
          {field.archived && <Badge>archived</Badge>}
        </h2>
        {field.groups.length > 0 && <p className="break-words text-sm text-muted-foreground">In {field.groups.join(', ')}</p>}
      </div>
      {manage && !online && <OfflineNote>You are offline. Field changes need a connection.</OfflineNote>}
      {manage && !field.archived && <FieldGroups field={field} online={online} />}
      {manage && <FieldSettings key={field.name} field={field} online={online} />}
      {hasOptions(field.type) && <FieldOptions field={field} manage={manage} online={online} />}
    </div>
  );
}

/** Which groups show this field, saved on each tap: no trip to the Groups page. */
function FieldGroups({ field, online }: { field: FieldEntry; online: boolean }) {
  const { data } = useGroups();
  const { busy, run } = useAdminAction();
  if (!data || data.groups.length === 0) return null;
  const value = data.groups.filter((g) => g.fieldIds.includes(field.id)).map((g) => g.id);
  const change = (next: string[]) => {
    const g = data.groups.find((x) => next.includes(x.id) !== value.includes(x.id));
    if (!g) return;
    const adding = next.includes(g.id);
    const ids = adding ? [...g.fieldIds, field.id] : g.fieldIds.filter((id) => id !== field.id);
    void run(
      adding ? 'Adding to the group' : 'Taking out of the group',
      (api) => api.setGroupFields(g.id, ids),
      adding ? `${field.name} added to ${g.name}.` : `${field.name} taken out of ${g.name}.`,
    );
  };
  return (
    <section aria-labelledby="field-groups-title" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
      <h3 id="field-groups-title" className="text-sm font-semibold">
        Show in groups
      </h3>
      <p className="text-sm text-muted-foreground">
        The contact form shows this field when one of these group chips is on. In no group, it always shows.
      </p>
      <GroupChips groups={data.groups} value={value} onChange={change} disabled={!online || busy} />
    </section>
  );
}

function FieldSettings({ field, online }: { field: FieldEntry; online: boolean }) {
  const { busy, run } = useAdminAction();
  const rename = async (name: string) =>
    !!(await run('Renaming the field', (api) => api.renameField(field.id, name), `Field renamed to ${name.trim()}.`));
  const archive = () =>
    run(
      field.archived ? 'Restoring the field' : 'Archiving the field',
      (api) => api.setFieldArchived(field.id, !field.archived),
      field.archived ? `${field.name} restored` : `${field.name} archived`,
      true,
      (api) => api.setFieldArchived(field.id, field.archived),
    );
  return (
    <section aria-labelledby="field-settings-title" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <h3 id="field-settings-title" className="text-sm font-semibold">
        Settings
      </h3>
      <RenameForm label="Field name" value={field.name} online={online} busy={busy} onSave={rename} />
      <p className="text-sm text-muted-foreground">The type ({fieldTypeLabel(field.type)}) is fixed once a field exists.</p>
      <div>
        <p className="mb-2 text-sm text-muted-foreground">
          Fields cannot be deleted. Archiving hides a field from forms, filters and contact details; the values contacts have are kept.
        </p>
        <Button variant="outline" size="sm" disabled={!online || busy} onClick={() => void archive()}>
          {field.archived ? 'Restore field' : 'Archive field'}
        </Button>
      </div>
    </section>
  );
}

function FieldOptions({ field, manage, online }: { field: FieldEntry; manage: boolean; online: boolean }) {
  return (
    <section aria-labelledby="field-options-title" className="flex flex-col gap-3">
      <h3 id="field-options-title" className="text-sm font-semibold">
        Options
      </h3>
      {manage && (
        <p className="text-sm text-muted-foreground">
          Renaming an option changes it on every contact that has it. Archived options are no longer offered; contacts that have one keep it.
        </p>
      )}
      {field.options.length === 0 ? (
        <p className="text-sm text-muted-foreground">No options yet.</p>
      ) : (
        <ul aria-label="Options" className="divide-y divide-border rounded-xl border border-border bg-card">
          {field.options.map((o) => (
            <OptionRow key={`${o.id}|${o.label}`} option={o} field={field} manage={manage} online={online} />
          ))}
        </ul>
      )}
      {manage && <AddOption key={field.options.length} field={field} online={online} />}
    </section>
  );
}

function OptionRow({ option, field, manage, online }: { option: SettingsOption; field: FieldEntry; manage: boolean; online: boolean }) {
  const [editing, setEditing] = useState(false);
  const { busy, run } = useAdminAction();
  const save = (label: string, archived: boolean, what: string, done: string) =>
    run(what, (api) => api.saveOption({ id: option.id, fieldId: field.id, label, archived }), done);
  const rename = async (label: string) => {
    const ok = await save(label, option.archived, 'Renaming the option', `Option renamed to ${label.trim()}.`);
    if (ok) setEditing(false);
    return !!ok;
  };
  const toggle = () =>
    void save(
      option.label,
      !option.archived,
      option.archived ? 'Restoring the option' : 'Archiving the option',
      option.archived ? `${option.label} restored.` : `${option.label} archived.`,
    );
  return (
    <li className="flex flex-col gap-2 p-3" aria-label={option.label}>
      {editing ? (
        <RenameForm
          label={`New label for ${option.label}`}
          value={option.label}
          online={online}
          busy={busy}
          onSave={rename}
          onCancel={() => setEditing(false)}
          taken={(l) => (labelTaken(field.options, l, option.id) ? TAKEN : null)}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <span className="break-words">{option.label}</span>
            {option.archived && <Badge>archived</Badge>}
          </span>
          {manage && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={!online || busy} onClick={() => setEditing(true)} aria-label={`Rename ${option.label}`}>
                Rename
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!online || busy}
                onClick={toggle}
                aria-label={`${option.archived ? 'Restore' : 'Archive'} ${option.label}`}
              >
                {option.archived ? 'Restore' : 'Archive'}
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function AddOption({ field, online }: { field: FieldEntry; online: boolean }) {
  const [label, setLabel] = useState('');
  // A new id once the option shows up (the parent re-keys this form), so a retry adds no second option.
  const [id] = useState(() => crypto.randomUUID());
  const { busy, run } = useAdminAction();
  const taken = labelTaken(field.options, label);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await run('Adding the option', (api) => api.saveOption({ id, fieldId: field.id, label, archived: false }), `Option ${label.trim()} added.`);
  };
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Add an option" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
      <Field label="New option">
        {(fid) => <input id={fid} className={fieldClass} value={label} onChange={(e) => setLabel(e.target.value)} required />}
      </Field>
      {taken && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {TAKEN}
        </p>
      )}
      <div>
        <Button type="submit" size="sm" disabled={!online || busy || !label.trim() || taken}>
          Add option
        </Button>
      </div>
    </form>
  );
}

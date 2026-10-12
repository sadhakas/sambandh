import { useCallback, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fieldTypeLabel, hasOptions, labelTaken, loadField, type FieldEntry, type SettingsOption } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import type { LocalDb } from '@/db/local';
import { useLocalQuery, useSession } from '@/shell';
import { Badge, ConfirmBar, Field, OfflineNote, fieldClass } from './parts';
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
    <Link to=".." relative="path" className="text-sm text-neutral-600 underline">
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
        {field.groups.length > 0 && <p className="break-words text-sm text-neutral-600">In {field.groups.join(', ')}</p>}
      </div>
      {manage && !online && <OfflineNote>You are offline. Field changes need a connection.</OfflineNote>}
      {manage && <FieldSettings key={field.name} field={field} online={online} />}
      {hasOptions(field.type) && <FieldOptions field={field} manage={manage} online={online} />}
    </div>
  );
}

function FieldSettings({ field, online }: { field: FieldEntry; online: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, run } = useAdminAction();
  const rename = async (name: string) =>
    !!(await run('Renaming the field', (api) => api.renameField(field.id, name), `Field renamed to ${name.trim()}.`));
  const archive = async () => {
    const ok = await run(
      field.archived ? 'Restoring the field' : 'Archiving the field',
      (api) => api.setFieldArchived(field.id, !field.archived),
      field.archived ? `${field.name} restored.` : `${field.name} archived.`,
    );
    if (ok) setConfirming(false);
  };
  return (
    <section aria-labelledby="field-settings-title" className="flex flex-col gap-3 rounded-md border border-border p-3">
      <h3 id="field-settings-title" className="text-sm font-semibold">
        Settings
      </h3>
      <RenameForm label="Field name" value={field.name} online={online} busy={busy} onSave={rename} />
      <p className="text-sm text-neutral-600">The type ({fieldTypeLabel(field.type)}) is fixed once a field exists.</p>
      {confirming ? (
        <ConfirmBar
          question={field.archived ? `Restore ${field.name}?` : `Archive ${field.name}?`}
          detail={
            field.archived
              ? 'It shows on forms and contact details again, with the values contacts already have.'
              : 'Fields cannot be deleted. An archived field is hidden from forms, filters and contact details; the values contacts have are kept.'
          }
          confirm={field.archived ? 'Restore' : 'Archive'}
          busy={busy}
          onConfirm={() => void archive()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div>
          <Button variant="outline" size="sm" disabled={!online || busy} onClick={() => setConfirming(true)}>
            {field.archived ? 'Restore field' : 'Archive field'}
          </Button>
        </div>
      )}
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
        <p className="text-sm text-neutral-600">
          Renaming an option changes it on every contact that has it. Archived options are no longer offered; contacts that have one keep it.
        </p>
      )}
      {field.options.length === 0 ? (
        <p className="text-sm text-neutral-600">No options yet.</p>
      ) : (
        <ul aria-label="Options" className="divide-y divide-border rounded-md border border-border">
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
    <form onSubmit={(e) => void submit(e)} aria-label="Add an option" className="flex flex-col gap-2 rounded-md border border-border p-3">
      <Field label="New option">
        {(fid) => <input id={fid} className={fieldClass} value={label} onChange={(e) => setLabel(e.target.value)} required />}
      </Field>
      {taken && (
        <p role="alert" className="text-sm text-red-700">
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

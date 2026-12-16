import { useCallback, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { fieldTypeLabel, hasOptions, labelTaken, loadField, type FieldEntry, type SettingsOption } from '@/admin';
import { Archive, ArchiveRestore, ListChecks, Pencil, Plus } from 'lucide-react';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass } from '@/components/ui/input';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useSession } from '@/shell';
import { BackLink, DetailHead, gutter, rowTitle, SectionHead } from './layout';
import { Badge, ErrorText, Field, OfflineNote } from './parts';
import { GroupChips } from './FieldsTab';
import { useGroups } from './GroupsTab';
import { RenameForm } from './RenameForm';
import { useAdminAction, useOnline } from './useAdminAction';

const TAKEN = 'Another option already has this label.';
const note = 'text-sm leading-relaxed text-muted-foreground mouse:text-[13px]';
/** On a phone a row's text button shrinks to its icon, kept a full touch target. */
const phoneIcon = 'max-sm:size-11 max-sm:px-0';

/** One custom field: name, archive and options with stable ids (§4.1). */
export function FieldScreen() {
  const { fieldId = '' } = useParams();
  const { session } = useSession();
  const userId = session.accountId;
  const query = useCallback((db: LocalDb) => loadField(db, fieldId, userId), [fieldId, userId]);
  const { data } = useLocalQuery(query);
  const online = useOnline();
  if (data === undefined) return <LoadingState>Loading field…</LoadingState>;
  if (data === null)
    return (
      <Card>
        <BlankState
          icon={ListChecks}
          blank={{ kind: 'empty', title: 'Field not found', hint: 'It is not on this device.' }}
          action={<BackLink>All fields</BackLink>}
        />
      </Card>
    );
  const { field, manage } = data;
  const options = hasOptions(field.type);
  return (
    <>
      <DetailHead
        back={<BackLink>All fields</BackLink>}
        title={field.name}
        badges={
          <>
            <Badge>{fieldTypeLabel(field.type)}</Badge>
            {field.archived && <Badge>archived</Badge>}
          </>
        }
        description={field.groups.length > 0 && `In ${field.groups.join(', ')}`}
      />
      {manage && !online && <OfflineNote>You are offline. Field changes need a connection.</OfflineNote>}
      <div className={cn('grid gap-4 md:gap-6', manage && options ? 'xl:grid-cols-2 xl:items-start' : 'max-w-2xl')}>
        {manage && (
          <div className="flex min-w-0 flex-col gap-4 md:gap-6">
            {!field.archived && <FieldGroups field={field} online={online} />}
            <FieldSettings key={field.name} field={field} online={online} />
          </div>
        )}
        {options && <FieldOptions field={field} manage={manage} online={online} />}
      </div>
    </>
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
    <Card aria-labelledby="field-groups-title">
      <SectionHead
        level={3}
        title="Show in groups"
        titleId="field-groups-title"
        description="The contact form shows this field when one of these group chips is on. In no group, it always shows."
      />
      <div className={cn(gutter, 'pb-4')}>
        <GroupChips groups={data.groups} value={value} onChange={change} disabled={!online || busy} />
      </div>
    </Card>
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
    <Card aria-labelledby="field-settings-title" className="overflow-hidden">
      <SectionHead level={3} title="Settings" titleId="field-settings-title" />
      <div className={cn(gutter, 'flex flex-col gap-2 pb-4')}>
        <RenameForm label="Field name" value={field.name} online={online} busy={busy} onSave={rename} />
        <p className={note}>The type ({fieldTypeLabel(field.type)}) is fixed once a field exists.</p>
      </div>
      <div className={cn(gutter, 'flex flex-col items-start gap-3 border-t border-border py-4')}>
        <p className={note}>
          Fields cannot be deleted. Archiving hides a field from forms, filters and contact details; the values contacts have are kept.
        </p>
        <Button variant="outline" size="sm" disabled={!online || busy} onClick={() => void archive()}>
          {field.archived ? <ArchiveRestore aria-hidden className="size-4" /> : <Archive aria-hidden className="size-4" />}
          {field.archived ? 'Restore field' : 'Archive field'}
        </Button>
      </div>
    </Card>
  );
}

function FieldOptions({ field, manage, online }: { field: FieldEntry; manage: boolean; online: boolean }) {
  return (
    <Card aria-labelledby="field-options-title" className="overflow-hidden">
      <SectionHead
        level={3}
        title="Options"
        titleId="field-options-title"
        count={field.options.length}
        description={
          manage && 'Renaming an option changes it on every contact that has it. Archived options are no longer offered; contacts that have one keep it.'
        }
      />
      {field.options.length === 0 ? (
        <p className={cn(gutter, note, 'border-t border-border py-6 text-center')}>No options yet.</p>
      ) : (
        <ul aria-label="Options" className="divide-y divide-border border-t border-border">
          {field.options.map((o) => (
            <OptionRow key={`${o.id}|${o.label}`} option={o} field={field} manage={manage} online={online} />
          ))}
        </ul>
      )}
      {manage && <AddOption key={field.options.length} field={field} online={online} />}
    </Card>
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
    <li className={cn(gutter, 'flex flex-col gap-2 py-1 max-sm:pr-2 sm:py-2')} aria-label={option.label}>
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
        <div className="flex min-h-11 items-center justify-between gap-2 sm:min-h-9 mouse:min-h-8">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={cn(rowTitle, option.archived && 'text-muted-foreground')}>{option.label}</span>
            {option.archived && <Badge>archived</Badge>}
          </span>
          {manage && (
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="ghost" className={phoneIcon} disabled={!online || busy} onClick={() => setEditing(true)} aria-label={`Rename ${option.label}`}>
                <Pencil aria-hidden className="size-4 text-muted-foreground" />
                <span className="max-sm:sr-only">Rename</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className={phoneIcon}
                disabled={!online || busy}
                onClick={toggle}
                aria-label={`${option.archived ? 'Restore' : 'Archive'} ${option.label}`}
              >
                {option.archived ? <ArchiveRestore aria-hidden className="size-4 text-muted-foreground" /> : <Archive aria-hidden className="size-4 text-muted-foreground" />}
                <span className="max-sm:sr-only">{option.archived ? 'Restore' : 'Archive'}</span>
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
    <form onSubmit={(e) => void submit(e)} aria-label="Add an option" className={cn(gutter, 'flex flex-col gap-2 border-t border-border bg-muted/40 py-3')}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Field label="New option">{(fid) => <input id={fid} className={inputClass} value={label} onChange={(e) => setLabel(e.target.value)} required />}</Field>
        <Button type="submit" disabled={!online || busy || !label.trim() || taken}>
          <Plus aria-hidden className="size-4" />
          Add option
        </Button>
      </div>
      {taken && <ErrorText>{TAKEN}</ErrorText>}
    </form>
  );
}

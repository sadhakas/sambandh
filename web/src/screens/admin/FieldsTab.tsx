import { useCallback, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { FIELD_TYPES, fieldTypeLabel, hasOptions, loadFields, parseOptionLabels, type FieldEntry, type FieldType } from '@/admin';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { inputClass, Textarea } from '@/components/ui/input';
import type { LocalDb } from '@/db/local';
import { cn } from '@/lib/utils';
import { useLocalQuery, useScope, useSession } from '@/shell';
import { AtSign, CalendarDays, Check, ChevronRight, CircleDot, Flag, Hash, Link2, ListChecks, Phone, Plus, Tags, Type, type LucideIcon } from 'lucide-react';
import type { GroupList } from '@/admin';
import { rowClass, rowLink, rowText, rowTitle, SectionHead, TableHead } from './layout';
import { Badge, Field, OfflineNote, ReadOnlyNote, chipClass, selectClass } from './parts';
import { useGroups } from './GroupsTab';
import { useAdminAction, useOnline } from './useAdminAction';

const COLS = 'lg:grid-cols-[2rem_minmax(0,1fr)_9.5rem_minmax(0,1.2fr)_minmax(0,0.8fr)_1rem]';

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
  if (!org || !data) return <LoadingState>Loading fields…</LoadingState>;
  const live = data.fields.filter((f) => !f.archived);
  const archived = data.fields.filter((f) => f.archived);

  return (
    <>
      {data.manage && !online && <OfflineNote>You are offline. Field changes need a connection.</OfflineNote>}
      {!data.manage && <ReadOnlyNote>Org owners and admins manage fields. You can read them here.</ReadOnlyNote>}
      {data.manage && <NewFieldForm orgId={org.id} groups={groups ?? null} online={online} />}
      {data.fields.length === 0 ? (
        <Card>
          <BlankState
            icon={ListChecks}
            blank={{
              kind: 'empty',
              title: 'No custom fields yet',
              hint: data.manage ? 'Add fields for what your contacts need beyond name, phone, email and address.' : 'Contacts have the standard fields only.',
            }}
          />
        </Card>
      ) : (
        <>
          {live.length > 0 && (
            <Card className="overflow-hidden">
              <FieldList label="Fields" fields={live} />
            </Card>
          )}
          {archived.length > 0 && (
            <Card className="overflow-hidden">
              <SectionHead title="Archived fields" description="Hidden from forms and contact details; their values are kept." />
              <FieldList label="Archived fields" fields={archived} />
            </Card>
          )}
        </>
      )}
    </>
  );
}

const TYPE_ICONS: Partial<Record<FieldType, LucideIcon>> = {
  text: Type,
  number: Hash,
  date: CalendarDays,
  select: CircleDot,
  multi_select: Tags,
  boolean: Flag,
  phone: Phone,
  email: AtSign,
  url: Link2,
};

function FieldList({ label, fields }: { label: string; fields: FieldEntry[] }) {
  return (
    <>
      <TableHead cols={COLS}>
        <span className="col-span-2">Field</span>
        <span>Type</span>
        <span>Options</span>
        <span>Groups</span>
      </TableHead>
      <ul aria-label={label} className="divide-y divide-border">
        {fields.map((f) => {
          const Icon = TYPE_ICONS[f.type] ?? Type;
          return (
            <li key={f.id}>
              <Link to={f.id} className={cn(rowClass, rowLink, 'grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 lg:gap-x-4', COLS)}>
                <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground lg:size-8">
                  <Icon className="size-4" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5 lg:contents">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:contents">
                    <span className={cn(rowTitle, 'lg:col-start-2')}>{f.name}</span>
                    <span className="flex lg:col-start-3">
                      <Badge>{fieldTypeLabel(f.type)}</Badge>
                    </span>
                  </span>
                  {hasOptions(f.type) && (
                    <span className={cn(rowText, 'lg:col-start-4')}>
                      {f.options.filter((o) => !o.archived).map((o) => o.label).join(', ') || 'No options yet'}
                    </span>
                  )}
                  {f.groups.length > 0 && (
                    <span className={cn(rowText, 'max-lg:text-[13px] lg:col-start-5')}>
                      <span className="lg:sr-only">In </span>
                      {f.groups.join(', ')}
                    </span>
                  )}
                </span>
                <ChevronRight aria-hidden className="size-4 text-subtle lg:col-start-6" />
              </Link>
            </li>
          );
        })}
      </ul>
    </>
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
  const live = groups?.groups ?? [];
  return (
    <form onSubmit={(e) => void submit(e)} aria-label="New field" className="surface flex flex-col gap-3 p-3 md:p-4">
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="New field name"
          placeholder="New field, e.g. School"
          className={cn(inputClass, 'w-auto flex-1 basis-full sm:basis-52')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <select
          aria-label="Type"
          title="The type cannot be changed later."
          className={cn(selectClass, 'max-sm:flex-1')}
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
          <Plus aria-hidden className="size-4" />
          Create
        </Button>
      </div>
      {name.trim() && <p className="text-[13px] text-muted-foreground">The type cannot be changed later.</p>}
      {name.trim() && hasOptions(type) && (
        <Field label="Options" hint="One per line. You can add, rename and archive options later.">
          {(fid, hintId) => (
            <Textarea id={fid} aria-describedby={hintId} className="max-w-xl" value={optionText} onChange={(e) => setOptionText(e.target.value)} />
          )}
        </Field>
      )}
      {name.trim() && live.length > 0 && (
        <fieldset className="rise-in flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium mouse:text-[13px]">Show in groups</legend>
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

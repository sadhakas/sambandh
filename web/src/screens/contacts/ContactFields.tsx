import { useState } from 'react';
import { Search, X } from 'lucide-react';
import { fieldSections, fieldDateText, type ContactDetail, type DetailField, type EditableContact, type FormField, type FormSchema } from '@/contacts';
import { telHref } from '@/phone';
import { useSession } from '@/shell';
import { GroupChips } from './formInputs';
import { FieldRow, ghost, InlineField, InlineTags, GhostInput, useContactSave } from './inline';

const chip = 'inline-flex items-center rounded-full border border-border px-2.5 py-0.5 text-sm';

function FieldValue({ field }: { field: DetailField }) {
  if (field.type === 'multi_select') {
    return (
      <ul className="flex flex-wrap gap-1.5" aria-label={field.name}>
        {field.values.map((v) => (
          <li key={v} className={chip}>
            {v}
          </li>
        ))}
      </ul>
    );
  }
  const value = field.values[0] ?? '';
  switch (field.type) {
    case 'date':
      return <span>{fieldDateText(value)}</span>;
    case 'url':
      return /^https?:\/\//i.test(value) ? (
        <a href={value} target="_blank" rel="noreferrer noopener" className="break-all underline">
          {value}
        </a>
      ) : (
        <span className="break-all">{value}</span>
      );
    case 'phone':
      return (
        <a href={telHref(value, null)} className="underline">
          {value}
        </a>
      );
    case 'email':
      return (
        <a href={`mailto:${value}`} className="break-all underline">
          {value}
        </a>
      );
    default:
      return <span className="whitespace-pre-wrap break-words">{value}</span>;
  }
}

function GroupHeading({ children }: { children: string }) {
  return <h3 className="mt-3 mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;
}

/** Read-only: every non-empty field (§4.5), general ones first and then group by group. */
function ReadFields({ detail, schema }: { detail: ContactDetail; schema: FormSchema | null }) {
  const placed = new Set<string>();
  const grouped = new Set(schema?.groups.flatMap((g) => g.fieldIds) ?? []);
  const general = detail.fields.filter((f) => !grouped.has(f.id));
  const sections = (schema?.groups ?? [])
    .map((g) => {
      const fields = detail.fields.filter((f) => g.fieldIds.includes(f.id) && !placed.has(f.id));
      for (const f of fields) placed.add(f.id);
      return { group: g, fields };
    })
    .filter((s) => s.fields.length > 0);
  const rows = (fields: DetailField[]) => (
    <dl className="flex flex-col gap-1.5">
      {fields.map((f) => (
        <div key={f.id} className="grid grid-cols-[minmax(6rem,min(34%,11rem))_1fr] gap-x-2">
          <dt className="truncate text-sm text-muted-foreground">{f.name}</dt>
          <dd className="min-w-0">
            <FieldValue field={f} />
          </dd>
        </div>
      ))}
    </dl>
  );
  const hasTags = detail.tags.length > 0 || detail.flags.length > 0;
  return (
    <>
      {detail.address.trim() && <p className="mt-2 whitespace-pre-wrap">{detail.address}</p>}
      {hasTags && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Tags and flags">
          {detail.tags.map((t) => (
            <li key={`tag-${t}`} className={chip}>
              {t}
            </li>
          ))}
          {detail.flags.map((f) => (
            <li key={`flag-${f.id}`} className={`${chip} bg-muted`}>
              {f.name}
            </li>
          ))}
        </ul>
      )}
      {general.length > 0 && <div className="mt-3">{rows(general)}</div>}
      {sections.map((s) => (
        <section key={s.group.id} aria-label={s.group.name}>
          <GroupHeading>{s.group.name}</GroupHeading>
          {rows(s.fields)}
        </section>
      ))}
    </>
  );
}

/** For editors: address, tags and custom fields as controls that save on their own. */
function EditFields({
  detail,
  contact,
  schema,
  chosen,
  search,
}: {
  detail: ContactDetail;
  contact: EditableContact;
  schema: FormSchema;
  chosen: string[];
  search: string;
}) {
  const save = useContactSave(detail.id);
  const values = contact.draft.fields;
  const { general, groups } = fieldSections(schema, { groups: chosen, search, values });
  const rows = (fields: FormField[]) => (
    <div className="flex flex-col gap-0.5">
      {fields.map((f) => (
        <FieldRow key={f.id} label={f.name} align={f.type === 'multi_select' ? 'start' : 'center'}>
          <InlineField field={f} value={values[f.id]} onSave={(value) => void save({ fields: [{ fieldId: f.id, value }] })} />
        </FieldRow>
      ))}
    </div>
  );
  return (
    <>
      {!search.trim() && (
        <div className="-mx-2 mt-1 flex flex-col">
          <GhostInput
            multiline
            label="Address"
            placeholder="Add address"
            value={detail.address}
            onSave={(address) => void save({ address })}
          />
          <InlineTags
            tags={contact.draft.tags}
            onAdd={(addTags) => void save({ addTags })}
            onRemove={(tag) => void save({ removeTags: [tag] })}
          />
        </div>
      )}
      {general.length > 0 && <div className="mt-2">{rows(general)}</div>}
      {groups.map((s) => (
        <section key={s.group.id} aria-label={s.group.name} className="fade-in">
          <GroupHeading>{s.group.name}</GroupHeading>
          {rows(s.fields)}
        </section>
      ))}
      {search.trim() && general.length + groups.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No field matches.</p>}
    </>
  );
}

/** The search over every custom field (§4.3), folded into a chip until it is needed. */
function FieldSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(value !== '');
  if (!open)
    return (
      <button
        type="button"
        aria-label="Search fields"
        onClick={() => setOpen(true)}
        className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2"
      >
        <Search aria-hidden className="size-4" />
      </button>
    );
  return (
    <span className="relative inline-flex min-w-40 flex-1 items-center">
      <Search aria-hidden className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
      <input
        autoFocus
        type="search"
        aria-label="Search fields"
        placeholder="Search all fields"
        className={`${ghost} h-8 rounded-full border-border bg-card pl-8`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onChange('');
            setOpen(false);
          }
        }}
        onBlur={() => !value && setOpen(false)}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          className="absolute right-1 inline-flex size-6 items-center justify-center rounded-full hover:bg-muted"
          onClick={() => {
            onChange('');
            setOpen(false);
          }}
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </span>
  );
}

/** Group chips (right under the about line) and then the contact's fields. */
export function useGroupChoice(schema: FormSchema | null) {
  const { session } = useSession();
  const orgId = schema?.orgId ?? '';
  const [groups, setGroups] = useState(() => (orgId ? session.formGroups(orgId) : []));
  const chosen = groups.filter((id) => schema?.groups.some((g) => g.id === id));
  const choose = (ids: string[]) => {
    setGroups(ids);
    if (orgId) session.setFormGroups(orgId, ids);
  };
  return { chosen, choose };
}

export function GroupBar({
  schema,
  chosen,
  onChoose,
  search,
  onSearch,
  flush = false,
}: {
  schema: FormSchema;
  chosen: string[];
  onChoose: (ids: string[]) => void;
  search: string;
  onSearch: (v: string) => void;
  /** No page padding of its own (inside a padded form). */
  flush?: boolean;
}) {
  if (schema.fields.length === 0) return null;
  return (
    <div className={flush ? undefined : 'px-4 pb-3'}>
      {schema.groups.length > 0 ? (
        <GroupChips groups={schema.groups} chosen={chosen} onChange={onChoose}>
          <FieldSearch value={search} onChange={onSearch} />
        </GroupChips>
      ) : (
        <FieldSearch value={search} onChange={onSearch} />
      )}
    </div>
  );
}

export function ContactFields(props: {
  detail: ContactDetail;
  contact: EditableContact | null;
  schema: FormSchema | null;
  chosen: string[];
  search: string;
}) {
  const { detail, contact, schema } = props;
  return detail.canEdit && contact && schema ? (
    <EditFields detail={detail} contact={contact} schema={schema} chosen={props.chosen} search={props.search} />
  ) : (
    <ReadFields detail={detail} schema={schema} />
  );
}

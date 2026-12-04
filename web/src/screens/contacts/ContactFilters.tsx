import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EMPTY_FILTER, NO_LEVEL, type ContactFilter, type FieldChoice, type FilterChoices } from '@/contacts';

const selectClass =
  'h-10 w-full min-w-0 rounded-xl border border-border bg-card shadow-xs px-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 sm:text-sm';

function Select({
  label,
  value,
  onChange,
  options,
  any = 'Any',
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  options: { value: string; label: string }[];
  any?: string;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <select id={id} className={selectClass} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {value && !options.some((o) => o.value === value) && <option value={value}>(not available)</option>}
      </select>
    </div>
  );
}

/** The value control for the chosen field, by type (§4.1). Empty = has any value. */
function FieldValueInput({ field, value, onChange }: { field: FieldChoice; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const label = `${field.name} value`;
  if (field.type === 'select' || field.type === 'multi_select' || field.type === 'boolean') {
    const options =
      field.type === 'boolean'
        ? [
            { value: 'true', label: 'On' },
            { value: 'false', label: 'Off' },
          ]
        : field.options.map((o) => ({ value: o.id, label: o.label }));
    return <Select label={label} value={value || null} onChange={(v) => onChange(v ?? '')} options={options} any="Any value" />;
  }
  const type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'search';
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        type={type}
        value={value}
        placeholder={type === 'search' ? 'Contains…' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function ContactFilters({
  filter,
  choices,
  onChange,
}: {
  filter: ContactFilter;
  choices: FilterChoices;
  onChange: (f: ContactFilter) => void;
}) {
  const set = (patch: Partial<ContactFilter>) => onChange({ ...filter, ...patch });
  const field = filter.field ? choices.fields.find((f) => f.id === filter.field?.id) : undefined;
  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
      <Select
        label="Level"
        value={filter.level}
        onChange={(level) => set({ level })}
        options={[{ value: NO_LEVEL, label: 'No level' }, ...choices.levels.map((l) => ({ value: l.id, label: l.name }))]}
      />
      <Select label="Tag" value={filter.tag} onChange={(tag) => set({ tag })} options={choices.tags.map((t) => ({ value: t, label: t }))} />
      <Select
        label="Flag"
        value={filter.flag}
        onChange={(flag) => set({ flag })}
        options={choices.flags.map((f) => ({ value: f.id, label: f.name }))}
      />
      <Select
        label="Field group"
        value={filter.group}
        onChange={(group) => set({ group })}
        options={choices.groups.map((g) => ({ value: g.id, label: g.name }))}
      />
      <Select
        label="Field"
        value={filter.field?.id ?? null}
        onChange={(id) => set({ field: id ? { id, value: '' } : null })}
        options={choices.fields.map((f) => ({ value: f.id, label: f.name }))}
        any="Any field"
      />
      {field && filter.field && (
        <FieldValueInput field={field} value={filter.field.value} onChange={(value) => set({ field: { id: field.id, value } })} />
      )}
      <div className="flex items-end">
        <Button variant="outline" size="sm" onClick={() => onChange({ ...EMPTY_FILTER, text: filter.text })}>
          Clear filters
        </Button>
      </div>
    </div>
  );
}

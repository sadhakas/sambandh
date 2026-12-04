import { useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ChevronDown, Eye, Flag, Layers, ListFilter, Search, Signal, Tag, UserCheck, X } from 'lucide-react';
import { Popover } from '@/components/Popover';
import { EMPTY_FILTER, NO_LEVEL, activeFilterCount, toggled, type ContactFilter, type FieldChoice, type FilterChoices } from '@/contacts';
import { cn } from '@/lib/utils';
import type { ListView } from '@/runtime';

const chipBase =
  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border text-sm font-medium whitespace-nowrap transition-[background-color,color,border-color,scale] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.97] motion-reduce:transition-none';
const chipIdle = 'border-dashed border-border bg-card px-3 text-foreground/80 hover:border-solid hover:bg-muted';
const chipActive = 'border-primary/40 bg-accent pl-3 pr-1 text-accent-foreground';

type Option = { value: string; label: string };

/**
 * A list of choices, with a search box once it is long. With `multi`, a tap turns a choice on
 * or off and the list stays open; otherwise a tap picks one.
 */
function OptionList({
  options,
  selected,
  onPick,
  placeholder,
  multi = false,
}: {
  options: Option[];
  selected: readonly string[];
  onPick: (v: string) => void;
  placeholder?: string;
  multi?: boolean;
}) {
  const [q, setQ] = useState('');
  const shown = q.trim() ? options.filter((o) => o.label.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())) : options;
  return (
    <>
      {options.length > 7 && (
        <div className="relative border-b border-border p-2">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label="Search choices"
            placeholder={placeholder ?? 'Search'}
            className="h-9 w-full rounded-lg bg-muted pr-2 pl-8 text-base focus-visible:outline-2 sm:text-sm"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) onPick(shown[0].value);
            }}
          />
        </div>
      )}
      <div role="menu" aria-multiselectable={multi || undefined} className="overflow-y-auto p-1.5">
        {shown.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Nothing matches.</p>}
        {shown.map((o) => {
          const on = selected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              role={multi ? 'menuitemcheckbox' : 'menuitemradio'}
              aria-checked={on}
              onClick={() => onPick(o.value)}
              className="flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none aria-checked:font-semibold"
            >
              {multi && (
                <span
                  aria-hidden
                  className={cn(
                    'inline-flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors',
                    on ? 'border-primary bg-primary text-primary-foreground' : 'border-foreground/30',
                  )}
                >
                  {on && <Check className="size-3.5" strokeWidth={3} />}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {!multi && on && <Check aria-hidden className="size-4 text-primary" />}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Chosen values as chip text: the one value, or the first and how many more. */
function summary(labels: string[]): string | null {
  if (labels.length === 0) return null;
  return labels.length === 1 ? labels[0]! : `${labels[0]} +${labels.length - 1}`;
}

/** A filter as a chip: dashed and empty until set, then filled with its value and a clear button. */
function FilterChip({
  icon,
  label,
  value,
  spoken,
  onClear,
  children,
}: {
  icon: ReactNode;
  label: string;
  /** The chosen values as chip text; null when the filter is not set. */
  value: string | null;
  /** Every chosen value, read out in full (the chip may shorten them). */
  spoken?: string;
  onClear: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <span className={cn(chipBase, value !== null ? chipActive : chipIdle)}>
        <button
          ref={anchor}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={value !== null ? `${label}: ${spoken ?? value}. Change` : `Filter by ${label.toLowerCase()}`}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex h-full items-center gap-1.5 rounded-full focus-visible:outline-none"
        >
          {icon}
          {value !== null ? (
            <span className="max-w-40 truncate">
              <span className="font-normal opacity-70">{label}:</span> {value}
            </span>
          ) : (
            <>
              {label}
              <ChevronDown aria-hidden className="size-3.5 opacity-60" />
            </>
          )}
        </button>
        {value !== null && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()} filter`}
            onClick={onClear}
            className="inline-flex size-7 items-center justify-center rounded-full hover:bg-primary/15 focus-visible:outline-2"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </span>
      <Popover anchor={anchor} open={open} onClose={close} label={label}>
        {children(close)}
      </Popover>
    </>
  );
}

/**
 * Picks a field, then what it should hold (§4.1): any of its options, on or off, or text to look
 * for. "Has any value" keeps the field and drops the values.
 */
function FieldPicker({
  fields,
  current,
  onSet,
  close,
}: {
  fields: FieldChoice[];
  current: ContactFilter['field'];
  onSet: (f: ContactFilter['field']) => void;
  close: () => void;
}) {
  const [fieldId, setFieldId] = useState<string | null>(current?.id ?? null);
  const field = fields.find((f) => f.id === fieldId);
  const chosen = current?.id === fieldId ? current.values : [];
  const [text, setText] = useState(chosen[0] ?? '');
  if (!field)
    return <OptionList placeholder="Search fields" options={fields.map((f) => ({ value: f.id, label: f.name }))} selected={[]} onPick={(id) => setFieldId(id)} />;
  const header = (
    <div className="flex items-center gap-1 border-b border-border p-1.5">
      <button
        type="button"
        aria-label="Choose another field"
        onClick={() => setFieldId(null)}
        className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-muted focus-visible:outline-2"
      >
        <ArrowLeft aria-hidden className="size-4" />
      </button>
      <span className="truncate text-sm font-semibold">{field.name}</span>
    </div>
  );
  const anyValue = (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current?.id === field.id && chosen.length === 0}
      onClick={() => {
        onSet({ id: field.id, values: [] });
        close();
      }}
      className="mx-1.5 mt-1.5 flex h-10 items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none aria-checked:font-semibold"
    >
      <span className="flex-1">Has any value</span>
      {current?.id === field.id && chosen.length === 0 && <Check aria-hidden className="size-4 text-primary" />}
    </button>
  );
  if (field.type === 'boolean')
    return (
      <>
        {header}
        <OptionList
          options={[
            { value: 'true', label: 'On' },
            { value: 'false', label: 'Off' },
          ]}
          selected={chosen}
          onPick={(v) => {
            onSet({ id: field.id, values: [v] });
            close();
          }}
        />
      </>
    );
  if (field.type === 'select' || field.type === 'multi_select')
    return (
      <>
        {header}
        {anyValue}
        <OptionList
          multi
          options={field.options.map((o) => ({ value: o.id, label: o.label }))}
          selected={chosen}
          onPick={(v) => {
            const values = toggled(chosen, v);
            onSet(values.length > 0 ? { id: field.id, values } : null);
          }}
        />
      </>
    );
  const type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'search';
  return (
    <>
      {header}
      <form
        className="flex flex-col gap-2 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSet({ id: field.id, values: text.trim() ? [text.trim()] : [] });
          close();
        }}
      >
        <input
          type={type}
          aria-label={`${field.name} value`}
          placeholder={type === 'search' ? 'Contains…' : undefined}
          className="h-10 w-full rounded-lg border border-border bg-card px-3 text-base focus-visible:outline-2 sm:text-sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex gap-2">
          <button type="submit" className="h-9 flex-1 rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:brightness-110 focus-visible:outline-2">
            {text.trim() ? 'Apply' : 'Has any value'}
          </button>
        </div>
      </form>
    </>
  );
}

/** A set field filter's values as labels: the options, on or off, the text looked for, or "any value". */
function fieldValueLabels(field: FieldChoice | undefined, values: string[]): string[] {
  if (!field) return ['not available'];
  if (values.length === 0) return ['any value'];
  if (field.type === 'boolean') return [values[0] === 'true' ? 'On' : 'Off'];
  const textual = field.type === 'text' || field.type === 'url' || field.type === 'email' || field.type === 'phone';
  return values.map((v) => field.options.find((o) => o.id === v)?.label ?? (textual ? `“${v}”` : v));
}

/**
 * The list's filters as one row of chips (§3.6): every filter is a tap away, set ones show what
 * they hold and clear with their cross. Filters with nothing to offer in this org are left out.
 */
export function ContactFilters({
  filter,
  choices,
  onChange,
  view,
}: {
  filter: ContactFilter;
  choices: FilterChoices;
  onChange: (f: ContactFilter) => void;
  view: ReactNode;
}) {
  const set = (patch: Partial<ContactFilter>) => onChange({ ...filter, ...patch });
  const names = <T extends { id: string; name: string }>(list: T[], ids: string[]) => ids.map((id) => list.find((x) => x.id === id)?.name ?? 'not available');
  const levelLabels = filter.level.map((id) => (id === NO_LEVEL ? 'No level' : (choices.levels.find((l) => l.id === id)?.name ?? 'not available')));
  const field = filter.field ? choices.fields.find((f) => f.id === filter.field?.id) : undefined;
  const fieldLabels = filter.field ? fieldValueLabels(field, filter.field.values) : [];
  const count = activeFilterCount(filter) + (filter.mine ? 1 : 0);
  const icon = 'size-4 opacity-70';
  /** A chip whose popover turns any of `options` on or off in one of the filter's lists. */
  const listChip = (key: 'level' | 'tag' | 'flag' | 'group', label: string, chipIcon: ReactNode, options: Option[], labels: string[], extra?: ReactNode, placeholder?: string) => (
    <FilterChip icon={chipIcon} label={label} value={summary(labels)} spoken={labels.join(', ')} onClear={() => set({ [key]: [] })}>
      {() => (
        <>
          {extra}
          <OptionList multi placeholder={placeholder} options={options} selected={filter[key]} onPick={(v) => set({ [key]: toggled(filter[key], v) })} />
        </>
      )}
    </FilterChip>
  );

  return (
    <div className="-mx-4 flex items-center gap-1.5 pr-4">
    <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 pl-4 [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] pr-6" role="toolbar" aria-label="Filters">
      <button
        type="button"
        aria-pressed={filter.mine}
        onClick={() => set({ mine: !filter.mine })}
        className={cn(chipBase, filter.mine ? 'border-primary bg-primary px-3 text-primary-foreground shadow-sm shadow-primary/20' : chipIdle)}
      >
        <UserCheck aria-hidden className="size-4" />
        Mine
      </button>
      {choices.levels.length > 0 &&
        listChip(
          'level',
          'Level',
          <Signal aria-hidden className={icon} />,
          [...choices.levels.map((l) => ({ value: l.id, label: l.name })), { value: NO_LEVEL, label: 'No level' }],
          levelLabels,
        )}
      {choices.tags.length > 0 &&
        listChip('tag', 'Tag', <Tag aria-hidden className={icon} />, choices.tags.map((t) => ({ value: t, label: t })), filter.tag, undefined, 'Search tags')}
      {choices.flags.length > 0 &&
        listChip('flag', 'Flag', <Flag aria-hidden className={icon} />, choices.flags.map((f) => ({ value: f.id, label: f.name })), names(choices.flags, filter.flag))}
      {choices.groups.length > 0 &&
        listChip(
          'group',
          'Group',
          <Layers aria-hidden className={icon} />,
          choices.groups.map((g) => ({ value: g.id, label: g.name })),
          names(choices.groups, filter.group),
          <p className="px-3 pt-2.5 text-xs text-muted-foreground">Contacts with a value in any field of these groups</p>,
        )}
      {choices.fields.length > 0 && (
        <FilterChip
          icon={<ListFilter aria-hidden className={icon} />}
          label={filter.field ? (field?.name ?? 'Field') : 'Field'}
          value={filter.field ? summary(fieldLabels) : null}
          spoken={fieldLabels.join(', ')}
          onClear={() => set({ field: null })}
        >
          {(close) => <FieldPicker fields={choices.fields} current={filter.field} onSet={(f) => set({ field: f })} close={close} />}
        </FilterChip>
      )}
      {count > 0 && (
        <button
          type="button"
          onClick={() => onChange({ ...EMPTY_FILTER, text: filter.text })}
          className="fade-in inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2"
        >
          Clear{count > 1 ? ` ${count}` : ''}
        </button>
      )}
    </div>
      <span className="shrink-0">{view}</span>
    </div>
  );
}

const VIEW_ITEMS: { key: keyof Omit<ListView, 'fields'>; label: string }[] = [
  { key: 'photo', label: 'Picture' },
  { key: 'about', label: 'About or phone' },
  { key: 'level', label: 'Level' },
  { key: 'lastContacted', label: 'Last contacted' },
  { key: 'lastNote', label: 'Last note' },
  { key: 'assignee', label: 'Assigned to' },
  { key: 'tags', label: 'Tags' },
];

/** Which properties each row shows (§3.6). Select fields shown here can be changed from the row. */
export function ViewMenu({ view, fields, onChange }: { view: ListView; fields: FieldChoice[]; onChange: (v: ListView) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const item = (key: string, label: string, on: boolean, toggle: () => void, hint?: string) => (
    <button
      key={key}
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      onClick={toggle}
      className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
    >
      <span
        aria-hidden
        className={cn(
          'relative h-5 w-8 shrink-0 rounded-full transition-colors motion-reduce:transition-none after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform motion-reduce:after:transition-none',
          on ? 'bg-primary after:translate-x-3' : 'bg-border',
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </button>
  );
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(chipBase, 'border-border bg-card px-3 text-foreground/80 hover:bg-muted')}
      >
        <Eye aria-hidden className="size-4" />
        View
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label="Shown on each contact" width={300}>
        <div role="menu" className="overflow-y-auto p-1.5">
          <p className="px-3 pt-1 pb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Shown on each contact</p>
          {VIEW_ITEMS.map((v) => item(v.key, v.label, view[v.key], () => onChange({ ...view, [v.key]: !view[v.key] })))}
          {fields.length > 0 && (
            <p className="mt-1 border-t border-border px-3 pt-2.5 pb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Fields</p>
          )}
          {fields.map((f) => {
            const on = view.fields.includes(f.id);
            return item(
              f.id,
              f.name,
              on,
              () => onChange({ ...view, fields: on ? view.fields.filter((x) => x !== f.id) : [...view.fields, f.id] }),
              f.type === 'select' ? 'Change it from the list' : undefined,
            );
          })}
        </div>
      </Popover>
    </>
  );
}

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { addTags, newChannel, type ChannelDraft, type FormField, type FormGroup } from '@/contacts';
import type { FieldValue } from '@/mutations';
import { cn } from '@/lib/utils';
import { chipBase, chipOff, chipOn, switchTrack } from './inline';

/**
 * Group chips (§4.3): each toggles its group's fields; Clear forgets the remembered choice.
 * `children` sits at the end of the row (the field search).
 */
export function GroupChips({
  groups,
  chosen,
  onChange,
  children,
}: {
  groups: FormGroup[];
  chosen: readonly string[];
  onChange: (ids: string[]) => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Field groups">
      {groups.map((g) => {
        const on = chosen.includes(g.id);
        return (
          <button
            key={g.id}
            type="button"
            aria-pressed={on}
            className={cn(groupChip, on ? chipOn : 'border-dashed border-border-strong text-muted-foreground hover:border-solid hover:bg-muted/70 hover:text-foreground')}
            onClick={() => onChange(on ? chosen.filter((id) => id !== g.id) : [...chosen, g.id])}
          >
            {on ? <Check aria-hidden className="size-3.5" /> : <Plus aria-hidden className="size-3.5" />}
            {g.name}
          </button>
        );
      })}
      {chosen.length > 0 && (
        <button
          type="button"
          className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 mouse:h-7 mouse:text-[13px]"
          onClick={() => onChange([])}
        >
          <RotateCcw aria-hidden className="size-3.5" />
          Reset
        </button>
      )}
      {children}
    </div>
  );
}

const groupChip =
  'inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border pr-3 pl-2.5 text-sm font-medium transition-[background-color,color,border-color,scale] duration-150 focus-visible:outline-2 active:scale-[0.96] motion-reduce:transition-none mouse:h-7 mouse:pr-2.5 mouse:pl-2 mouse:text-[13px]';

const labelClass = 'mb-1.5 block text-sm font-medium mouse:text-[13px]';

export function FieldInput({
  field,
  value,
  onChange,
  bare = false,
}: {
  field: FormField;
  value: FieldValue | null | undefined;
  onChange: (value: FieldValue | null) => void;
  /** No label of its own: the row around it names the field. */
  bare?: boolean;
}) {
  const id = useId();
  const label = (
    <label htmlFor={id} className={bare ? 'sr-only' : labelClass}>
      {field.name}
    </label>
  );
  const text = typeof value === 'string' ? value : '';
  switch (field.type) {
    case 'boolean':
      return (
        <label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm font-medium mouse:min-h-9 mouse:text-[13px]">
          <input
            type="checkbox"
            role="switch"
            aria-label={bare ? field.name : undefined}
            className="peer sr-only"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span aria-hidden className={switchTrack} />
          {!bare && field.name}
        </label>
      );
    case 'select': {
      const current = typeof value === 'string' ? field.options.find((o) => o.id === value) : undefined;
      return (
        <div>
          {label}
          <Select id={id} value={current?.id ?? ''} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">None</option>
            {field.options
              .filter((o) => !o.archived || o.id === current?.id)
              .map((o) => (
                <option key={o.id} value={o.id} disabled={o.archived}>
                  {o.archived ? `${o.label} (archived)` : o.label}
                </option>
              ))}
          </Select>
        </div>
      );
    }
    case 'multi_select': {
      const ids = Array.isArray(value) ? value : [];
      return (
        <fieldset>
          <legend className={bare ? 'sr-only' : labelClass}>{field.name}</legend>
          <div className={cn('flex flex-wrap gap-1.5', bare && 'py-1')}>
            {field.options
              .filter((o) => !o.archived || ids.includes(o.id))
              .map((o) => {
                const on = ids.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={on}
                    disabled={o.archived && !on}
                    className={cn(chipBase, on ? chipOn : chipOff)}
                    onClick={() => {
                      const next = on ? ids.filter((x) => x !== o.id) : [...ids, o.id];
                      onChange(next.length > 0 ? next : null);
                    }}
                  >
                    {on && <Check aria-hidden className="size-3.5" />}
                    {o.archived ? `${o.label} (archived)` : o.label}
                  </button>
                );
              })}
          </div>
        </fieldset>
      );
    }
    case 'number':
      return (
        <div>
          {label}
          <Input
            id={id}
            type="number"
            inputMode="decimal"
            step="any"
            value={typeof value === 'number' ? String(value) : ''}
            onChange={(e) => onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
          />
        </div>
      );
    default: {
      const type = { date: 'date', phone: 'tel', email: 'email', url: 'url' }[field.type] ?? 'text';
      return (
        <div>
          {label}
          <Input id={id} type={type} value={text} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} />
        </div>
      );
    }
  }
}

/** Several phones or emails (§3.1), each with an optional label. */
export function ChannelList({
  kind,
  items,
  onChange,
}: {
  kind: 'phone' | 'email';
  items: ChannelDraft[];
  onChange: (items: ChannelDraft[]) => void;
}) {
  const noun = kind === 'phone' ? 'Phone' : 'Email';
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => {
    if (focusKey) refs.current.get(focusKey)?.focus();
  }, [focusKey]);
  const update = (key: string, patch: Partial<ChannelDraft>) =>
    onChange(items.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  return (
    <fieldset>
      <legend className="sr-only">{kind === 'phone' ? 'Phones' : 'Emails'}</legend>
      <ul className="flex flex-col gap-2">
        {items.map((c, i) => (
          <li key={c.key} className="flex flex-wrap gap-2 sm:flex-nowrap">
            <Input
              ref={(el) => {
                if (el) refs.current.set(c.key, el);
                else refs.current.delete(c.key);
              }}
              type={kind === 'phone' ? 'tel' : 'email'}
              inputMode={kind === 'phone' ? 'tel' : 'email'}
              autoComplete="off"
              aria-label={`${noun} ${i + 1}`}
              placeholder={noun}
              className="min-w-0 flex-1 sm:flex-[2]"
              value={c.value}
              onChange={(e) => update(c.key, { value: e.target.value })}
            />
            <Input
              aria-label={`Label for ${noun.toLowerCase()} ${i + 1}`}
              placeholder={kind === 'phone' ? 'Label, like mobile' : 'Label, like work'}
              className="order-last min-w-0 basis-full sm:order-none sm:basis-0 sm:flex-1"
              value={c.label}
              onChange={(e) => update(c.key, { label: e.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 text-muted-foreground"
              aria-label={`Remove ${noun.toLowerCase()} ${i + 1}`}
              onClick={() => onChange(items.filter((x) => x.key !== c.key))}
            >
              <X aria-hidden className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={items.length ? 'mt-1 -ml-2 text-muted-foreground' : '-ml-2 text-muted-foreground'}
        onClick={() => {
          const c = newChannel();
          onChange([...items, c]);
          setFocusKey(c.key);
        }}
      >
        <Plus aria-hidden className="size-4" />
        Add {noun.toLowerCase()}
      </Button>
    </fieldset>
  );
}

/** Tags as chips; typing a comma or Enter adds what was typed. */
export function TagInput({
  tags,
  text,
  onTags,
  onText,
}: {
  tags: string[];
  text: string;
  onTags: (tags: string[]) => void;
  onText: (text: string) => void;
}) {
  const id = useId();
  const commit = () => {
    if (!text.trim()) return;
    onTags(addTags(tags, text));
    onText('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Backspace' && text === '' && tags.length > 0) {
      onTags(tags.slice(0, -1));
    }
  };
  return (
    <div>
      <label htmlFor={id} className="sr-only">
        Tags
      </label>
      {tags.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Chosen tags">
          {tags.map((t) => (
            <li key={t} className="inline-flex h-8 items-center rounded-full bg-muted pr-1 pl-3 text-sm font-medium mouse:h-7 mouse:text-[13px]">
              {t}
              <button
                type="button"
                aria-label={`Remove tag ${t}`}
                className="ml-0.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-border hover:text-foreground focus-visible:outline-2 mouse:size-5"
                onClick={() => onTags(tags.filter((x) => x !== t))}
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        placeholder="Tags: type one, then Enter"
        value={text}
        onKeyDown={onKeyDown}
        onBlur={commit}
        onChange={(e) => {
          const v = e.target.value;
          if (v.includes(',')) {
            onTags(addTags(tags, v));
            onText('');
          } else onText(v);
        }}
      />
    </div>
  );
}

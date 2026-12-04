import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addTags, newChannel, type ChannelDraft, type FormField, type FormGroup } from '@/contacts';
import type { FieldValue } from '@/mutations';
import { cn } from '@/lib/utils';

const chip =
  'inline-flex min-h-9 items-center rounded-full border border-border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2';
const select = 'h-10 w-full rounded-xl border border-border bg-card shadow-xs px-3 text-base sm:text-sm focus-visible:outline-2';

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
            className={cn(groupChip, on ? 'border-primary bg-primary text-primary-foreground shadow-sm shadow-primary/20' : 'border-dashed bg-card text-foreground/80 hover:border-solid hover:bg-muted')}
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
          className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2"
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
  'inline-flex h-8 items-center gap-1 rounded-full border border-border pr-3 pl-2.5 text-sm font-medium transition-[background-color,color,border-color,scale] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.96] motion-reduce:transition-none';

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
    <label htmlFor={id} className={bare ? 'sr-only' : 'mb-1 block text-sm font-medium'}>
      {field.name}
    </label>
  );
  const text = typeof value === 'string' ? value : '';
  switch (field.type) {
    case 'boolean':
      return (
        <label className="flex min-h-10 items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            role="switch"
            className="size-5 accent-primary"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {field.name}
        </label>
      );
    case 'select': {
      const current = typeof value === 'string' ? field.options.find((o) => o.id === value) : undefined;
      return (
        <div>
          {label}
          <select id={id} className={select} value={current?.id ?? ''} onChange={(e) => onChange(e.target.value || null)}>
            <option value="">None</option>
            {field.options
              .filter((o) => !o.archived || o.id === current?.id)
              .map((o) => (
                <option key={o.id} value={o.id} disabled={o.archived}>
                  {o.archived ? `${o.label} (archived)` : o.label}
                </option>
              ))}
          </select>
        </div>
      );
    }
    case 'multi_select': {
      const ids = Array.isArray(value) ? value : [];
      return (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{field.name}</legend>
          <div className="flex flex-wrap gap-2">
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
                    className={cn(chip, on ? 'border-primary bg-primary/10' : 'bg-card hover:bg-muted')}
                    onClick={() => {
                      const next = on ? ids.filter((x) => x !== o.id) : [...ids, o.id];
                      onChange(next.length > 0 ? next : null);
                    }}
                  >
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
              variant="outline"
              className="shrink-0 px-3"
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
        <Plus aria-hidden className="mr-1 size-4" />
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
            <li key={t} className="inline-flex items-center rounded-full border border-border py-0.5 pr-1 pl-3 text-sm">
              {t}
              <button
                type="button"
                aria-label={`Remove tag ${t}`}
                className="ml-1 rounded-full p-1 hover:bg-muted focus-visible:outline-2"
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

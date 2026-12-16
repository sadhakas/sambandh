import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ExternalLink, Plus, X } from 'lucide-react';
import type { FormField } from '@/contacts';
import { tick } from '@/lib/haptics';
import { cn } from '@/lib/utils';
import { editContact, type ContactEdit, type FieldValue } from '@/mutations';
import { saveErrorText } from '@/runtime';
import { useRuntime, useSession } from '@/shell';

/** Saves one change to a contact at once, locally first (§3.4); a refused precheck is reported. */
export function useContactSave(contactId: string) {
  const { session } = useSession();
  const { notices } = useRuntime();
  return async (edit: ContactEdit): Promise<boolean> => {
    const ctx = session.mutationContext();
    if (!ctx) return false;
    try {
      await editContact(ctx, contactId, edit);
      tick();
      return true;
    } catch (e) {
      notices.push({ kind: 'error', text: saveErrorText(e) });
      return false;
    }
  };
}

/** What a field shows until it is focused: the stored value, unless the user is typing. */
function useDraft(value: string) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  const [seen, setSeen] = useState(value);
  if (!editing && seen !== value) {
    setSeen(value);
    setText(value);
  }
  return { text, setText, editing, setEditing };
}

export const ghost =
  'w-full min-w-0 rounded-lg border border-transparent bg-transparent px-2 text-base transition-colors hover:border-border-strong/80 hover:bg-card focus:bg-card motion-reduce:transition-none mouse:text-sm';

/**
 * Text shown as text; a tap (or Enter) turns it into a box. Enter or leaving saves, Escape
 * puts it back. Used where the text itself matters on screen, like the name heading.
 */
export function InlineText({
  value,
  label,
  placeholder,
  onSave,
  required = false,
  maxLength,
  className,
  testId,
}: {
  value: string;
  label: string;
  placeholder: string;
  onSave: (value: string) => void;
  required?: boolean;
  maxLength?: number;
  className?: string;
  testId?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const next = text.trim();
    if (save && next !== value && !(required && !next)) onSave(next);
  };
  if (editing)
    return (
      <input
        ref={input}
        aria-label={label}
        className={cn(ghost, '-mx-2 w-[calc(100%+1rem)] border-border-strong bg-card shadow-xs [text-align:inherit]', className)}
        value={text}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(true);
          if (e.key === 'Escape') finish(false);
        }}
      />
    );
  return (
    <button
      type="button"
      aria-label={value ? undefined : `${label}: add`}
      title={`Change ${label.toLowerCase()}`}
      data-testid={testId}
      className={cn(
        '-mx-2 inline-block max-w-[calc(100%+1rem)] cursor-text rounded-lg border border-transparent px-2 align-top [text-align:inherit] break-words transition-colors hover:border-border-strong/80 hover:bg-muted/50 focus-visible:outline-2 motion-reduce:transition-none',
        !value && 'text-subtle',
        className,
      )}
      onClick={() => {
        done.current = false;
        setText(value);
        setEditing(true);
      }}
    >
      {value || placeholder}
    </button>
  );
}

/** A box that looks like plain text until hovered or focused; saves when left. */
export function GhostInput({
  value,
  label,
  type = 'text',
  placeholder,
  onSave,
  multiline = false,
  className,
}: {
  value: string;
  label: string;
  type?: string;
  placeholder?: string;
  onSave: (value: string) => void;
  multiline?: boolean;
  className?: string;
}) {
  const d = useDraft(value);
  const skip = useRef(false);
  const commit = () => {
    d.setEditing(false);
    if (skip.current) {
      skip.current = false;
      return;
    }
    if (d.text.trim() !== value.trim()) onSave(d.text.trim());
  };
  const common = {
    'aria-label': label,
    placeholder: placeholder ?? 'Empty',
    value: d.text,
    onFocus: () => d.setEditing(true),
    onBlur: commit,
  };
  if (multiline)
    return (
      <textarea
        {...common}
        rows={Math.min(4, Math.max(1, d.text.split('\n').length))}
        className={cn(ghost, 'resize-none py-2 leading-snug mouse:py-1.5', className)}
        onChange={(e) => d.setText(e.target.value)}
      />
    );
  return (
    <input
      {...common}
      type={type}
      inputMode={type === 'number' ? 'decimal' : undefined}
      step={type === 'number' ? 'any' : undefined}
      className={cn(ghost, 'h-10 mouse:h-8', className)}
      onChange={(e) => d.setText(e.target.value)}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          skip.current = true;
          d.setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** The track of a switch; goes right after its `peer sr-only` checkbox. */
export const switchTrack =
  'relative h-6 w-10 shrink-0 rounded-full bg-border-strong transition-colors peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:after:translate-x-4 motion-reduce:after:transition-none mouse:h-[18px] mouse:w-[30px] mouse:after:size-3.5 mouse:peer-checked:after:translate-x-3';

export const chipBase =
  'inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-2 active:scale-[0.97] disabled:cursor-default disabled:opacity-50 motion-reduce:transition-none mouse:min-h-7 mouse:px-2.5 mouse:text-[13px]';
export const chipOn = 'border-primary/40 bg-accent text-accent-foreground';
export const chipOff = 'border-border-strong/80 bg-card text-muted-foreground hover:bg-muted/70 hover:text-foreground';

/** A custom field's control (§4.1), saving as soon as a choice is made or the box is left. */
export function InlineField({
  field,
  value,
  onSave,
}: {
  field: FormField;
  value: FieldValue | null | undefined;
  onSave: (value: FieldValue | null) => void;
}) {
  switch (field.type) {
    case 'boolean':
      return (
        <label className="inline-flex h-10 cursor-pointer items-center px-2 mouse:h-8">
          <input
            type="checkbox"
            role="switch"
            aria-label={field.name}
            className="peer sr-only"
            checked={value === true}
            onChange={(e) => onSave(e.target.checked ? true : null)}
          />
          <span
            aria-hidden
            className={switchTrack}
          />
        </label>
      );
    case 'select': {
      const current = typeof value === 'string' ? field.options.find((o) => o.id === value) : undefined;
      return (
        <select
          aria-label={field.name}
          className={cn(ghost, 'h-10 pr-8 mouse:h-8', !current && 'text-subtle')}
          value={current?.id ?? ''}
          onChange={(e) => onSave(e.target.value || null)}
        >
          <option value="">Empty</option>
          {field.options
            .filter((o) => !o.archived || o.id === current?.id)
            .map((o) => (
              <option key={o.id} value={o.id} disabled={o.archived}>
                {o.archived ? `${o.label} (archived)` : o.label}
              </option>
            ))}
        </select>
      );
    }
    case 'multi_select': {
      const ids = Array.isArray(value) ? value : [];
      return (
        <div role="group" aria-label={field.name} className="flex flex-wrap gap-1.5 px-2 py-1.5">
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
                    onSave(next.length > 0 ? next : null);
                  }}
                >
                  {on && <Check aria-hidden className="size-3.5" />}
                  {o.label}
                </button>
              );
            })}
        </div>
      );
    }
    case 'number':
      return (
        <GhostInput
          type="number"
          label={field.name}
          value={typeof value === 'number' ? String(value) : ''}
          onSave={(v) => {
            const n = Number(v);
            onSave(v === '' || !Number.isFinite(n) ? null : n);
          }}
        />
      );
    default: {
      const type = { date: 'date', phone: 'tel', email: 'email', url: 'url' }[field.type] ?? 'text';
      const text = typeof value === 'string' ? value : '';
      const href =
        !text ? null : field.type === 'url' ? (/^https?:\/\//i.test(text) ? text : null) : field.type === 'email' ? `mailto:${text}` : field.type === 'phone' ? `tel:${text}` : null;
      return (
        <div className="flex items-center gap-1">
          <GhostInput type={type} label={field.name} value={text} onSave={(v) => onSave(v === '' ? null : v)} />
          {href && (
            <a
              href={href}
              target={field.type === 'url' ? '_blank' : undefined}
              rel="noreferrer noopener"
              aria-label={`Open ${field.name}`}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 mouse:size-7"
            >
              <ExternalLink aria-hidden className="size-4 mouse:size-3.5" />
            </a>
          )}
        </div>
      );
    }
  }
}

/** Tags as chips that save as they are added or removed. */
export function InlineTags({ tags, onAdd, onRemove }: { tags: string[]; onAdd: (tags: string[]) => void; onRemove: (tag: string) => void }) {
  const [text, setText] = useState('');
  const commit = (typed = text) => {
    const add = typed
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t && !tags.includes(t));
    setText('');
    if (add.length) onAdd([...new Set(add)]);
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-2 py-1">
      <ul className="contents" aria-label="Tags">
        {tags.map((t) => (
          <li key={t} className="inline-flex h-8 items-center rounded-full bg-muted pr-1 pl-3 text-sm font-medium mouse:h-6 mouse:pr-0.5 mouse:pl-2.5 mouse:text-[13px]">
            {t}
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              className="ml-0.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-border hover:text-foreground focus-visible:outline-2 mouse:size-5"
              onClick={() => onRemove(t)}
            >
              <X aria-hidden className="size-3.5 mouse:size-3" />
            </button>
          </li>
        ))}
      </ul>
      <span className="relative inline-flex min-w-28 flex-1 items-center">
        <Plus aria-hidden className="pointer-events-none absolute left-2 size-3.5 text-subtle" />
        <input
          aria-label="Add tag"
          placeholder="Add tag"
          className={cn(ghost, 'h-9 pl-7 mouse:h-7')}
          value={text}
          onChange={(e) => (e.target.value.includes(',') ? commit(e.target.value) : setText(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Backspace' && text === '' && tags.length > 0) onRemove(tags[tags.length - 1]!);
          }}
          onBlur={() => commit()}
        />
      </span>
    </div>
  );
}

/** One labelled row of the compact field grid. */
export function FieldRow({ label, children, align = 'center' }: { label: string; children: ReactNode; align?: 'center' | 'start' }) {
  return (
    <div className={cn('grid grid-cols-[minmax(6rem,min(34%,10rem))_minmax(0,1fr)] gap-x-2', align === 'center' ? 'items-center' : 'items-start')}>
      <span className={cn('truncate text-sm text-muted-foreground mouse:text-[13px]', align === 'start' && 'pt-2.5 mouse:pt-2')}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

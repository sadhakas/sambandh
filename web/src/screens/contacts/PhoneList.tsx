import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, selectClass } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { findPhoneOwner, newChannel, type ChannelDraft } from '@/contacts';
import type { LocalDb } from '@/db/local';
import { COUNTRY_CALLING_CODES } from '@/matching';
import { entryValue, readPhoneEntry, type PhoneEntry } from '@/phone';
import { useLocalQuery } from '@/shell';

const COUNTRIES = Object.entries(COUNTRY_CALLING_CODES)
  .map(([iso, c]) => ({ iso, name: c.name, code: c.calling_code }))
  .sort((a, b) => a.name.localeCompare(b.name));

const LABELS = ['mobile', 'work', 'home', 'WhatsApp'];

/** Says so when another contact of the org already has this number, with a way to open it (§3.1). */
function OwnerHint({ orgId, contactId, value }: { orgId: string; contactId: string | null; value: string }) {
  const query = useCallback((db: LocalDb) => findPhoneOwner(db, orgId, value, contactId), [orgId, contactId, value]);
  const { data: owner } = useLocalQuery(query);
  if (!owner) return null;
  return (
    <p role="status" className="fade-in mt-1.5 flex flex-wrap items-center gap-x-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-foreground">
      <span>
        Already saved as <span className="font-medium">{owner.fullName}</span>
        {owner.archived ? ' (archived)' : ''}.
      </span>
      <Link to={`/contacts/${owner.id}`} className="font-semibold underline underline-offset-4">
        Open
      </Link>
    </p>
  );
}

/** One phone being typed: country, number and label (under the number on phones); the cross removes the row. */
export function PhoneInputRow({
  index,
  item,
  country,
  orgId,
  contactId,
  inputRef,
  onChange,
  onRemove,
}: {
  index: number;
  item: ChannelDraft;
  country: string | null;
  orgId: string;
  contactId: string | null;
  inputRef?: (el: HTMLInputElement | null) => void;
  onChange: (patch: Partial<ChannelDraft>) => void;
  /** Without it there is no cross (the caller offers its own way to remove). */
  onRemove?: () => void;
}) {
  // The picker and the number box are a view of the one stored value.
  const [entry, setEntry] = useState<PhoneEntry>(() => readPhoneEntry(item.value, country));
  const apply = (next: PhoneEntry) => {
    setEntry(next);
    onChange({ value: entryValue(next) });
  };
  /** Reads what was typed or pasted: a number that names its country moves the picker. */
  const settle = (text: string) => apply(readPhoneEntry(text, entry.country));
  const n = index + 1;
  const listId = `phone-labels-${item.key}`;

  return (
    <li>
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <select
          aria-label={`Country for phone ${n}`}
          className={cn(selectClass, 'w-[5.75rem] shrink-0 tabular-nums mouse:w-[5.25rem]')}
          value={entry.country ?? ''}
          onChange={(e) => apply({ ...entry, country: e.target.value || null })}
        >
          <option value="">Code</option>
          {COUNTRIES.map((c) => (
            <option key={c.iso} value={c.iso} label={entry.country === c.iso ? `+${c.code}` : undefined}>
              {c.name} (+{c.code})
            </option>
          ))}
        </select>
        <Input
          ref={inputRef}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          aria-label={`Phone ${n}`}
          placeholder="Phone"
          className="min-w-0 flex-1 tabular-nums sm:flex-[3]"
          value={entry.national}
          onChange={(e) => apply({ ...entry, national: e.target.value })}
          onBlur={(e) => settle(e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            settle(e.clipboardData.getData('text'));
          }}
        />
        <Input
          aria-label={`Label for phone ${n}`}
          placeholder="Label, like mobile"
          list={listId}
          className="order-last min-w-0 basis-full sm:order-none sm:basis-0 sm:flex-[2]"
          value={item.label}
          onChange={(e) => onChange({ label: e.target.value })}
        />
        <datalist id={listId}>
          {LABELS.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
        {onRemove && (
          <Button type="button" variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label={`Remove phone ${n}`} onClick={onRemove}>
            <X aria-hidden className="size-4" />
          </Button>
        )}
      </div>
      {item.value.trim() && <OwnerHint orgId={orgId} contactId={contactId} value={item.value} />}
    </li>
  );
}

/**
 * Phone numbers (§3.1): a country picker and a number box per row. Numbers can be typed or pasted
 * in any shape (spaces, dashes, `+`, `00`, a leading 0, the country code in front); the row keeps
 * them as "+91 98765 43210".
 */
export function PhoneList({
  items,
  country,
  orgId,
  contactId,
  onChange,
}: {
  items: ChannelDraft[];
  country: string | null;
  orgId: string;
  contactId: string | null;
  onChange: (items: ChannelDraft[]) => void;
}) {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => {
    if (focusKey) refs.current.get(focusKey)?.focus();
  }, [focusKey]);
  const update = useMemo(
    () => (key: string, patch: Partial<ChannelDraft>) => onChange(items.map((c) => (c.key === key ? { ...c, ...patch } : c))),
    [items, onChange],
  );
  return (
    <fieldset>
      <legend className="sr-only">Phones</legend>
      <ul className="flex flex-col gap-2">
        {items.map((c, i) => (
          <PhoneInputRow
            key={c.key}
            index={i}
            item={c}
            country={country}
            orgId={orgId}
            contactId={contactId}
            inputRef={(el) => {
              if (el) refs.current.set(c.key, el);
              else refs.current.delete(c.key);
            }}
            onChange={(patch) => update(c.key, patch)}
            onRemove={() => onChange(items.filter((x) => x.key !== c.key))}
          />
        ))}
      </ul>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="mt-1 -ml-2 text-muted-foreground"
        onClick={() => {
          const c = newChannel();
          onChange([...items, c]);
          setFocusKey(c.key);
        }}
      >
        <Plus aria-hidden className="size-4" />
        Add phone
      </Button>
    </fieldset>
  );
}

import { useCallback, useState } from 'react';
import { Mail, Phone, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WhatsAppIcon } from '@/components/WhatsAppIcon';
import { newChannel, type ChannelDraft, type ContactDetail } from '@/contacts';
import type { MatchSource, UnifiedValue } from '@/matching';
import { editContact } from '@/mutations';
import { formatPhone, normalisePhone, telHref, whatsappHref } from '@/phone';
import { useDeviceHints, useSession } from '@/shell';
import { useAction } from '../useAction';
import { useContactSave } from './inline';
import { PhoneInputRow } from './PhoneList';

/** "Asha Rao · Seva Trust · Students, Parents" for a value of a matched contact. */
export function sourceText(s: MatchSource): string {
  return [s.fullName, s.orgName, s.pools.map((p) => p.name).join(', ')].filter(Boolean).join(' · ');
}

export function FromLabel({ from }: { from: MatchSource }) {
  return <span className="block text-xs leading-snug text-muted-foreground">from {sourceText(from)}</span>;
}

const action =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full transition hover:bg-hover active:scale-95 focus-visible:outline-2 motion-reduce:transition-none mouse:size-8 mouse:rounded-lg';

const valueButton =
  '-mx-2 block max-w-[calc(100%+1rem)] cursor-text rounded-lg border border-transparent px-2 py-0.5 text-left transition-colors hover:border-border-strong/80 hover:bg-muted/50 focus-visible:outline-2 motion-reduce:transition-none';
const rowClass = 'flex min-h-12 items-center gap-0.5 py-1 text-[15px] mouse:min-h-10 mouse:text-sm';

function PhoneRow({
  contactId,
  value,
  normalised,
  country,
  label,
  from,
  onPhone,
  onEdit,
}: {
  contactId: string;
  value: string;
  /** E.164 form when known; without it the country falls back to the org's. */
  normalised?: string | null;
  country: string | null;
  label?: string;
  from: MatchSource | null;
  /** §5.2: the name this phone has for the number, read-only and never uploaded. */
  onPhone?: string | null;
  onEdit?: () => void;
}) {
  const { session } = useSession();
  const e164 = normalised ?? normalisePhone(value, country);
  const whatsapp = whatsappHref(e164);
  const shown = formatPhone(value, country);
  const text = (
    <>
      <span className="block font-medium tabular-nums">{shown}</span>
      {label && <span className="block text-xs text-muted-foreground">{label}</span>}
    </>
  );
  return (
    <li className={rowClass}>
      <span className="min-w-0 flex-1">
        {onEdit ? (
          <button type="button" className={valueButton} aria-label={`Edit phone ${shown}`} onClick={onEdit}>
            {text}
          </button>
        ) : (
          text
        )}
        {from && <FromLabel from={from} />}
        {onPhone && <span className="block text-xs text-muted-foreground">On your phone as {onPhone}</span>}
      </span>
      <a
        href={telHref(value, e164)}
        aria-label={`Call ${shown}`}
        // Logged as the dialer opens (§6.3).
        onClick={() => session.startCall(contactId, shown)}
        className={`${action} text-primary`}
      >
        <Phone aria-hidden className="size-[19px] mouse:size-4" />
      </a>
      {whatsapp && (
        <>
          <a href={whatsapp} target="_blank" rel="noreferrer noopener" aria-label={`WhatsApp message to ${shown}`} className={action}>
            <WhatsAppIcon />
          </a>
          <a
            href={whatsapp}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`WhatsApp call to ${shown}`}
            // WhatsApp has no link that starts a call: the chat opens and the attempt is logged (§6.3).
            onClick={() => session.startCall(contactId, shown, 'whatsapp')}
            className={action}
          >
            <WhatsAppIcon call />
          </a>
        </>
      )}
    </li>
  );
}

function EmailRow({ value, label, from, onEdit }: { value: string; label?: string; from: MatchSource | null; onEdit?: () => void }) {
  const text = (
    <>
      <span className="block font-medium break-all">{value}</span>
      {label && <span className="block text-xs text-muted-foreground">{label}</span>}
    </>
  );
  return (
    <li className={rowClass}>
      <span className="min-w-0 flex-1">
        {onEdit ? (
          <button type="button" className={valueButton} aria-label={`Edit email ${value}`} onClick={onEdit}>
            {text}
          </button>
        ) : (
          text
        )}
        {from && <FromLabel from={from} />}
      </span>
      <a href={`mailto:${value}`} aria-label={`Email ${value}`} className={`${action} text-primary`}>
        <Mail aria-hidden className="size-[19px] mouse:size-4" />
      </a>
    </li>
  );
}

function EditorButtons({ onCancel, onRemove }: { onCancel: () => void; onRemove?: () => void }) {
  return (
    <div className="mt-2 flex gap-2">
      <Button type="submit" size="sm">
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      {onRemove && (
        <Button type="button" size="sm" variant="ghost" className="ml-auto text-danger-foreground hover:bg-danger-soft" onClick={onRemove}>
          Remove
        </Button>
      )}
    </div>
  );
}

type Editing = { kind: 'phone' | 'email'; item: ChannelDraft } | null;

const fromOthers = (values: UnifiedValue[] | undefined) =>
  (values ?? []).filter((v): v is UnifiedValue & { from: MatchSource } => v.from !== null);

/**
 * Phones and emails (§3.1) with call, WhatsApp and mail actions. Editors tap a number to change
 * it; there is no edit for a stored row, so a changed one is removed and added again.
 */
export function ContactChannels({
  detail,
  otherPhones,
  otherEmails,
}: {
  detail: ContactDetail;
  otherPhones?: UnifiedValue[];
  otherEmails?: UnifiedValue[];
}) {
  const deviceHint = useDeviceHints(detail.country);
  const save = useContactSave(detail.id);
  const { run } = useAction();
  const [editing, setEditing] = useState<Editing>(null);
  const focusOnce = useCallback((el: HTMLInputElement | null) => el?.focus(), []);
  const phonesElsewhere = fromOthers(otherPhones);
  const emailsElsewhere = fromOthers(otherEmails);
  const can = detail.canEdit;

  const commit = async () => {
    if (!editing) return;
    const { kind, item } = editing;
    const value = item.value.trim();
    const label = item.label.trim();
    const stored = (kind === 'phone' ? detail.phones : detail.emails).find((c) => c.id === item.id);
    if (stored && stored.value === value && stored.label === label) return setEditing(null);
    if (!value && !stored) return setEditing(null);
    const removeKey = kind === 'phone' ? 'removePhones' : 'removeEmails';
    const addKey = kind === 'phone' ? 'addPhones' : 'addEmails';
    const ok = await save({
      ...(stored && { [removeKey]: [stored.id] }),
      ...(value && { [addKey]: [{ value, label }] }),
    });
    if (ok) setEditing(null);
  };
  const remove = (kind: 'phone' | 'email', item: ChannelDraft) => {
    setEditing(null);
    if (!item.id) return;
    const stored = (kind === 'phone' ? detail.phones : detail.emails).find((c) => c.id === item.id);
    if (!stored) return;
    const add = [{ value: stored.value, label: stored.label }];
    void run(
      kind === 'phone' ? 'remove_contact_phone' : 'remove_contact_email',
      (ctx) => editContact(ctx, detail.id, kind === 'phone' ? { removePhones: [stored.id] } : { removeEmails: [stored.id] }),
      kind === 'phone' ? 'Phone removed' : 'Email removed',
      (ctx) => editContact(ctx, detail.id, kind === 'phone' ? { addPhones: add } : { addEmails: add }),
    );
  };
  const edit = (kind: 'phone' | 'email', c?: { id: string; value: string; label: string }) =>
    setEditing({ kind, item: c ? { key: c.id, id: c.id, value: c.value, label: c.label } : newChannel() });
  const patch = (p: Partial<ChannelDraft>) => setEditing((e) => (e ? { ...e, item: { ...e.item, ...p } } : e));

  const phoneEditor = editing?.kind === 'phone' && (
    <form
      key={editing.item.key}
      className="rise-in my-1 rounded-xl border border-border bg-muted/40 p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
    >
      <ul>
        <PhoneInputRow
          index={0}
          item={editing.item}
          country={detail.country}
          orgId={detail.orgId}
          contactId={detail.id}
          inputRef={focusOnce}
          onChange={patch}
        />
      </ul>
      <EditorButtons onCancel={() => setEditing(null)} onRemove={editing.item.id ? () => remove('phone', editing.item) : undefined} />
    </form>
  );
  const emailEditor = editing?.kind === 'email' && (
    <form
      key={editing.item.key}
      className="rise-in my-1 flex flex-col rounded-xl border border-border bg-muted/40 p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
    >
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <Input
          autoFocus
          type="email"
          inputMode="email"
          aria-label="Email"
          placeholder="name@example.com"
          className="min-w-0 flex-1 sm:flex-[2]"
          value={editing.item.value}
          onChange={(e) => patch({ value: e.target.value })}
        />
        <Input aria-label="Label for email" placeholder="Label, like work" className="min-w-0 basis-full sm:basis-0 sm:flex-1" value={editing.item.label} onChange={(e) => patch({ label: e.target.value })} />
      </div>
      <EditorButtons onCancel={() => setEditing(null)} onRemove={editing.item.id ? () => remove('email', editing.item) : undefined} />
    </form>
  );

  const addButton = (kind: 'phone' | 'email') => (
    <button
      type="button"
      onClick={() => edit(kind)}
      className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 mouse:h-7 mouse:text-[13px]"
    >
      <Plus aria-hidden className="size-3.5" />
      {kind === 'phone' ? 'Phone' : 'Email'}
    </button>
  );

  const noPhones = detail.phones.length + phonesElsewhere.length === 0;
  const noEmails = detail.emails.length + emailsElsewhere.length === 0;
  return (
    <section aria-label="Phones and emails" className="flex flex-col">
      {noPhones && !can && <p className="text-sm text-muted-foreground">No phone numbers.</p>}
      {!noPhones && (
        <ul aria-label="Phone numbers" className="divide-y divide-border/70">
          {detail.phones.map((p) =>
            editing?.kind === 'phone' && editing.item.id === p.id ? (
              <li key={p.id}>{phoneEditor}</li>
            ) : (
              <PhoneRow
                key={p.id}
                contactId={detail.id}
                value={p.value}
                normalised={p.normalised}
                country={detail.country}
                label={p.label}
                from={null}
                onPhone={deviceHint(p.value)}
                onEdit={can ? () => edit('phone', p) : undefined}
              />
            ),
          )}
          {phonesElsewhere.map((p) => (
            <PhoneRow
              key={`${p.from.id}-${p.value}`}
              contactId={p.from.id}
              value={p.value}
              country={detail.country}
              from={p.from}
              onPhone={deviceHint(p.value)}
            />
          ))}
        </ul>
      )}
      {editing?.kind === 'phone' && editing.item.id === null && phoneEditor}
      {!noEmails && (
        <ul aria-label="Emails" className="divide-y divide-border/70 border-t border-border/70 first:border-t-0">
          {detail.emails.map((e) =>
            editing?.kind === 'email' && editing.item.id === e.id ? (
              <li key={e.id}>{emailEditor}</li>
            ) : (
              <EmailRow key={e.id} value={e.value} label={e.label} from={null} onEdit={can ? () => edit('email', e) : undefined} />
            ),
          )}
          {emailsElsewhere.map((e) => (
            <EmailRow key={`${e.from.id}-${e.value}`} value={e.value} from={e.from} />
          ))}
        </ul>
      )}
      {editing?.kind === 'email' && editing.item.id === null && emailEditor}
      {can && !editing && (
        <div className="-ml-2 flex gap-1 pt-1">
          {addButton('phone')}
          {addButton('email')}
        </div>
      )}
    </section>
  );
}

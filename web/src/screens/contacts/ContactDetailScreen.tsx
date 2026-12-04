import { useCallback, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Mail, MessageCircle, Pencil, Phone, PhoneCall, Plus, UserRound, X } from 'lucide-react';
import { Sheet } from '@/components/Sheet';
import { Skeleton } from '@/components/Skeleton';
import { Button } from '@/components/ui/button';
import {
  fieldDateText,
  lastContactedText,
  loadArchiveState,
  loadContactDetail,
  type ArchiveState,
  type ContactDetail,
  type DetailField,
  type DetailPool,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import { unifiedContact, type MatchSource, type UnifiedContact, type UnifiedValue } from '@/matching';
import { addContactToPool, removeContactFromPool, setContactAssignee } from '@/mutations';
import { formatPhone, normalisePhone, telHref, whatsappHref } from '@/phone';
import { assigneeChoices } from '@/reminders';
import { markErrorText, roleLabel, scopeAccess } from '@/runtime';
import { useDeviceHints, useLocalQuery, useRuntime, useScope, useSession } from '@/shell';
import { useAction } from '../useAction';
import { ArchiveActions } from './ArchiveActions';
import { MoveContactsSheet } from './MoveContactsSheet';
import { ContactPhoto } from './ContactPhoto';
import { Section } from './Section';
import { ContactReminders } from '../reminders/ContactReminders';
import { Timeline } from './Timeline';

const chip = 'inline-flex items-center rounded-full border border-border px-2.5 py-0.5 text-sm';

/** "Seva Trust · Students, Parents": where a matched contact is held (§3.8). */
function placeText(s: MatchSource): string {
  return [s.orgName, s.pools.map((p) => p.name).join(', ')].filter(Boolean).join(' · ');
}

/** "Asha Rao · Seva Trust · Students, Parents" for a value of a matched contact. */
function sourceText(s: MatchSource): string {
  return [s.fullName, placeText(s)].filter(Boolean).join(' · ');
}

function FromLabel({ from }: { from: MatchSource }) {
  return <span className="block text-xs text-muted-foreground">from {sourceText(from)}</span>;
}

function PoolChip({ pool, onRemove }: { pool: DetailPool; onRemove?: () => void }) {
  return (
    <li className={chip}>
      {pool.color && <span aria-hidden className="mr-1.5 size-2 rounded-full" style={{ backgroundColor: pool.color }} />}
      <span>{pool.name}</span>
      {pool.archived && <span className="ml-1 text-muted-foreground">(archived)</span>}
      {pool.role && <span className="ml-1.5 text-xs text-muted-foreground">{roleLabel(pool.role, pool.implicit)}</span>}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove from ${pool.name}`}
          onClick={onRemove}
          className="-mr-1.5 ml-1 inline-flex size-6 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-2"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </li>
  );
}

const quiet =
  'inline-flex h-8 items-center gap-1 rounded-full border border-dashed border-border px-2.5 text-sm text-foreground/80 transition hover:bg-muted active:scale-[0.97] focus-visible:outline-2 motion-reduce:transition-none';

/** §3.2: editors add the contact to their pools or take it out; org admins move it (Appendix A). */
function HeldIn({ detail }: { detail: ContactDetail }) {
  const { org } = useScope();
  const { run } = useAction();
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState(false);
  const mine = org?.id === detail.orgId ? org.pools : [];
  const canEditIn = (poolId: string) => mine.some((p) => p.id === poolId && p.role !== 'viewer');
  const addable = detail.canEdit ? mine.filter((p) => p.role !== 'viewer' && !detail.pools.some((d) => d.id === p.id)) : [];
  const only = detail.pools.length === 1 ? detail.pools[0]! : null;
  const canMove = scopeAccess(org, null).orgAdmin && only !== null && mine.length > 1 && !detail.archived;

  return (
    <Section title="Held in">
      <p className="mb-2 text-sm">
        <span className="text-muted-foreground">Organisation: </span>
        <span className="font-medium" data-testid="contact-org">
          {detail.orgName || 'Unknown organisation'}
        </span>
      </p>
      <ul className="flex flex-wrap items-center gap-1.5" aria-label="Pools">
        {detail.pools.map((p) => (
          <PoolChip
            key={p.id}
            pool={p}
            onRemove={
              detail.canEdit && detail.pools.length > 1 && canEditIn(p.id)
                ? () =>
                    void run(
                      'remove_contact_from_pool',
                      (ctx) => removeContactFromPool(ctx, detail.id, p.id),
                      `Removed from ${p.name}`,
                      (ctx) => addContactToPool(ctx, detail.id, p.id),
                    )
                : undefined
            }
          />
        ))}
        {addable.length > 0 && (
          <li>
            <button type="button" className={quiet} onClick={() => setAdding(true)}>
              <Plus aria-hidden className="size-3.5" />
              Add to pool
            </button>
          </li>
        )}
        {canMove && (
          <li>
            <button type="button" className={quiet} onClick={() => setMoving(true)}>
              <ArrowRightLeft aria-hidden className="size-3.5" />
              Move
            </button>
          </li>
        )}
      </ul>
      <Sheet title="Add to pool" open={adding} onClose={() => setAdding(false)}>
        <ul aria-label="Pools" className="flex flex-col">
          {addable.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex h-12 w-full items-center gap-3 rounded-lg px-2 text-left hover:bg-muted focus-visible:outline-2"
                onClick={() => {
                  setAdding(false);
                  void run('add_contact_to_pool', (ctx) => addContactToPool(ctx, detail.id, p.id), `Added to ${p.name}`);
                }}
              >
                <span aria-hidden className="size-3 rounded-full border border-border" style={{ backgroundColor: p.color || undefined }} />
                <span className="flex-1 truncate font-medium">{p.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
      {only && <MoveContactsSheet open={moving} contactIds={[detail.id]} from={only} pools={mine} onClose={() => setMoving(false)} />}
    </Section>
  );
}

/** §3.1: who looks after the contact. Editors pick from the people who can see it. */
function Assignee({ detail }: { detail: ContactDetail }) {
  const userId = useSession().session.accountId;
  const { run } = useAction();
  const [open, setOpen] = useState(false);
  const query = useCallback(
    (db: LocalDb) => (open ? assigneeChoices(db, detail.id, userId) : Promise.resolve([])),
    [open, detail.id, userId],
  );
  const { data: choices } = useLocalQuery(query);
  const current = detail.assignee;
  const assign = (id: string | null, name: string) => {
    setOpen(false);
    if (id === (current?.id ?? null)) return;
    void run('set_contact_assignee', (ctx) => setContactAssignee(ctx, detail.id, id), id ? `Assigned to ${name}` : 'Unassigned', (ctx) =>
      setContactAssignee(ctx, detail.id, current?.id ?? null),
    );
  };
  const label = current ? current.name : 'Unassigned';
  const body = (
    <>
      <UserRound aria-hidden className="size-3.5" />
      <span className="truncate">{label}</span>
    </>
  );
  const option = 'flex h-12 w-full items-center gap-3 rounded-lg px-2 text-left hover:bg-muted focus-visible:outline-2 aria-[current=true]:font-semibold';
  return (
    <>
      {detail.canEdit ? (
        <button
          type="button"
          aria-label={`Assignee: ${label}. Change`}
          data-testid="contact-assignee"
          onClick={() => setOpen(true)}
          className="mt-2 inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-sm transition hover:bg-border active:scale-[0.97] focus-visible:outline-2 motion-reduce:transition-none"
        >
          {body}
        </button>
      ) : (
        <p data-testid="contact-assignee" className="mt-2 inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-sm">
          <span className="sr-only">Assignee: </span>
          {body}
        </p>
      )}
      <Sheet title="Assign to" open={open} onClose={() => setOpen(false)}>
        <ul aria-label="People" className="flex flex-col">
          <li>
            <button type="button" className={option} aria-current={current?.id === userId} onClick={() => assign(userId, 'you')}>
              Me
            </button>
          </li>
          {choices?.map((c) => (
            <li key={c.id}>
              <button type="button" className={option} aria-current={current?.id === c.id} onClick={() => assign(c.id, c.name)}>
                <span className="truncate">{c.name}</span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" className={`${option} text-muted-foreground`} aria-current={current === null} onClick={() => assign(null, '')}>
              No one
            </button>
          </li>
        </ul>
      </Sheet>
    </>
  );
}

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

function PhoneRow({
  contactId,
  value,
  normalised,
  country,
  label,
  from,
  onPhone,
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
}) {
  const { session } = useSession();
  const e164 = normalised ?? normalisePhone(value, country);
  const whatsapp = whatsappHref(e164);
  const shown = formatPhone(value, country);
  return (
    <li className="flex items-center gap-1.5 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block">{shown}</span>
        {label && <span className="block text-xs text-muted-foreground">{label}</span>}
        {from && <FromLabel from={from} />}
        {onPhone && <span className="block text-xs text-muted-foreground">On your phone as {onPhone}</span>}
      </span>
      <a
        href={telHref(value, e164)}
        aria-label={`Call ${shown}`}
        // Logged as the dialer opens (§6.3).
        onClick={() => session.startCall(contactId, shown)}
        className={phoneAction}
      >
        <Phone aria-hidden className="size-[18px]" />
      </a>
      {whatsapp && (
        <>
          <a href={whatsapp} target="_blank" rel="noreferrer noopener" aria-label={`WhatsApp message to ${shown}`} className={`${phoneAction} text-emerald-700 dark:text-emerald-300`}>
            <MessageCircle aria-hidden className="size-[18px]" />
          </a>
          <a
            href={whatsapp}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`WhatsApp call to ${shown}`}
            // WhatsApp has no link that starts a call: the chat opens and the attempt is logged (§6.3).
            onClick={() => session.startCall(contactId, shown, 'whatsapp')}
            className={`${phoneAction} text-emerald-700 dark:text-emerald-300`}
          >
            <PhoneCall aria-hidden className="size-[18px]" />
          </a>
        </>
      )}
    </li>
  );
}

const phoneAction =
  'inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border transition hover:bg-muted active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none';

function EmailRow({ value, label, from }: { value: string; label?: string; from: MatchSource | null }) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      <Mail aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <a href={`mailto:${value}`} className="block break-all underline">
          {value}
        </a>
        {label && <span className="block text-xs text-muted-foreground">{label}</span>}
        {from && <FromLabel from={from} />}
      </span>
    </li>
  );
}

const fromOthers = (values: UnifiedValue[]) => values.filter((v): v is UnifiedValue & { from: MatchSource } => v.from !== null);

function Matches({ detail, unified }: { detail: ContactDetail; unified: UnifiedContact }) {
  const { session } = useSession();
  const { notices } = useRuntime();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      notices.push({ kind: 'info', text: done });
    } catch (e) {
      notices.push({ kind: 'error', text: markErrorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Same person elsewhere">
      <p className="mb-2 text-xs text-muted-foreground">
        Matched by phone or email across your pools and organisations. Nothing is merged; changes go to each contact
        separately.
      </p>
      <ul className="flex flex-col gap-3" aria-label="Matched contacts">
        {unified.matches.map((m) => (
          <li key={m.contact.id} className="rounded-xl border border-border bg-card p-3">
            <Link to={`/contacts/${m.contact.id}`} className="font-medium underline">
              {m.contact.fullName}
            </Link>
            {m.contact.archived && <span className="ml-1 text-sm text-muted-foreground">(archived)</span>}
            <span className="block text-sm text-muted-foreground">{placeText(m.contact)}</span>
            <span className="block text-xs text-muted-foreground">Matched on {m.on.join(', ')}</span>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => session.notSamePerson(detail.id, m.contact.id),
                    `${m.contact.fullName} is no longer shown as the same person.`,
                  )
                }
              >
                Not the same person
              </Button>
              {m.on.map((value) => (
                <Button
                  key={value}
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run(() => session.ignoreForMatching(value), `${value} is now ignored for matching.`)}
                >
                  Ignore {value} for matching
                </Button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ArchiveSection({ detail, archive }: { detail: ContactDetail; archive: ArchiveState }) {
  const navigate = useNavigate();
  if (!archive.canArchive && !archive.canRestore && !archive.canPurge) return null;
  return (
    <Section title="Archive">
      {archive.archived && archive.archivedAt === null && (
        <p className="mb-2 text-sm text-muted-foreground">The archive reaches the server with the next sync.</p>
      )}
      <ArchiveActions
        contactId={detail.id}
        name={detail.fullName}
        choices={archive}
        onPurged={() => navigate('/contacts/archive', { replace: true })}
      />
    </Section>
  );
}

function Detail({ detail, unified, archive }: { detail: ContactDetail; unified: UnifiedContact | null; archive: ArchiveState | null }) {
  const deviceHint = useDeviceHints(detail.country);
  const otherNames = unified ? fromOthers(unified.names) : [];
  const otherAddresses = unified ? fromOthers(unified.addresses) : [];
  const otherPhones = unified ? fromOthers(unified.phones) : [];
  const otherEmails = unified ? fromOthers(unified.emails) : [];
  const hasTags = detail.tags.length > 0 || detail.flags.length > 0;

  return (
    <>
      <div className="flex items-start gap-4 px-4 pb-4">
        <ContactPhoto name={detail.fullName} path={detail.photoPath} />
        <div className="min-w-0 flex-1">
          <h1 id="contact-title" className="text-xl font-semibold break-words">
            {detail.fullName}
          </h1>
          {otherNames.length > 0 && (
            <ul className="text-sm text-muted-foreground" aria-label="Other names">
              {otherNames.map((n) => (
                <li key={`${n.from.id}-${n.value}`}>
                  Also {n.value} <span className="text-xs">({placeText(n.from)})</span>
                </li>
              ))}
            </ul>
          )}
          {detail.about && (
            <p className="text-foreground/80 break-words" data-testid="contact-about">
              {detail.about}
            </p>
          )}
          <p className="mt-1 text-sm text-muted-foreground" data-testid="contact-level">
            Level: <span className="font-medium text-foreground">{detail.level?.name ?? 'None'}</span>
          </p>
          <p className="text-sm text-muted-foreground" data-testid="contact-last-contacted">
            Last contacted: <span className="font-medium text-foreground">{lastContactedText(detail.lastContacted)}</span>
          </p>
          <Assignee detail={detail} />
        </div>
        {detail.canEdit && (
          <Link
            to={`/contacts/${detail.id}/edit`}
            viewTransition
          aria-label="Edit"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border transition hover:bg-muted active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none"
          >
            <Pencil aria-hidden className="size-4" />
          </Link>
        )}
      </div>

      {detail.archived ? (
        <p role="note" className="mx-4 mb-3 rounded-md bg-muted p-3 text-sm">
          This contact is archived. It cannot be edited until it is restored.
        </p>
      ) : (
        !detail.canEdit && (
          <p role="note" data-testid="view-only" className="mx-4 mb-3 rounded-md bg-muted p-3 text-sm">
            View only: you can add notes, log calls and set reminders for yourself. Editors of its pools change its details.
          </p>
        )
      )}

      <Section title="Phones">
        {detail.phones.length + otherPhones.length === 0 ? (
          <p className="text-sm text-muted-foreground">No phone numbers.</p>
        ) : (
          <ul aria-label="Phone numbers">
            {detail.phones.map((p) => (
              <PhoneRow
                key={p.id}
                contactId={detail.id}
                value={p.value}
                normalised={p.normalised}
                country={detail.country}
                label={p.label}
                from={null}
                onPhone={deviceHint(p.value)}
              />
            ))}
            {otherPhones.map((p) => (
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
      </Section>

      {detail.emails.length + otherEmails.length > 0 && (
        <Section title="Emails">
          <ul aria-label="Emails">
            {detail.emails.map((e) => (
              <EmailRow key={e.id} value={e.value} label={e.label} from={null} />
            ))}
            {otherEmails.map((e) => (
              <EmailRow key={`${e.from.id}-${e.value}`} value={e.value} from={e.from} />
            ))}
          </ul>
        </Section>
      )}

      {(detail.address.trim() || otherAddresses.length > 0) && (
        <Section title="Address">
          <ul>
            {detail.address.trim() && <li className="whitespace-pre-wrap">{detail.address}</li>}
            {otherAddresses.map((a) => (
              <li key={`${a.from.id}-${a.value}`} className="mt-1 whitespace-pre-wrap">
                {a.value}
                <FromLabel from={a.from} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {hasTags && (
        <Section title="Tags and flags">
          <ul className="flex flex-wrap gap-1.5" aria-label="Tags and flags">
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
        </Section>
      )}

      {detail.fields.length > 0 && (
        <Section title="Details">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[minmax(8rem,auto)_1fr]">
            {detail.fields.map((f) => (
              <div key={f.id} className="contents">
                <dt className="text-sm text-muted-foreground">{f.name}</dt>
                <dd className="mb-1 sm:mb-0">
                  <FieldValue field={f} />
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      <ContactReminders contactId={detail.id} />

      <Timeline contactId={detail.id} />

      <HeldIn detail={detail} />

      {unified && unified.matches.length > 0 && <Matches detail={detail} unified={unified} />}

      {archive && <ArchiveSection detail={detail} archive={archive} />}

      {detail.source === 'imported' && (
        <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          Imported{detail.sourceRef ? ` from ${detail.sourceRef}` : ''}
        </p>
      )}
    </>
  );
}

function ContactDetailView({ contactId }: { contactId: string }) {
  const { pool } = useScope();
  const poolId = pool?.id;
  const userId = useSession().session.accountId;
  const navigate = useNavigate();
  const location = useLocation();
  const query = useCallback(
    async (db: LocalDb) => {
      const detail = await loadContactDetail(db, contactId, userId);
      if (!detail) return null;
      const unified = await unifiedContact(db, contactId, poolId ? { poolId } : {});
      const archive = await loadArchiveState(db, contactId, userId);
      return { detail, unified, archive };
    },
    [contactId, poolId, userId],
  );
  const { data } = useLocalQuery(query);
  // Back keeps the list's search and filters (they live in its address).
  const back = () => (location.key !== 'default' ? navigate(-1) : navigate('/contacts'));

  return (
    <article className="mx-auto max-w-3xl pb-8" aria-labelledby={data ? 'contact-title' : undefined}>
      <div className="p-2">
        <Button variant="outline" size="sm" onClick={back}>
          <ArrowLeft aria-hidden className="mr-1 size-4" />
          Back
        </Button>
      </div>
      {data === undefined ? (
        <div role="status" aria-label="Loading contact…" className="flex items-start gap-4 px-4 pb-4">
          <Skeleton className="size-16 rounded-full" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        </div>
      ) : data === null ? (
        <div className="p-4 text-sm text-muted-foreground">
          <h1 className="mb-1 text-lg font-semibold text-foreground">Contact not found</h1>
          <p>This contact is not on this device. It may have been removed, or you may no longer have access to it.</p>
        </div>
      ) : (
        <Detail detail={data.detail} unified={data.unified} archive={data.archive} />
      )}
    </article>
  );
}

/** §3.7: one contact from the local db with its matches from other pools and orgs (§3.8). */
export function ContactDetailScreen() {
  const { contactId = '' } = useParams();
  return <ContactDetailView key={contactId} contactId={contactId} />;
}

import { useCallback, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Mail, Pencil, Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LoadingState } from '@/components/BlankState';
import {
  fieldDateText,
  lastContactedText,
  loadArchiveState,
  loadContactDetail,
  telHref,
  type ArchiveState,
  type ContactDetail,
  type DetailField,
  type DetailPool,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import { unifiedContact, type MatchSource, type UnifiedContact, type UnifiedValue } from '@/matching';
import { markErrorText, roleLabel } from '@/runtime';
import { useDeviceHints, useLocalQuery, useRuntime, useScope, useSession } from '@/shell';
import { ArchiveActions } from './ArchiveActions';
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
  return <span className="block text-xs text-neutral-600">from {sourceText(from)}</span>;
}

function PoolChip({ pool }: { pool: DetailPool }) {
  return (
    <li className={chip}>
      {pool.color && <span aria-hidden className="mr-1.5 size-2 rounded-full" style={{ backgroundColor: pool.color }} />}
      <span>{pool.name}</span>
      {pool.archived && <span className="ml-1 text-neutral-600">(archived)</span>}
      {pool.role && <span className="ml-1.5 text-xs text-neutral-600">{roleLabel(pool.role, pool.implicit)}</span>}
    </li>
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
        <a href={telHref(value)} className="underline">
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
  label,
  from,
  onPhone,
}: {
  contactId: string;
  value: string;
  label?: string;
  from: MatchSource | null;
  /** §5.2: the name this phone has for the number, read-only and never uploaded. */
  onPhone?: string | null;
}) {
  const { session } = useSession();
  return (
    <li className="flex items-center gap-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block">{value}</span>
        {label && <span className="block text-xs text-neutral-600">{label}</span>}
        {from && <FromLabel from={from} />}
        {onPhone && <span className="block text-xs text-neutral-600">On your phone as {onPhone}</span>}
      </span>
      <a
        href={telHref(value)}
        aria-label={`Call ${value}`}
        // Remembered before the dialer opens, so "Log this call?" survives the app being killed (§6.3).
        onClick={() => session.startCall(contactId, value)}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <Phone aria-hidden className="size-4" />
        Call
      </a>
    </li>
  );
}

function EmailRow({ value, label, from }: { value: string; label?: string; from: MatchSource | null }) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      <Mail aria-hidden className="size-4 shrink-0 text-neutral-500" />
      <span className="min-w-0 flex-1">
        <a href={`mailto:${value}`} className="block break-all underline">
          {value}
        </a>
        {label && <span className="block text-xs text-neutral-600">{label}</span>}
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
      <p className="mb-2 text-xs text-neutral-600">
        Matched by phone or email across your pools and organisations. Nothing is merged; changes go to each contact
        separately.
      </p>
      <ul className="flex flex-col gap-3" aria-label="Matched contacts">
        {unified.matches.map((m) => (
          <li key={m.contact.id} className="rounded-md border border-border p-3">
            <Link to={`/contacts/${m.contact.id}`} className="font-medium underline">
              {m.contact.fullName}
            </Link>
            {m.contact.archived && <span className="ml-1 text-sm text-neutral-600">(archived)</span>}
            <span className="block text-sm text-neutral-600">{placeText(m.contact)}</span>
            <span className="block text-xs text-neutral-600">Matched on {m.on.join(', ')}</span>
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
        <p className="mb-2 text-sm text-neutral-600">The archive reaches the server with the next sync.</p>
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
            <ul className="text-sm text-neutral-600" aria-label="Other names">
              {otherNames.map((n) => (
                <li key={`${n.from.id}-${n.value}`}>
                  Also {n.value} <span className="text-xs">({placeText(n.from)})</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-sm text-neutral-600" data-testid="contact-level">
            Level: <span className="font-medium text-neutral-800">{detail.level?.name ?? 'None'}</span>
          </p>
          <p className="text-sm text-neutral-600" data-testid="contact-last-contacted">
            Last contacted: <span className="font-medium text-neutral-800">{lastContactedText(detail.lastContacted)}</span>
          </p>
        </div>
        {detail.canEdit && (
          <Link
            to={`/contacts/${detail.id}/edit`}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <Pencil aria-hidden className="size-4" />
            Edit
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

      <Section title="Held in">
        <p className="mb-2 text-sm">
          <span className="text-neutral-600">Organisation: </span>
          <span className="font-medium" data-testid="contact-org">
            {detail.orgName || 'Unknown organisation'}
          </span>
        </p>
        <ul className="flex flex-wrap gap-1.5" aria-label="Pools">
          {detail.pools.map((p) => (
            <PoolChip key={p.id} pool={p} />
          ))}
        </ul>
      </Section>

      <Section title="Phones">
        {detail.phones.length + otherPhones.length === 0 ? (
          <p className="text-sm text-neutral-600">No phone numbers.</p>
        ) : (
          <ul aria-label="Phone numbers">
            {detail.phones.map((p) => (
              <PhoneRow key={p.id} contactId={detail.id} value={p.value} label={p.label} from={null} onPhone={deviceHint(p.value)} />
            ))}
            {otherPhones.map((p) => (
              <PhoneRow key={`${p.from.id}-${p.value}`} contactId={p.from.id} value={p.value} from={p.from} onPhone={deviceHint(p.value)} />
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
                <dt className="text-sm text-neutral-600">{f.name}</dt>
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

      {unified && unified.matches.length > 0 && <Matches detail={detail} unified={unified} />}

      {archive && <ArchiveSection detail={detail} archive={archive} />}

      {detail.source === 'imported' && (
        <p className="border-t border-border px-4 py-3 text-xs text-neutral-600">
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
      const detail = await loadContactDetail(db, contactId);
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
        <LoadingState>Loading contact…</LoadingState>
      ) : data === null ? (
        <div className="p-4 text-sm text-neutral-600">
          <h1 className="mb-1 text-lg font-semibold text-neutral-900">Contact not found</h1>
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

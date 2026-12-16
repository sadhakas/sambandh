import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRightLeft, Camera, Check, Info, Mail, Phone, Plus, UserRound, UserX, X } from 'lucide-react';
import { BlankState } from '@/components/BlankState';
import { Sheet } from '@/components/Sheet';
import { Skeleton } from '@/components/Skeleton';
import { Button } from '@/components/ui/button';
import { WhatsAppIcon } from '@/components/WhatsAppIcon';
import {
  lastContactedText,
  loadArchiveState,
  loadContactDetail,
  loadContactDraft,
  loadFormSchema,
  type ArchiveState,
  type ContactDetail,
  type DetailPool,
  type EditableContact,
  type FormSchema,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import { useMedia } from '@/lib/useMedia';
import { cn } from '@/lib/utils';
import { unifiedContact, type MatchSource, type UnifiedContact } from '@/matching';
import { addContactToPool, removeContactFromPool, setContactAssignee } from '@/mutations';
import { formatPhone, normalisePhone, telHref, whatsappHref } from '@/phone';
import { assigneeChoices } from '@/reminders';
import { markErrorText, photoErrorText, roleLabel, scopeAccess } from '@/runtime';
import { PageHeader, useLocalQuery, useRuntime, useScope, useSession } from '@/shell';
import { useAction } from '../useAction';
import { ArchiveActions } from './ArchiveActions';
import { MoveContactsSheet } from './MoveContactsSheet';
import { ContactPhoto } from './ContactPhoto';
import { Section } from './Section';
import { ContactChannels, FromLabel } from './ContactChannels';
import { ContactFields, GroupBar, useGroupChoice } from './ContactFields';
import { FieldRow, ghost, InlineText, useContactSave } from './inline';
import { PhotoFileError, preparePhoto } from './photoFile';
import { ContactReminders } from '../reminders/ContactReminders';
import { Timeline } from './Timeline';

const chip = 'inline-flex h-8 items-center rounded-full bg-muted pr-3 pl-2.5 text-sm font-medium mouse:h-7 mouse:text-[13px]';
const valueText = 'flex h-10 min-w-0 items-center gap-2 px-2 text-base mouse:h-8 mouse:text-sm';
const sheetRow =
  'flex h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 mouse:h-10 mouse:text-sm';

/** "Seva Trust · Students, Parents": where a matched contact is held (§3.8). */
function placeText(s: MatchSource): string {
  return [s.orgName, s.pools.map((p) => p.name).join(', ')].filter(Boolean).join(' · ');
}

function PoolChip({ pool, onRemove }: { pool: DetailPool; onRemove?: () => void }) {
  return (
    <li className={chip}>
      <span aria-hidden className="mr-1.5 size-2 rounded-full bg-border-strong" style={{ backgroundColor: pool.color || undefined }} />
      <span>{pool.name}</span>
      {pool.archived && <span className="ml-1 font-normal text-muted-foreground">(archived)</span>}
      {pool.role && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{roleLabel(pool.role, pool.implicit)}</span>}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove from ${pool.name}`}
          onClick={onRemove}
          className="-mr-2 ml-1 inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-border hover:text-foreground focus-visible:outline-2 mouse:size-5"
        >
          <X aria-hidden className="size-3.5 mouse:size-3" />
        </button>
      )}
    </li>
  );
}

const quiet =
  'inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-dashed border-border-strong px-2.5 text-sm font-medium text-muted-foreground transition hover:border-solid hover:bg-muted/70 hover:text-foreground active:scale-[0.97] focus-visible:outline-2 motion-reduce:transition-none mouse:h-7 mouse:text-[13px]';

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
      <p className="mb-2.5 text-sm">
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
                className={sheetRow}
                onClick={() => {
                  setAdding(false);
                  void run('add_contact_to_pool', (ctx) => addContactToPool(ctx, detail.id, p.id), `Added to ${p.name}`);
                }}
              >
                <span aria-hidden className="size-2.5 rounded-full bg-border-strong" style={{ backgroundColor: p.color || undefined }} />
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
      <UserRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className={cn('truncate', !current && 'text-subtle')}>{label}</span>
    </>
  );
  const option = (on: boolean) => cn(sheetRow, on && 'font-semibold');
  const tick = (on: boolean) => on && <Check aria-hidden className="ml-auto size-4 shrink-0 text-primary" />;
  return (
    <>
      {detail.canEdit ? (
        <button
          type="button"
          aria-label={`Assignee: ${label}. Change`}
          data-testid="contact-assignee"
          onClick={() => setOpen(true)}
          className={cn(ghost, 'flex h-10 cursor-pointer items-center gap-2 text-left focus-visible:outline-2 mouse:h-8')}
        >
          {body}
        </button>
      ) : (
        <p data-testid="contact-assignee" className={valueText}>
          <span className="sr-only">Assignee: </span>
          {body}
        </p>
      )}
      <Sheet title="Assign to" open={open} onClose={() => setOpen(false)}>
        <ul aria-label="People" className="flex flex-col">
          <li>
            <button type="button" className={option(current?.id === userId)} aria-current={current?.id === userId} onClick={() => assign(userId, 'you')}>
              Me
              {tick(current?.id === userId)}
            </button>
          </li>
          {choices?.map((c) => (
            <li key={c.id}>
              <button type="button" className={option(current?.id === c.id)} aria-current={current?.id === c.id} onClick={() => assign(c.id, c.name)}>
                <span className="truncate">{c.name}</span>
                {tick(current?.id === c.id)}
              </button>
            </li>
          ))}
          <li>
            <button type="button" className={cn(option(current === null), 'text-muted-foreground')} aria-current={current === null} onClick={() => assign(null, '')}>
              No one
              {tick(current === null)}
            </button>
          </li>
        </ul>
      </Sheet>
    </>
  );
}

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
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">
        Matched by phone or email across your pools and organisations. Nothing is merged; changes go to each contact
        separately.
      </p>
      <ul className="flex flex-col gap-2.5" aria-label="Matched contacts">
        {unified.matches.map((m) => (
          <li key={m.contact.id} className="rounded-xl border border-border p-3">
            <Link to={`/contacts/${m.contact.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
              {m.contact.fullName}
            </Link>
            {m.contact.archived && <span className="ml-1 text-sm text-muted-foreground">(archived)</span>}
            <span className="block text-sm text-muted-foreground">{placeText(m.contact)}</span>
            <span className="block text-xs text-muted-foreground">Matched on {m.on.join(', ')}</span>
            <div className="mt-2.5 flex flex-wrap gap-2">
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

const photoSize = 'size-20 text-2xl md:size-16 md:text-xl';

/** The photo; editors tap it to choose another or remove it (photos need a connection). */
function PhotoControl({ detail }: { detail: ContactDetail }) {
  const { session, state } = useSession();
  const { notices } = useRuntime();
  const [open, setOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const online = state.live.network === 'online';
  if (!detail.canEdit) return <ContactPhoto name={detail.fullName} path={detail.photoPath} className={photoSize} />;
  const store = (blob: Blob | null) => {
    setOpen(false);
    session.setPhoto(detail.id, blob).then(
      () => notices.push({ kind: 'info', text: blob ? 'Photo saved' : 'Photo removed' }),
      (e: unknown) => notices.push({ kind: 'error', text: photoErrorText(e) }),
    );
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      store(await preparePhoto(f));
    } catch (e) {
      notices.push({
        kind: 'error',
        text: e instanceof PhotoFileError ? 'That file is not a picture this device can read.' : 'The picture could not be read.',
      });
    }
  };
  return (
    <>
      <button
        type="button"
        aria-label={detail.photoPath ? 'Change photo' : 'Add photo'}
        onClick={() => (detail.photoPath ? setOpen(true) : file.current?.click())}
        disabled={!online}
        title={online ? undefined : 'Photos need a connection'}
        className="group relative shrink-0 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default"
      >
        <ContactPhoto name={detail.fullName} path={detail.photoPath} className={photoSize} />
        <span
          aria-hidden
          className="absolute -right-0.5 -bottom-0.5 inline-flex size-7 items-center justify-center rounded-full bg-card text-muted-foreground shadow-sm ring-1 ring-border transition group-hover:text-foreground group-disabled:opacity-40 motion-reduce:transition-none md:size-6"
        >
          <Camera className="size-3.5 md:size-3" />
        </span>
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label="Photo file"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <Sheet title="Photo" open={open} onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-2">
          <Button variant="outline" onClick={() => file.current?.click()}>
            Choose another photo
          </Button>
          <Button variant="ghost" className="text-danger-foreground hover:bg-danger-soft" onClick={() => store(null)}>
            Remove photo
          </Button>
        </div>
      </Sheet>
    </>
  );
}

function LevelControl({ detail, schema }: { detail: ContactDetail; schema: FormSchema | null }) {
  const save = useContactSave(detail.id);
  const levels = schema?.levels ?? [];
  if (!detail.canEdit || levels.length === 0)
    return detail.level ? (
      <p className={valueText} data-testid="contact-level">
        <span className="sr-only">Level: </span>
        <span className="truncate">{detail.level.name}</span>
      </p>
    ) : (
      <p className={cn(valueText, 'text-subtle')}>No level</p>
    );
  return (
    <select
      aria-label="Level"
      data-testid="contact-level"
      className={cn(ghost, 'h-10 pr-8 mouse:h-8', !detail.level && 'text-subtle')}
      value={detail.level?.id ?? ''}
      onChange={(e) => void save({ levelId: e.target.value || null })}
    >
      <option value="">No level</option>
      {levels.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

const tile =
  'inline-flex h-[3.75rem] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl text-xs font-semibold transition active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none mouse:h-9 mouse:flex-row mouse:gap-2 mouse:rounded-lg mouse:text-sm mouse:font-medium';
const tilePlain = 'border border-border-strong/80 bg-card shadow-xs hover:border-border-strong hover:bg-muted/60 dark:hover:bg-muted';

/** The first number and address, one tap away: what this page is opened for most. */
function QuickActions({ detail }: { detail: ContactDetail }) {
  const { session } = useSession();
  const phone = detail.phones[0];
  const email = detail.emails[0];
  if (!phone && !email) return null;
  const e164 = phone ? (phone.normalised ?? normalisePhone(phone.value, detail.country)) : null;
  const shown = phone ? formatPhone(phone.value, detail.country) : '';
  const whatsapp = whatsappHref(e164);
  return (
    <div className="mt-4 flex gap-2" role="group" aria-label="Quick actions">
      {phone && (
        <a
          href={telHref(phone.value, e164)}
          aria-label={`Call ${detail.fullName}`}
          title={shown}
          // Logged as the dialer opens (§6.3).
          onClick={() => session.startCall(detail.id, shown)}
          className={cn(tile, 'bg-primary text-primary-foreground shadow-button hover:bg-primary-hover')}
        >
          <Phone aria-hidden className="size-5 mouse:size-4" />
          Call
        </a>
      )}
      {whatsapp && (
        <a href={whatsapp} target="_blank" rel="noreferrer noopener" aria-label={`WhatsApp ${detail.fullName}`} title={shown} className={cn(tile, tilePlain)}>
          <WhatsAppIcon className="mouse:size-4" />
          WhatsApp
        </a>
      )}
      {email && (
        <a href={`mailto:${email.value}`} aria-label={`Email ${detail.fullName}`} title={email.value} className={cn(tile, tilePlain)}>
          <Mail aria-hidden className="size-5 text-muted-foreground mouse:size-4" />
          Email
        </a>
      )}
    </div>
  );
}

function Notice({ children, testId }: { children: string; testId?: string }) {
  return (
    <p role="note" data-testid={testId} className="flex gap-2.5 rounded-xl bg-info-soft px-3.5 py-3 text-sm leading-relaxed text-info-foreground">
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

interface DetailData {
  detail: ContactDetail;
  unified: UnifiedContact | null;
  archive: ArchiveState | null;
  contact: EditableContact | null;
  schema: FormSchema | null;
}

const inherit = 'text-[length:inherit] leading-[inherit] mouse:text-[length:inherit]';

function Detail({ detail, unified, archive, contact, schema }: DetailData) {
  const save = useContactSave(detail.id);
  const { chosen, choose } = useGroupChoice(schema);
  const [search, setSearch] = useState('');
  const otherNames = unified ? unified.names.filter((n) => n.from !== null) : [];
  const otherAddresses = unified ? unified.addresses.filter((a) => a.from !== null) : [];
  const editable = detail.canEdit && contact !== null;
  // Two columns need the room: on anything narrower the page is one column, activity before the fine print.
  const wide = useMedia(TWO_COLUMNS);
  const extras = (
    <>
      <HeldIn detail={detail} />
      {unified && unified.matches.length > 0 && <Matches detail={detail} unified={unified} />}
      {archive && <ArchiveSection detail={detail} archive={archive} />}
      {detail.source === 'imported' && <p className="px-1 text-xs text-muted-foreground">Imported{detail.sourceRef ? ` from ${detail.sourceRef}` : ''}</p>}
    </>
  );

  return (
    <>
      {detail.archived ? (
        <Notice>This contact is archived. It cannot be edited until it is restored.</Notice>
      ) : (
        !detail.canEdit && (
          <Notice testId="view-only">
            View only: you can add notes, log calls and set reminders for yourself. Editors of its pools change its details.
          </Notice>
        )
      )}

      <div className={columns}>
        <div className="flex min-w-0 flex-col gap-4 xl:gap-5">
          <section aria-label="Profile" className="surface px-4 pt-5 pb-3 md:px-5">
            <div className="flex flex-col items-center gap-3 max-md:text-center md:flex-row md:items-start md:gap-4">
              <PhotoControl detail={detail} />
              <div className="w-full min-w-0 flex-1 md:pt-1">
                <h1 id="contact-title" className="text-[22px] leading-7 font-semibold tracking-tight break-words md:text-xl md:leading-7">
                  {editable ? (
                    <InlineText
                      value={detail.fullName}
                      label="Full name"
                      placeholder="Name"
                      required
                      className={cn(inherit, 'font-semibold tracking-tight')}
                      onSave={(fullName) => void save({ fullName })}
                    />
                  ) : (
                    detail.fullName
                  )}
                </h1>
                {otherNames.length > 0 && (
                  <ul className="text-sm text-muted-foreground" aria-label="Other names">
                    {otherNames.map((n) => (
                      <li key={`${n.from!.id}-${n.value}`}>
                        Also {n.value} <span className="text-xs">({placeText(n.from!)})</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-0.5 text-[15px] leading-6">
                  {editable ? (
                    <InlineText
                      value={detail.about}
                      label="About"
                      placeholder="Add a line about them"
                      maxLength={500}
                      testId="contact-about"
                      className={cn(inherit, 'text-muted-foreground')}
                      onSave={(about) => void save({ about })}
                    />
                  ) : (
                    detail.about && (
                      <p className="break-words text-muted-foreground" data-testid="contact-about">
                        {detail.about}
                      </p>
                    )
                  )}
                </div>
              </div>
            </div>
            <QuickActions detail={detail} />
            <div className="mt-4 flex flex-col border-t border-border pt-2">
              <FieldRow label="Level">
                <LevelControl detail={detail} schema={schema} />
              </FieldRow>
              <FieldRow label="Assignee">
                <Assignee detail={detail} />
              </FieldRow>
              <FieldRow label="Last contacted">
                <p className={valueText} data-testid="contact-last-contacted">
                  <span className="sr-only">Last contacted: </span>
                  {lastContactedText(detail.lastContacted)}
                </p>
              </FieldRow>
            </div>
          </section>

          <Section title="Details">
            {editable && schema && <GroupBar schema={schema} chosen={chosen} onChoose={choose} search={search} onSearch={setSearch} />}
            {!search.trim() && <ContactChannels detail={detail} otherPhones={unified?.phones} otherEmails={unified?.emails} />}
            <div className="mt-2 border-t border-border pt-2 first:mt-0 first:border-t-0 first:pt-0 empty:hidden">
              <ContactFields detail={detail} contact={contact} schema={schema} chosen={chosen} search={search} />
              {otherAddresses.length > 0 && (
                <ul className="mt-2 text-[15px] mouse:text-sm" aria-label="Addresses elsewhere">
                  {otherAddresses.map((a) => (
                    <li key={`${a.from!.id}-${a.value}`} className="mt-1 whitespace-pre-wrap">
                      {a.value}
                      <FromLabel from={a.from!} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>

          {wide && extras}
        </div>

        <div className="flex min-w-0 flex-col gap-4 xl:gap-5">
          <ContactReminders contactId={detail.id} />
          <Timeline contactId={detail.id} />
          {!wide && extras}
        </div>
      </div>
    </>
  );
}

const TWO_COLUMNS = '(min-width: 80rem)';
const columns = 'flex flex-col gap-4 xl:grid xl:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] xl:items-start xl:gap-5';

function ContactDetailView({ contactId }: { contactId: string }) {
  const { pool } = useScope();
  const poolId = pool?.id;
  const userId = useSession().session.accountId;
  const query = useCallback(
    async (db: LocalDb) => {
      const detail = await loadContactDetail(db, contactId, userId);
      if (!detail) return null;
      const unified = await unifiedContact(db, contactId, poolId ? { poolId } : {});
      const archive = await loadArchiveState(db, contactId, userId);
      const [contact, schema] = await Promise.all([
        detail.canEdit ? loadContactDraft(db, contactId) : Promise.resolve(null),
        loadFormSchema(db, detail.orgId),
      ]);
      return { detail, unified, archive, contact, schema };
    },
    [contactId, poolId, userId],
  );
  const { data } = useLocalQuery(query);

  return (
    <article
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-3 pt-3 pb-10 md:px-8 md:pt-6 xl:max-w-6xl xl:gap-5"
      aria-labelledby={data ? 'contact-title' : undefined}
    >
      <PageHeader back="/contacts" />
      {data === undefined ? (
        <div role="status" aria-label="Loading contact…" className={columns}>
          <div className="surface flex items-start gap-4 p-5">
            <Skeleton className="size-16 rounded-full" />
            <div className="flex flex-1 flex-col gap-2.5 pt-1">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
            </div>
          </div>
          <div className="surface flex flex-col gap-3 p-5">
            <Skeleton className="h-5 w-1/4" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      ) : data === null ? (
        <div className="surface">
          <BlankState
            icon={UserX}
            blank={{
              kind: 'empty',
              title: 'Contact not found',
              hint: 'This contact is not on this device. It may have been removed, or you may no longer have access to it.',
            }}
          />
        </div>
      ) : (
        <Detail key={data.detail.orgId} {...data} />
      )}
    </article>
  );
}

/** §3.7: one contact from the local db with its matches from other pools and orgs (§3.8). */
export function ContactDetailScreen() {
  const { contactId = '' } = useParams();
  return <ContactDetailView key={contactId} contactId={contactId} />;
}

import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRightLeft, Camera, Clock, Plus, Signal, UserRound, X } from 'lucide-react';
import { Sheet } from '@/components/Sheet';
import { Skeleton } from '@/components/Skeleton';
import { Button } from '@/components/ui/button';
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
import { unifiedContact, type MatchSource, type UnifiedContact } from '@/matching';
import { addContactToPool, removeContactFromPool, setContactAssignee } from '@/mutations';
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
import { InlineText, useContactSave } from './inline';
import { PhotoFileError, preparePhoto } from './photoFile';
import { ContactReminders } from '../reminders/ContactReminders';
import { Timeline } from './Timeline';

const chip = 'inline-flex items-center rounded-full border border-border px-2.5 py-0.5 text-sm';

/** "Seva Trust · Students, Parents": where a matched contact is held (§3.8). */
function placeText(s: MatchSource): string {
  return [s.orgName, s.pools.map((p) => p.name).join(', ')].filter(Boolean).join(' · ');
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
          className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-sm transition hover:bg-border active:scale-[0.97] focus-visible:outline-2 motion-reduce:transition-none"
        >
          {body}
        </button>
      ) : (
        <p data-testid="contact-assignee" className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-sm">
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

/** The photo; editors tap it to choose another or remove it (photos need a connection). */
function PhotoControl({ detail }: { detail: ContactDetail }) {
  const { session, state } = useSession();
  const { notices } = useRuntime();
  const [open, setOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const online = state.live.network === 'online';
  if (!detail.canEdit) return <ContactPhoto name={detail.fullName} path={detail.photoPath} />;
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
        className="group relative shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <ContactPhoto name={detail.fullName} path={detail.photoPath} />
        <span
          aria-hidden
          className="absolute -right-0.5 -bottom-0.5 inline-flex size-6 items-center justify-center rounded-full border-2 border-background bg-foreground text-background transition group-hover:scale-110 group-disabled:opacity-40 motion-reduce:transition-none"
        >
          <Camera className="size-3" />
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
          <Button variant="ghost" className="text-red-700 dark:text-red-300" onClick={() => store(null)}>
            Remove photo
          </Button>
        </div>
      </Sheet>
    </>
  );
}

const metaChip = 'inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-sm';

function LevelControl({ detail, schema }: { detail: ContactDetail; schema: FormSchema | null }) {
  const save = useContactSave(detail.id);
  const levels = schema?.levels ?? [];
  if (!detail.canEdit || levels.length === 0)
    return detail.level ? (
      <p className={metaChip} data-testid="contact-level">
        <Signal aria-hidden className="size-3.5" />
        <span className="sr-only">Level: </span>
        <span className="truncate">{detail.level.name}</span>
      </p>
    ) : null;
  return (
    <label className={`${metaChip} relative pr-1 transition hover:bg-border`}>
      <Signal aria-hidden className="size-3.5" />
      <select
        aria-label="Level"
        data-testid="contact-level"
        className="h-8 max-w-48 truncate bg-transparent pr-6 text-sm focus-visible:outline-none"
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
    </label>
  );
}

interface DetailData {
  detail: ContactDetail;
  unified: UnifiedContact | null;
  archive: ArchiveState | null;
  contact: EditableContact | null;
  schema: FormSchema | null;
}

function Detail({ detail, unified, archive, contact, schema }: DetailData) {
  const save = useContactSave(detail.id);
  const { chosen, choose } = useGroupChoice(schema);
  const [search, setSearch] = useState('');
  const otherNames = unified ? unified.names.filter((n) => n.from !== null) : [];
  const otherAddresses = unified ? unified.addresses.filter((a) => a.from !== null) : [];
  const editable = detail.canEdit && contact !== null;

  return (
    <>
      <div className="flex items-start gap-4 px-4 pb-3">
        <PhotoControl detail={detail} />
        <div className="min-w-0 flex-1">
          <h1 id="contact-title" className="text-xl font-semibold tracking-tight break-words">
            {editable ? (
              <InlineText value={detail.fullName} label="Full name" placeholder="Name" required onSave={(fullName) => void save({ fullName })} />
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
          {editable ? (
            <InlineText
              value={detail.about}
              label="About"
              placeholder="Add a line about them"
              maxLength={500}
              testId="contact-about"
              className="text-foreground/80"
              onSave={(about) => void save({ about })}
            />
          ) : (
            detail.about && (
              <p className="text-foreground/80 break-words" data-testid="contact-about">
                {detail.about}
              </p>
            )
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <LevelControl detail={detail} schema={schema} />
            <Assignee detail={detail} />
            <p className="inline-flex h-8 items-center gap-1.5 px-1 text-sm text-muted-foreground" data-testid="contact-last-contacted">
              <Clock aria-hidden className="size-3.5" />
              <span className="sr-only">Last contacted: </span>
              {lastContactedText(detail.lastContacted)}
            </p>
          </div>
        </div>
      </div>

      {detail.archived ? (
        <p role="note" className="mx-4 mb-3 rounded-xl bg-muted p-3 text-sm">
          This contact is archived. It cannot be edited until it is restored.
        </p>
      ) : (
        !detail.canEdit && (
          <p role="note" data-testid="view-only" className="mx-4 mb-3 rounded-xl bg-muted p-3 text-sm">
            View only: you can add notes, log calls and set reminders for yourself. Editors of its pools change its details.
          </p>
        )
      )}

      {editable && schema && <GroupBar schema={schema} chosen={chosen} onChoose={choose} search={search} onSearch={setSearch} />}

      <div className="border-t border-border px-4 py-3">
        {!search.trim() && <ContactChannels detail={detail} otherPhones={unified?.phones} otherEmails={unified?.emails} />}
        <ContactFields detail={detail} contact={contact} schema={schema} chosen={chosen} search={search} />
        {otherAddresses.length > 0 && (
          <ul className="mt-2" aria-label="Addresses elsewhere">
            {otherAddresses.map((a) => (
              <li key={`${a.from!.id}-${a.value}`} className="mt-1 whitespace-pre-wrap">
                {a.value}
                <FromLabel from={a.from!} />
              </li>
            ))}
          </ul>
        )}
      </div>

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
    <article className="mx-auto max-w-3xl pt-4 pb-8" aria-labelledby={data ? 'contact-title' : undefined}>
      <PageHeader back="/contacts" />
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

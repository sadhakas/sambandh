import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Camera, Smartphone, Upload, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BlankState, LoadingState } from '@/components/BlankState';
import { Input, Select, Textarea } from '@/components/ui/input';
import {
  addTags,
  draftToNewContact,
  emptyDraft,
  fieldSections,
  initialsOf,
  loadFormSchema,
  newChannel,
  type ContactDraft,
  type FormField,
  type FormSchema,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import { createContact, type FieldValue } from '@/mutations';
import { photoErrorText, saveErrorText } from '@/runtime';
import { phoneImportMode } from '@/device';
import { PageHeader, useLocalQuery, useRuntime, useScope, useSession } from '@/shell';
import { GroupBar, useGroupChoice } from './ContactFields';
import { ChannelList, FieldInput, TagInput } from './formInputs';
import { PhoneList } from './PhoneList';
import { PhotoFileError, preparePhoto } from './photoFile';

type PhotoChange = { kind: 'keep' } | { kind: 'new'; blob: Blob; url: string };

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mx-auto w-full max-w-2xl px-3 pt-3 md:px-8 md:pt-6" aria-labelledby="form-title">
      <PageHeader titleId="form-title" title={title} back="/contacts" />
      {children}
    </section>
  );
}

const quietLink =
  'inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 mouse:h-7 mouse:text-[13px]';

/** Many contacts at once (§5): a CSV file, or the phone's address book where there is one (§0.2). */
function AddMany() {
  const fromPhone = useMemo(() => {
    const mode = phoneImportMode();
    return mode === 'native' || mode === 'picker';
  }, []);
  return (
    <nav aria-label="Add many contacts" className="ml-auto flex flex-wrap items-center justify-end gap-1 text-sm text-muted-foreground">
      <Link to="/contacts/import" className={quietLink}>
        <Upload aria-hidden className="size-3.5" />
        Import a CSV
      </Link>
      {fromPhone && (
        <Link to="/contacts/from-phone" className={quietLink}>
          <Smartphone aria-hidden className="size-3.5" />
          From phone
        </Link>
      )}
    </nav>
  );
}

/** The pool a new contact goes into, as a small pill above the form. */
function PoolPill({
  pools,
  value,
  onChange,
}: {
  pools: { id: string; name: string }[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  if (pools.length < 2) return null;
  return (
    <label className="relative inline-flex h-9 min-w-0 items-center rounded-full bg-card pl-3 text-sm shadow-xs ring-1 ring-border-strong/80 transition-colors hover:bg-muted/60 mouse:h-7 mouse:text-[13px]">
      <span className="sr-only">Add to pool</span>
      <span aria-hidden className="text-muted-foreground">
        in
      </span>
      <select
        aria-label="Add to pool"
        className="h-full max-w-48 min-w-0 truncate rounded-r-full bg-transparent pr-7 pl-1.5 font-medium"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
      >
        {pools.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Message({ children }: { children: string }) {
  return (
    <div className="surface">
      <BlankState icon={UserPlus} blank={{ kind: 'empty', title: 'Contacts cannot be added here', hint: children }} />
    </div>
  );
}

/** One line of the form: what it is on the left (above, on a phone), the control on the right. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 py-2.5 md:grid-cols-[8.5rem_minmax(0,1fr)] md:gap-4">
      <span aria-hidden className="truncate text-sm font-medium md:pt-2.5 mouse:text-[13px] mouse:md:pt-2">
        {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The photo circle: a tap picks a picture (photos need a connection); the cross drops it. */
function PhotoInput({
  name,
  change,
  online,
  onChange,
}: {
  name: string;
  change: PhotoChange;
  online: boolean;
  onChange: (c: PhotoChange) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const { notices } = useRuntime();
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const blob = await preparePhoto(file);
      onChange({ kind: 'new', blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      notices.push({
        kind: 'error',
        text: e instanceof PhotoFileError ? 'That file is not a picture this device can read.' : 'The picture could not be read.',
      });
    }
  };
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label={change.kind === 'new' ? 'Change photo' : 'Add photo'}
        title={online ? undefined : 'Photos need a connection'}
        disabled={!online}
        onClick={() => fileRef.current?.click()}
        className="group relative block cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default"
      >
        {change.kind === 'new' ? (
          <img src={change.url} alt="New photo" className="size-16 rounded-full object-cover ring-1 ring-black/5 ring-inset" />
        ) : (
          <span className="flex size-16 items-center justify-center rounded-full border border-dashed border-border-strong bg-muted/60 text-xl font-semibold text-muted-foreground transition-colors group-hover:bg-muted">
            {name.trim() ? <span aria-hidden>{initialsOf(name)}</span> : <Camera aria-hidden className="size-6" />}
          </span>
        )}
        {(change.kind === 'new' || name.trim()) && (
          <span
            aria-hidden
            className="absolute -right-0.5 -bottom-0.5 inline-flex size-6 items-center justify-center rounded-full bg-card text-muted-foreground shadow-sm ring-1 ring-border transition group-hover:text-foreground group-disabled:opacity-40 motion-reduce:transition-none"
          >
            <Camera className="size-3" />
          </span>
        )}
      </button>
      {change.kind === 'new' && (
        <button
          type="button"
          aria-label="Remove photo"
          onClick={() => onChange({ kind: 'keep' })}
          className="absolute -top-1 -right-1 inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-card text-muted-foreground shadow-sm ring-1 ring-border hover:text-foreground focus-visible:outline-2"
        >
          <X aria-hidden className="size-3" />
        </button>
      )}
      <input
        ref={fileRef}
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
    </div>
  );
}

const card = 'surface px-4 md:px-6';
const groupTitle = 'pt-3 text-[13px] font-semibold text-muted-foreground';

/** The add form (§4.3): saves locally at once (§3.4); only the photo needs the network. */
function ContactForm({ schema, initial }: { schema: FormSchema; initial: ContactDraft }) {
  const { session, state } = useSession();
  const { notices } = useRuntime();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(initial);
  const [tagText, setTagText] = useState('');
  const [search, setSearch] = useState('');
  const { chosen, choose } = useGroupChoice(schema);
  const [photo, setPhoto] = useState<PhotoChange>({ kind: 'keep' });
  const [nameError, setNameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const online = state.live.network === 'online';

  useEffect(
    () => () => {
      if (photo.kind === 'new') URL.revokeObjectURL(photo.url);
    },
    [photo]
  );

  const { general, groups } = fieldSections(schema, {
    groups: chosen,
    search,
    values: draft.fields,
  });
  const set = (patch: Partial<ContactDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setField = (id: string, value: FieldValue | null) => setDraft((d) => ({ ...d, fields: { ...d.fields, [id]: value } }));

  const save = async (another: boolean) => {
    if (busy) return;
    const final = { ...draft, tags: addTags(draft.tags, tagText) };
    if (!final.fullName.trim()) {
      setNameError('Enter a name.');
      nameRef.current?.focus();
      return;
    }
    const ctx = session.mutationContext();
    if (!ctx) return;
    setBusy(true);
    try {
      const id = crypto.randomUUID();
      await createContact(ctx, draftToNewContact(schema, final, id));
      const name = final.fullName.trim();
      if (photo.kind === 'new') {
        session.setPhoto(id, photo.blob).then(
          () => notices.push({ kind: 'info', text: `Photo saved for ${name}.` }),
          (e: unknown) => notices.push({ kind: 'error', text: photoErrorText(e) })
        );
      }
      notices.push({ kind: 'info', text: `${name} added` });
      if (another) {
        setDraft({
          ...emptyDraft(final.poolId),
          levelId: final.levelId,
          phones: [newChannel()],
        });
        setTagText('');
        setPhoto({ kind: 'keep' });
        setNameError(null);
        nameRef.current?.focus();
      } else {
        navigate(`/contacts/${id}`, { replace: true });
      }
    } catch (e) {
      notices.push({ kind: 'error', text: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void save(false);
  };
  const rows = (fields: FormField[]) =>
    fields.map((f) => (
      <Row key={f.id} label={f.name}>
        <FieldInput bare field={f} value={draft.fields[f.id]} onChange={(v) => setField(f.id, v)} />
      </Row>
    ));

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 md:gap-4" aria-labelledby="form-title">
      <div className="flex min-h-9 flex-wrap items-center gap-2 px-1 mouse:min-h-7">
        <PoolPill pools={schema.pools} value={draft.poolId} onChange={(poolId) => set({ poolId })} />
        <AddMany />
      </div>

      <div className={`${card} flex items-start gap-4 py-5`}>
        <PhotoInput name={draft.fullName} change={photo} online={online} onChange={setPhoto} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Input
            ref={nameRef}
            autoFocus
            aria-label="Full name"
            placeholder="Full name"
            autoComplete="off"
            required
            className="h-12 text-lg font-semibold mouse:h-10 mouse:text-base"
            aria-invalid={nameError !== null}
            aria-describedby={nameError ? 'contact-name-error' : undefined}
            value={draft.fullName}
            onChange={(e) => {
              set({ fullName: e.target.value });
              if (nameError) setNameError(null);
            }}
          />
          {nameError && (
            <p id="contact-name-error" role="alert" className="text-sm text-danger-foreground">
              {nameError}
            </p>
          )}
          <Input
            aria-label="About"
            autoComplete="off"
            maxLength={500}
            placeholder="About: who they are, in a line"
            value={draft.about}
            onChange={(e) => set({ about: e.target.value })}
          />
        </div>
      </div>

      <div className={`${card} py-2.5`}>
        {schema.fields.length > 0 && (
          <div className="border-b border-border py-2.5">
            <GroupBar schema={schema} chosen={chosen} onChoose={choose} search={search} onSearch={setSearch} flush />
          </div>
        )}

        {!search.trim() && (
          <>
            <Row label="Phone">
              <PhoneList
                items={draft.phones}
                country={schema.country}
                orgId={schema.orgId}
                contactId={null}
                onChange={(phones) => set({ phones })}
              />
            </Row>
            <Row label="Email">
              <ChannelList kind="email" items={draft.emails} onChange={(emails) => set({ emails })} />
            </Row>
            <Row label="Address">
              <Textarea
                aria-label="Address"
                placeholder="Address"
                rows={2}
                className="min-h-[4.5rem] resize-none [field-sizing:content] mouse:min-h-16"
                value={draft.address}
                onChange={(e) => set({ address: e.target.value })}
              />
            </Row>
            {schema.levels.length > 0 && (
              <Row label="Level">
                <Select aria-label="Level" value={draft.levelId ?? ''} onChange={(e) => set({ levelId: e.target.value || null })}>
                  <option value="">No level</option>
                  {schema.levels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </Row>
            )}
            <Row label="Tags">
              <TagInput tags={draft.tags} text={tagText} onTags={(tags) => set({ tags })} onText={setTagText} />
            </Row>
          </>
        )}

        {general.length > 0 && (
          <div className="border-t border-border first:border-t-0" data-testid="custom-fields">
            {rows(general)}
          </div>
        )}
        {groups.map((s) => (
          <section key={s.group.id} aria-label={s.group.name} className="fade-in border-t border-border first:border-t-0">
            <h2 className={groupTitle}>{s.group.name}</h2>
            {rows(s.fields)}
          </section>
        ))}
        {search.trim() && general.length + groups.length === 0 && <p className="py-4 text-sm text-muted-foreground">No field matches.</p>}
      </div>

      <div className="sticky bottom-0 z-30 -mx-3 flex flex-wrap gap-2 border-t border-border bg-background/85 px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md md:-mx-8 md:px-8 md:pb-4">
        <Button type="submit" loading={busy} className="max-md:flex-1">
          Save
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void save(true)}>
          Save and add another
        </Button>
      </div>
    </form>
  );
}

/** `/contacts/new`: a contact in one of the current org's pools this account edits. */
export function ContactNewScreen() {
  const { org, pool, loaded } = useScope();
  const orgId = org?.id ?? null;
  const query = useCallback((db: LocalDb) => (orgId ? loadFormSchema(db, orgId) : Promise.resolve(null)), [orgId]);
  const { data: schema } = useLocalQuery(query);
  const poolId = schema?.pools.some((p) => p.id === pool?.id) ? pool!.id : schema?.pools[0]?.id ?? null;
  // A quick capture sent here by its "Review" notice fills the form once.
  const { captures } = useRuntime();
  const [capture] = useState(() => captures?.handoff ?? null);
  useEffect(() => captures?.clearHandoff(), [captures]);

  return (
    <Frame title="New contact">
      {!loaded || schema === undefined ? (
        <LoadingState>Loading…</LoadingState>
      ) : !org || !schema ? (
        <Message>Join an organisation to add contacts.</Message>
      ) : schema.pools.length === 0 ? (
        <Message>{`You cannot add contacts in ${org.name}: that needs the editor role in one of its pools.`}</Message>
      ) : (
        <ContactForm
          key={schema.orgId}
          schema={schema}
          initial={{
            ...emptyDraft(poolId),
            fullName: capture?.name ?? '',
            about: capture?.about ?? '',
            phones: [{ ...newChannel(), value: capture?.phone ?? '' }],
          }}
        />
      )}
    </Frame>
  );
}

/** `/contacts/:id/edit` from before contacts were edited in place: the contact itself. */
export function ContactEditScreen() {
  const { contactId = '' } = useParams();
  return <Navigate to={`/contacts/${contactId}`} replace />;
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Camera, Smartphone, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LoadingState } from '@/components/BlankState';
import { Input } from '@/components/ui/input';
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
import { FieldRow } from './inline';
import { PhoneList } from './PhoneList';
import { PhotoFileError, preparePhoto } from './photoFile';

type PhotoChange = { kind: 'keep' } | { kind: 'new'; blob: Blob; url: string };

const select = 'h-10 w-full rounded-xl border border-border bg-card shadow-xs px-3 text-base sm:text-sm focus-visible:outline-2';

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mx-auto max-w-3xl pt-3 pb-8" aria-labelledby="form-title">
      <PageHeader titleId="form-title" title={title} back="/contacts" />
      {children}
    </section>
  );
}

const quietLink =
  'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2';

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
    <label className="relative inline-flex h-8 min-w-0 items-center rounded-full bg-muted pl-3 text-sm transition-colors hover:bg-border">
      <span className="sr-only">Add to pool</span>
      <span aria-hidden className="text-muted-foreground">
        in
      </span>
      <select
        aria-label="Add to pool"
        className="h-8 max-w-48 min-w-0 truncate bg-transparent pr-7 pl-1 font-medium focus-visible:outline-none"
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

function Message({ children }: { children: ReactNode }) {
  return <div className="p-4 text-sm text-muted-foreground">{children}</div>;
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
        className="group relative rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {change.kind === 'new' ? (
          <img src={change.url} alt="New photo" className="size-16 rounded-full object-cover" />
        ) : (
          <span className="flex size-16 items-center justify-center rounded-full border-2 border-dashed border-border bg-muted text-xl font-semibold text-foreground/70">
            {name.trim() ? <span aria-hidden>{initialsOf(name)}</span> : <Camera aria-hidden className="size-6 text-muted-foreground" />}
          </span>
        )}
        {(change.kind === 'new' || name.trim()) && (
          <span
            aria-hidden
            className="absolute -right-0.5 -bottom-0.5 inline-flex size-6 items-center justify-center rounded-full border-2 border-background bg-foreground text-background transition group-hover:scale-110 group-disabled:opacity-40 motion-reduce:transition-none"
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
          className="absolute -top-1 -right-1 inline-flex size-6 items-center justify-center rounded-full border-2 border-background bg-muted hover:bg-border focus-visible:outline-2"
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

const section = 'flex flex-col gap-2 border-t border-border pt-4';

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
  const rows = (fields: FormField[]) => (
    <div className="flex flex-col gap-2">
      {fields.map((f) =>
        f.type === 'multi_select' || f.type === 'boolean' ? (
          <FieldInput key={f.id} field={f} value={draft.fields[f.id]} onChange={(v) => setField(f.id, v)} />
        ) : (
          <FieldRow key={f.id} label={f.name}>
            <FieldInput bare field={f} value={draft.fields[f.id]} onChange={(v) => setField(f.id, v)} />
          </FieldRow>
        )
      )}
    </div>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 px-4" aria-labelledby="form-title">
      <div className="-mt-1 flex flex-wrap items-center gap-2">
        <PoolPill pools={schema.pools} value={draft.poolId} onChange={(poolId) => set({ poolId })} />
        <AddMany />
      </div>
      <div className="flex items-start gap-4">
        <PhotoInput name={draft.fullName} change={photo} online={online} onChange={setPhoto} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Input
            ref={nameRef}
            autoFocus
            aria-label="Full name"
            placeholder="Full name"
            autoComplete="off"
            required
            className="h-11 text-lg font-semibold"
            aria-invalid={nameError !== null}
            aria-describedby={nameError ? 'contact-name-error' : undefined}
            value={draft.fullName}
            onChange={(e) => {
              set({ fullName: e.target.value });
              if (nameError) setNameError(null);
            }}
          />
          {nameError && (
            <p id="contact-name-error" role="alert" className="text-sm text-red-700 dark:text-red-300">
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

      {schema.fields.length > 0 && (
        <GroupBar schema={schema} chosen={chosen} onChoose={choose} search={search} onSearch={setSearch} flush />
      )}

      {!search.trim() && (
        <div className={section}>
          <PhoneList
            items={draft.phones}
            country={schema.country}
            orgId={schema.orgId}
            contactId={null}
            onChange={(phones) => set({ phones })}
          />
          <ChannelList kind="email" items={draft.emails} onChange={(emails) => set({ emails })} />
          <textarea
            aria-label="Address"
            placeholder="Address"
            rows={2}
            className="w-full resize-none rounded-xl border border-border bg-card px-3 py-2 text-base shadow-xs placeholder:text-muted-foreground sm:text-sm focus-visible:outline-2"
            value={draft.address}
            onChange={(e) => set({ address: e.target.value })}
          />
          {schema.levels.length > 0 && (
            <select
              aria-label="Level"
              className={select}
              value={draft.levelId ?? ''}
              onChange={(e) => set({ levelId: e.target.value || null })}
            >
              <option value="">No level</option>
              {schema.levels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}
          <TagInput tags={draft.tags} text={tagText} onTags={(tags) => set({ tags })} onText={setTagText} />
        </div>
      )}

      {general.length > 0 && (
        <div className={section} data-testid="custom-fields">
          {rows(general)}
        </div>
      )}
      {groups.map((s) => (
        <section key={s.group.id} aria-label={s.group.name} className={`${section} fade-in`}>
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s.group.name}</h2>
          {rows(s.fields)}
        </section>
      ))}
      {search.trim() && general.length + groups.length === 0 && <p className="text-sm text-muted-foreground">No field matches.</p>}

      <div className="sticky bottom-16 z-30 -mx-4 flex flex-wrap gap-2 border-t border-border bg-background/85 px-4 py-3 backdrop-blur-md md:bottom-0">
        <Button type="submit" loading={busy}>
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

  return (
    <Frame title="New contact">
      {!loaded || schema === undefined ? (
        <LoadingState>Loading…</LoadingState>
      ) : !org || !schema ? (
        <Message>Join an organisation to add contacts.</Message>
      ) : schema.pools.length === 0 ? (
        <Message>You cannot add contacts in {org.name}: that needs the editor role in one of its pools.</Message>
      ) : (
        <ContactForm key={schema.orgId} schema={schema} initial={{ ...emptyDraft(poolId), phones: [newChannel()] }} />
      )}
    </Frame>
  );
}

/** `/contacts/:id/edit` from before contacts were edited in place: the contact itself. */
export function ContactEditScreen() {
  const { contactId = '' } = useParams();
  return <Navigate to={`/contacts/${contactId}`} replace />;
}

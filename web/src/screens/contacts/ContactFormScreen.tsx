import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LoadingState } from '@/components/BlankState';
import { Input } from '@/components/ui/input';
import {
  addTags,
  draftToEdit,
  draftToNewContact,
  emptyDraft,
  initialsOf,
  isEmptyEdit,
  loadContactDraft,
  loadFormSchema,
  newChannel,
  visibleFields,
  type ContactDraft,
  type FormSchema,
} from '@/contacts';
import type { LocalDb } from '@/db/local';
import { contactAccess, createContact, editContact } from '@/mutations';
import { photoErrorText, saveErrorText } from '@/runtime';
import { useLocalQuery, useRuntime, useScope, useSession } from '@/shell';
import { ContactPhoto } from './ContactPhoto';
import { ChannelList, FieldInput, GroupChips, TagInput } from './formInputs';
import { PhoneList } from './PhoneList';
import { PhotoFileError, preparePhoto } from './photoFile';

type PhotoChange = { kind: 'keep' } | { kind: 'new'; blob: Blob; url: string } | { kind: 'remove' };

const select = 'h-10 w-full rounded-xl border border-border bg-card shadow-xs px-3 text-base sm:text-sm focus-visible:outline-2';

function Frame({ title, back, children }: { title: string; back: () => void; children: ReactNode }) {
  return (
    <section className="mx-auto max-w-3xl pb-8" aria-labelledby="form-title">
      <div className="flex items-center gap-2 p-2">
        <Button variant="outline" size="sm" onClick={back}>
          <ArrowLeft aria-hidden className="mr-1 size-4" />
          Back
        </Button>
        <h1 id="form-title" className="min-w-0 truncate text-lg font-semibold">
          {title}
        </h1>
      </div>
      {children}
    </section>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <div className="p-4 text-sm text-muted-foreground">{children}</div>;
}

function useBack(fallback: string) {
  const navigate = useNavigate();
  const location = useLocation();
  return () => (location.key !== 'default' ? navigate(-1) : navigate(fallback));
}

function PhotoInput({
  name,
  path,
  change,
  online,
  onChange,
}: {
  name: string;
  path: string | null;
  change: PhotoChange;
  online: boolean;
  onChange: (c: PhotoChange) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = change.kind === 'new' || (change.kind === 'keep' && path !== null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const blob = await preparePhoto(file);
      onChange({ kind: 'new', blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      setError(e instanceof PhotoFileError ? 'That file is not a picture this device can read.' : 'The picture could not be read.');
    }
  };
  return (
    <div className="flex items-center gap-4">
      {change.kind === 'new' ? (
        <img src={change.url} alt="New photo" className="size-16 shrink-0 rounded-full object-cover" />
      ) : change.kind === 'keep' ? (
        <ContactPhoto name={name} path={path} />
      ) : (
        <div className="flex size-16 shrink-0 items-center justify-center rounded-full bg-muted text-xl font-semibold text-foreground/80">
          <span aria-hidden>{initialsOf(name)}</span>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap gap-2">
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
          <Button type="button" variant="outline" size="sm" disabled={!online} onClick={() => fileRef.current?.click()}>
            {shown ? 'Change photo' : 'Add photo'}
          </Button>
          {shown && (
            <Button type="button" variant="outline" size="sm" disabled={!online} onClick={() => onChange(path ? { kind: 'remove' } : { kind: 'keep' })}>
              Remove photo
            </Button>
          )}
        </div>
        {!online && <p className="text-xs text-muted-foreground">Photos need a connection.</p>}
        {error && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

interface FormProps {
  schema: FormSchema;
  initial: ContactDraft;
  /** Set when editing a stored contact. */
  contactId: string | null;
  photoPath: string | null;
}

/** The add and edit form (§4.3): saves locally at once (§3.4); only the photo needs the network. */
function ContactForm({ schema, initial, contactId, photoPath }: FormProps) {
  const { session, state } = useSession();
  const { notices } = useRuntime();
  const navigate = useNavigate();
  // The form starts from the first read; later re-reads (sync) must not reset what is being typed.
  const [base] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [tagText, setTagText] = useState('');
  const [search, setSearch] = useState('');
  const [groups, setGroups] = useState(() => session.formGroups(schema.orgId));
  const [photo, setPhoto] = useState<PhotoChange>({ kind: 'keep' });
  const [nameError, setNameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const online = state.live.network === 'online';

  useEffect(
    () => () => {
      if (photo.kind === 'new') URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  const chosen = groups.filter((id) => schema.groups.some((g) => g.id === id));
  const shown = visibleFields(schema, { groups: chosen, search, values: draft.fields });
  const chooseGroups = (ids: string[]) => {
    setGroups(ids);
    session.setFormGroups(schema.orgId, ids);
  };
  const set = (patch: Partial<ContactDraft>) => setDraft((d) => ({ ...d, ...patch }));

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
      let id = contactId;
      if (id === null) {
        id = crypto.randomUUID();
        await createContact(ctx, draftToNewContact(schema, final, id));
      } else {
        const edit = draftToEdit(schema, base, final);
        if (!isEmptyEdit(edit)) await editContact(ctx, id, edit);
      }
      if (photo.kind !== 'keep') {
        const name = final.fullName.trim();
        session.setPhoto(id, photo.kind === 'new' ? photo.blob : null).then(
          () => notices.push({ kind: 'info', text: photo.kind === 'new' ? `Photo saved for ${name}.` : `Photo removed for ${name}.` }),
          (e: unknown) => notices.push({ kind: 'error', text: photoErrorText(e) }),
        );
      }
      if (another) {
        notices.push({ kind: 'info', text: `${final.fullName.trim()} added` });
        setDraft({ ...emptyDraft(final.poolId), levelId: final.levelId, phones: [newChannel()] });
        setTagText('');
        setPhoto({ kind: 'keep' });
        setNameError(null);
        nameRef.current?.focus();
      } else {
        notices.push({ kind: 'info', text: contactId === null ? `${final.fullName.trim()} added` : 'Changes saved' });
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

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5 px-4" aria-labelledby="form-title">
      <PhotoInput name={draft.fullName} path={photoPath} change={photo} online={online} onChange={setPhoto} />

      <div>
        <label htmlFor="contact-name" className="mb-1 block text-sm font-medium">
          Full name
        </label>
        <Input
          ref={nameRef}
          id="contact-name"
          autoComplete="off"
          required
          aria-invalid={nameError !== null}
          aria-describedby={nameError ? 'contact-name-error' : undefined}
          value={draft.fullName}
          onChange={(e) => {
            set({ fullName: e.target.value });
            if (nameError) setNameError(null);
          }}
        />
        {nameError && (
          <p id="contact-name-error" role="alert" className="mt-1 text-sm text-red-700 dark:text-red-300">
            {nameError}
          </p>
        )}
      </div>

      <div>
        <label htmlFor="contact-about" className="mb-1 block text-sm font-medium">
          About <span className="font-normal text-muted-foreground">(shown under the name)</span>
        </label>
        <Input
          id="contact-about"
          autoComplete="off"
          maxLength={500}
          placeholder="Who they are, in a line"
          value={draft.about}
          onChange={(e) => set({ about: e.target.value })}
        />
      </div>

      {contactId === null && schema.pools.length > 1 && (
        <div>
          <label htmlFor="contact-pool" className="mb-1 block text-sm font-medium">
            Add to pool
          </label>
          <select id="contact-pool" className={select} value={draft.poolId ?? ''} onChange={(e) => set({ poolId: e.target.value })}>
            {schema.pools.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <PhoneList
        items={draft.phones}
        country={schema.country}
        orgId={schema.orgId}
        contactId={contactId}
        onChange={(phones) => set({ phones })}
      />
      <ChannelList kind="email" items={draft.emails} onChange={(emails) => set({ emails })} />

      <div>
        <label htmlFor="contact-address" className="mb-1 block text-sm font-medium">
          Address
        </label>
        <textarea
          id="contact-address"
          rows={2}
          className="w-full rounded-xl border border-border bg-card shadow-xs px-3 py-2 text-base sm:text-sm focus-visible:outline-2"
          value={draft.address}
          onChange={(e) => set({ address: e.target.value })}
        />
      </div>

      {schema.levels.length > 0 && (
        <div>
          <label htmlFor="contact-level" className="mb-1 block text-sm font-medium">
            Level
          </label>
          <select
            id="contact-level"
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
        </div>
      )}

      <TagInput tags={draft.tags} text={tagText} onTags={(tags) => set({ tags })} onText={setTagText} />

      {schema.fields.length > 0 && (
        <section aria-labelledby="custom-fields" className="flex flex-col gap-3 border-t border-border pt-4">
          <h2 id="custom-fields" className="text-sm font-semibold text-foreground/80">
            More details
          </h2>
          {schema.groups.length > 0 && <GroupChips groups={schema.groups} chosen={chosen} onChange={chooseGroups} />}
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search fields"
              placeholder="Search all fields"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {search.trim() ? 'No field matches.' : 'Choose a group or search to fill in more fields.'}
            </p>
          ) : (
            <div className="flex flex-col gap-3" data-testid="custom-fields">
              {shown.map((f) => (
                <FieldInput
                  key={f.id}
                  field={f}
                  value={draft.fields[f.id]}
                  onChange={(value) => setDraft((d) => ({ ...d, fields: { ...d.fields, [f.id]: value } }))}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <div className="sticky bottom-16 z-30 -mx-4 flex flex-wrap gap-2 border-t border-border bg-background/85 backdrop-blur-md px-4 py-3 md:bottom-0">
        <Button type="submit" loading={busy}>
          Save
        </Button>
        {contactId === null && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => void save(true)}>
            Save and add another
          </Button>
        )}
      </div>
    </form>
  );
}

/** `/contacts/new`: a contact in one of the current org's pools this account edits. */
export function ContactNewScreen() {
  const { org, pool, loaded } = useScope();
  const orgId = org?.id ?? null;
  const back = useBack('/contacts');
  const query = useCallback((db: LocalDb) => (orgId ? loadFormSchema(db, orgId) : Promise.resolve(null)), [orgId]);
  const { data: schema } = useLocalQuery(query);
  const poolId = schema?.pools.some((p) => p.id === pool?.id) ? pool!.id : (schema?.pools[0]?.id ?? null);

  return (
    <Frame title="New contact" back={back}>
      {!loaded || schema === undefined ? (
        <LoadingState>Loading…</LoadingState>
      ) : !org || !schema ? (
        <Message>Join an organisation to add contacts.</Message>
      ) : schema.pools.length === 0 ? (
        <Message>You cannot add contacts in {org.name}: that needs the editor role in one of its pools.</Message>
      ) : (
        <ContactForm
          key={schema.orgId}
          schema={schema}
          initial={{ ...emptyDraft(poolId), phones: [newChannel()] }}
          contactId={null}
          photoPath={null}
        />
      )}
    </Frame>
  );
}

/** `/contacts/:id/edit` for editors and admins of a pool holding an active contact (UX only, §7.1). */
export function ContactEditScreen() {
  const { contactId = '' } = useParams();
  const back = useBack(`/contacts/${contactId}`);
  const query = useCallback(
    async (db: LocalDb) => {
      const contact = await loadContactDraft(db, contactId);
      if (!contact) return null;
      const [schema, access] = await Promise.all([loadFormSchema(db, contact.orgId), contactAccess(db, contactId)]);
      return { contact, schema, canEdit: access?.canEdit ?? false };
    },
    [contactId],
  );
  const { data } = useLocalQuery(query);
  const title = data ? `Edit ${data.contact.draft.fullName}` : 'Edit contact';
  return (
    <Frame title={title} back={back}>
      {data === undefined ? (
        <LoadingState>Loading contact…</LoadingState>
      ) : data === null ? (
        <Message>This contact is not on this device. It may have been removed, or you may no longer have access to it.</Message>
      ) : data.contact.archived ? (
        <Message>This contact is archived. It cannot be edited until it is restored.</Message>
      ) : !data.canEdit ? (
        <Message>You can view this contact but not edit it: that needs the editor role in a pool that holds it.</Message>
      ) : (
        <ContactForm key={contactId} schema={data.schema} initial={data.contact.draft} contactId={contactId} photoPath={data.contact.photoPath} />
      )}
    </Frame>
  );
}

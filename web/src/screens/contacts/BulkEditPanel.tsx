import { useCallback, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { bulkCounts, cleanTags, planBulk, type BulkChange, type BulkCounts, type BulkRequest, type BulkResult } from '@/bulk';
import { loadFormSchema, type FormSchema } from '@/contacts';
import type { LocalDb } from '@/db/local';
import type { FieldValue } from '@/mutations';
import { useLocalQuery, useRuntime } from '@/shell';
import { Field, OfflineNote, selectClass } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import { FieldInput, TagInput } from './formInputs';

type Action = 'level' | 'add_tags' | 'replace_tags' | 'field';

const ACTIONS: { value: Action; label: string }[] = [
  { value: 'level', label: 'Set the level' },
  { value: 'add_tags', label: 'Add tags' },
  { value: 'replace_tags', label: 'Replace tags' },
  { value: 'field', label: 'Set a field' },
];

const NONE = '';
const contacts = (n: number) => (n === 1 ? '1 contact' : `${n} contacts`);

function changeOf(action: Action, levelId: string, tags: string[], fieldId: string, value: FieldValue | null): BulkChange | null {
  if (action === 'level') return { kind: 'level', levelId: levelId || null };
  if (action === 'field') return fieldId ? { kind: 'field', fieldId, value } : null;
  const clean = cleanTags(tags);
  if (action === 'add_tags' && clean.length === 0) return null;
  return { kind: 'tags', tags: clean, replace: action === 'replace_tags' };
}

/** What would be replaced, in words, for the confirmation (§5.4). */
function confirmLabel(change: BulkChange): string {
  if (change.kind === 'tags') return 'Remove them';
  if (change.kind === 'level' ? change.levelId === null : change.value === null) return 'Clear';
  return 'Replace';
}

function replaceQuestion(change: BulkChange, n: number): string {
  const who = n === 1 ? '1 contact already has' : `${n} contacts already have`;
  if (change.kind === 'level') return change.levelId ? `${who} another level. Replace it?` : `Clear the level of ${contacts(n)}?`;
  if (change.kind === 'field') return change.value === null ? `Clear this field on ${contacts(n)}?` : `${who} another value in this field. Replace it?`;
  return `${who} tags that are not in this list. Remove them?`;
}

function resultText(r: BulkResult): string {
  const parts = [`Changed ${contacts(r.applied)}.`];
  if (r.kept > 0) parts.push(`${contacts(r.kept)} kept their own value.`);
  const other = r.skipped - r.kept;
  if (other > 0) parts.push(`${contacts(other)} left as they were (already set, view only or archived).`);
  return parts.join(' ');
}

/**
 * §5.4: one level, tag or field change to every selected contact the account may edit, with the
 * counts first and a confirmation before any held value is replaced. Online only: the database
 * applies it in one bulk operation per part and writes one timeline entry per contact (§6.1).
 */
export function BulkEditPanel({
  orgId,
  selected,
  onClose,
}: {
  orgId: string;
  selected: ReadonlySet<string>;
  onClose: (done: boolean) => void;
}) {
  const contactIds = useMemo(() => [...selected], [selected]);
  const schemaQuery = useCallback((db: LocalDb) => loadFormSchema(db, orgId), [orgId]);
  const { data: schema } = useLocalQuery(schemaQuery);
  const [action, setAction] = useState<Action>('level');
  const [levelId, setLevelId] = useState(NONE);
  const [tags, setTags] = useState<string[]>([]);
  const [tagText, setTagText] = useState('');
  const [fieldId, setFieldId] = useState(NONE);
  const [value, setValue] = useState<FieldValue | null>(null);
  const [confirming, setConfirming] = useState(false);
  const plan = useRef<{ key: string; request: BulkRequest } | null>(null);
  const online = useOnline();
  const { busy, run } = useAdminAction();
  const { notices } = useRuntime();

  const change = useMemo(() => changeOf(action, levelId, tags, fieldId, value), [action, levelId, tags, fieldId, value]);
  const countsQuery = useCallback(
    (db: LocalDb) => (change ? bulkCounts(db, contactIds, change) : Promise.resolve(null)),
    [contactIds, change],
  );
  const { data: counts } = useLocalQuery(countsQuery);

  const reset = (next: () => void) => {
    setConfirming(false);
    next();
  };

  const apply = async (overwrite: boolean) => {
    if (!change) return;
    // The same change keeps its operation ids, so a retry after a lost answer applies nothing twice.
    const key = JSON.stringify([change, overwrite, contactIds]);
    if (plan.current?.key !== key) plan.current = { key, request: planBulk(contactIds, overwrite) };
    const request = plan.current.request;
    const result = await run('The bulk change', (api) => api.bulkChange(change, request));
    if (!result) return;
    notices.push({ kind: 'info', text: resultText(result.value) });
    onClose(true);
  };

  const onApply = () => {
    if (counts && counts.replace > 0 && !(change?.kind === 'tags' && !change.replace)) setConfirming(true);
    else void apply(false);
  };

  return (
    <section aria-labelledby="bulk-title" className="surface mx-3 mt-3 flex w-auto max-w-xl flex-col gap-4 px-4 py-4 md:mx-0 md:mt-0 md:w-full md:px-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="bulk-title" className="text-[15px] font-semibold">
          Change {contacts(contactIds.length)}
        </h2>
        <Button variant="outline" size="sm" onClick={() => onClose(false)} disabled={busy}>
          Back to the list
        </Button>
      </div>
      {!schema ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <Field label="What to change">
            {(id) => (
              <select id={id} className={selectClass} value={action} onChange={(e) => reset(() => setAction(e.target.value as Action))}>
                {ACTIONS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <ChangeInputs
            action={action}
            schema={schema}
            levelId={levelId}
            onLevel={(v) => reset(() => setLevelId(v))}
            tags={tags}
            tagText={tagText}
            onTags={(t) => reset(() => setTags(t))}
            onTagText={setTagText}
            fieldId={fieldId}
            onField={(v) =>
              reset(() => {
                setFieldId(v);
                setValue(null);
              })
            }
            value={value}
            onValue={(v) => reset(() => setValue(v))}
          />
          {counts && <CountsText counts={counts} />}
          {!online && <OfflineNote>You are offline. Bulk changes need a connection.</OfflineNote>}
          {confirming && change && counts ? (
            <ReplaceConfirm
              question={replaceQuestion(change, counts.replace)}
              confirm={confirmLabel(change)}
              fillOnly={counts.fill > 0 && change.kind !== 'tags' ? counts.fill : 0}
              busy={busy || !online}
              onReplace={() => void apply(true)}
              onFillOnly={() => void apply(false)}
              onCancel={() => setConfirming(false)}
            />
          ) : (
            <div>
              <Button disabled={!online || busy || !change || !counts || counts.fill + counts.replace === 0} onClick={onApply}>
                {busy ? 'Applying…' : 'Apply'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ChangeInputs(p: {
  action: Action;
  schema: FormSchema;
  levelId: string;
  onLevel: (id: string) => void;
  tags: string[];
  tagText: string;
  onTags: (t: string[]) => void;
  onTagText: (t: string) => void;
  fieldId: string;
  onField: (id: string) => void;
  value: FieldValue | null;
  onValue: (v: FieldValue | null) => void;
}) {
  if (p.action === 'level')
    return (
      <Field label="Level">
        {(id) => (
          <select id={id} className={selectClass} value={p.levelId} onChange={(e) => p.onLevel(e.target.value)}>
            <option value={NONE}>No level</option>
            {p.schema.levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
      </Field>
    );
  if (p.action === 'add_tags' || p.action === 'replace_tags')
    return (
      <div className="flex flex-col gap-1.5">
        <TagInput tags={p.tags} text={p.tagText} onTags={p.onTags} onText={p.onTagText} />
        {p.action === 'replace_tags' && (
          <p className="text-[13px] leading-snug text-muted-foreground">Each contact ends up with exactly these tags; an empty list removes all tags.</p>
        )}
      </div>
    );
  const field = p.schema.fields.find((f) => f.id === p.fieldId);
  return (
    <>
      <Field label="Field">
        {(id) => (
          <select id={id} className={selectClass} value={p.fieldId} onChange={(e) => p.onField(e.target.value)}>
            <option value={NONE}>Choose a field</option>
            {p.schema.fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      {field && (
        <div>
          <FieldInput key={field.id} field={field} value={p.value} onChange={p.onValue} />
          <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">Leave it empty to clear the field.</p>
        </div>
      )}
    </>
  );
}

function CountsText({ counts }: { counts: BulkCounts }) {
  const lines = [`${contacts(counts.fill + counts.replace)} will change.`];
  if (counts.replace > 0) lines.push(counts.replace === 1 ? '1 of them holds a different value now.' : `${counts.replace} of them hold a different value now.`);
  if (counts.unchanged > 0) lines.push(counts.unchanged === 1 ? '1 contact already has it.' : `${counts.unchanged} contacts already have it.`);
  if (counts.notEditable > 0) lines.push(`${contacts(counts.notEditable)} skipped: view only or archived.`);
  return (
    <p role="status" data-testid="bulk-counts" className="rounded-xl bg-muted/70 px-3.5 py-3 text-sm leading-relaxed">
      {lines.join(' ')}
    </p>
  );
}

function ReplaceConfirm({
  question,
  confirm,
  fillOnly,
  busy,
  onReplace,
  onFillOnly,
  onCancel,
}: {
  question: string;
  confirm: string;
  /** Contacts without a value, changed even when nothing is replaced; 0 hides that choice. */
  fillOnly: number;
  busy: boolean;
  onReplace: () => void;
  onFillOnly: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="group" aria-label={question} className="flex flex-col gap-2.5 rounded-xl bg-warning-soft p-3.5 text-sm text-warning-foreground">
      <p className="font-medium">{question}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={onReplace} autoFocus>
          {confirm}
        </Button>
        {fillOnly > 0 && (
          <Button size="sm" variant="outline" disabled={busy} onClick={onFillOnly}>
            Only the {contacts(fillOnly)} without one
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

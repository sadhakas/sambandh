import { useCallback, useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import {
  guessMapping,
  loadImportSetup,
  mappingProblem,
  MAX_IMPORT_ROWS,
  parseCsv,
  planImport,
  prepareImport,
  setTarget,
  STANDARD_TARGETS,
  fieldTarget,
  type CsvTable,
  type ImportPreview,
  type ImportReport,
  type ImportRequest,
  type ImportSetup,
  type ImportTarget,
  type PreparedRow,
} from '@/bulk';
import type { LocalDb } from '@/db/local';
import { importReasonText } from '@/runtime';
import { NoOrgState, useLocalQuery, useScope } from '@/shell';
import { Field, OfflineNote, selectClass } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';

/** Rows listed per section of the preview and the summary; the counts cover them all. */
const SHOWN = 100;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface LoadedFile {
  name: string;
  table: CsvTable;
}

/** §5.3, §5.5: contacts from a CSV file into a chosen pool, previewed and checked row by row first. */
export function ImportScreen() {
  const { org, pool } = useScope();
  const orgId = org?.id ?? null;
  const query = useCallback((db: LocalDb) => (orgId ? loadImportSetup(db, orgId) : Promise.resolve(null)), [orgId]);
  const { data: setup } = useLocalQuery(query);

  if (!org)
    return (
      <Frame>
        <NoOrgState />
      </Frame>
    );
  if (!setup) return <LoadingState>Loading…</LoadingState>;
  if (setup.pools.length === 0)
    return (
      <Frame>
        <p className="text-sm text-neutral-600">
          Importing needs the editor or admin role in a pool of {org.name}. Ask a pool admin if you need it.
        </p>
      </Frame>
    );
  const startPool = pool && setup.pools.some((p) => p.id === pool.id) ? pool.id : setup.pools[0]!.id;
  return (
    <Frame>
      <ImportFlow key={org.id} setup={setup} startPool={startPool} />
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 p-4" aria-labelledby="import-title">
      <Link to="/contacts" className="inline-flex items-center gap-1 self-start text-sm text-neutral-600 hover:underline">
        <ArrowLeft aria-hidden className="size-4" />
        Contacts
      </Link>
      <h1 id="import-title" className="text-lg font-semibold">
        Import contacts from CSV
      </h1>
      {children}
    </section>
  );
}

function ImportFlow({ setup, startPool }: { setup: ImportSetup; startPool: string }) {
  const [poolId, setPoolId] = useState(startPool);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ImportTarget[]>([]);
  const [addExisting, setAddExisting] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const plan = useRef<{ key: unknown[]; request: ImportRequest } | null>(null);
  const { busy, run } = useAdminAction();
  const online = useOnline();
  const inputRef = useRef<HTMLInputElement>(null);

  const preview = useMemo(
    () => (file && !mappingProblem(mapping) ? prepareImport(file.table, mapping, setup.schema, setup.index) : null),
    [file, mapping, setup],
  );
  const poolName = setup.pools.find((p) => p.id === poolId)?.name ?? '';

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setReport(null);
    setFile(null);
    setFileError(null);
    if (!f) return;
    const table = parseCsv(await f.text());
    if (table.headers.length === 0) setFileError('This file is empty.');
    else if (table.rows.length === 0) setFileError('This file has a header row but no contacts.');
    else if (table.rows.length > MAX_IMPORT_ROWS)
      setFileError(`This file has ${table.rows.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time; split the file.`);
    else {
      setFile({ name: f.name, table });
      setMapping(guessMapping(table.headers, setup.schema.fields));
    }
  };

  const startImport = async () => {
    if (!preview) return;
    // The same file, mapping, pool and choice keep their ids, so pressing Import again after a
    // lost answer imports nothing twice (§5.5), even if a sync changed the preview meanwhile.
    const key = [file, mapping, poolId, addExisting];
    if (!plan.current || plan.current.key.some((k, i) => k !== key[i])) {
      plan.current = { key, request: planImport(preview.rows, poolId, addExisting) };
    }
    const request = plan.current.request;
    const result = await run('Importing', (api) => api.importContacts(request));
    if (result) setReport(result.value);
  };

  const again = () => {
    setReport(null);
    setFile(null);
    setMapping([]);
    plan.current = null;
    if (inputRef.current) inputRef.current.value = '';
  };

  if (report && preview) return <ImportSummary report={report} preview={preview} poolName={poolName} onAgain={again} />;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-neutral-600">
        Importing uploads these people&apos;s details to the organisation. A row with the phone or email of a contact already in the
        organisation is skipped; existing contacts are never changed.
      </p>
      <Field label="Import into pool">
        {(id) => (
          <select id={id} className={selectClass} value={poolId} onChange={(e) => setPoolId(e.target.value)}>
            {setup.pools.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="CSV file" hint="The first row names the columns. Comma, semicolon and tab separated files work.">
        {(id, hintId) => (
          <input
            ref={inputRef}
            id={id}
            type="file"
            accept=".csv,text/csv,text/plain"
            aria-describedby={hintId}
            className="text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5"
            onChange={(e) => void onFile(e)}
          />
        )}
      </Field>
      {fileError && (
        <p role="alert" className="text-sm text-red-700">
          {fileError}
        </p>
      )}
      {file && (
        <>
          <MappingTable table={file.table} mapping={mapping} setup={setup} onChange={setMapping} />
          {mappingProblem(mapping) && (
            <p role="alert" className="text-sm text-red-700">
              {mappingProblem(mapping)}
            </p>
          )}
        </>
      )}
      {preview && (
        <>
          <PreviewPanel preview={preview} />
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4" checked={addExisting} onChange={(e) => setAddExisting(e.target.checked)} />
            <span>Add contacts that already exist to {poolName} (their details stay as they are)</span>
          </label>
          {!online && <OfflineNote>You are offline. Importing needs a connection.</OfflineNote>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!online || busy || preview.ready === 0} onClick={() => void startImport()}>
              {busy ? 'Importing…' : `Import ${plural(preview.ready, 'contact')}`}
            </Button>
            <Button variant="outline" disabled={busy} onClick={again}>
              Choose another file
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function MappingTable({
  table,
  mapping,
  setup,
  onChange,
}: {
  table: CsvTable;
  mapping: ImportTarget[];
  setup: ImportSetup;
  onChange: (m: ImportTarget[]) => void;
}) {
  const sample = (i: number) => table.rows.find((r) => r[i])?.[i] ?? '';
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">Columns</legend>
      <ul className="divide-y divide-border rounded-md border border-border">
        {table.headers.map((h, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span className="min-w-0 flex-1 basis-40">
              <span className="block truncate text-sm font-medium">{h || `Column ${i + 1}`}</span>
              <span className="block truncate text-xs text-neutral-600">{sample(i) || 'empty'}</span>
            </span>
            <select
              aria-label={`Column ${h || i + 1} goes to`}
              className={selectClass}
              value={mapping[i] ?? 'skip'}
              onChange={(e) => onChange(setTarget(mapping, i, e.target.value as ImportTarget))}
            >
              <option value="skip">Do not import</option>
              {STANDARD_TARGETS.map((t) => (
                <option key={t.target} value={t.target}>
                  {t.label}
                </option>
              ))}
              {setup.schema.fields.length > 0 && (
                <optgroup label="Custom fields">
                  {setup.schema.fields.map((f) => (
                    <option key={f.id} value={fieldTarget(f.id)}>
                      {f.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

function matchText(row: PreparedRow): string {
  if (row.match?.kind === 'existing') return `Same phone or email as ${row.match.name}`;
  if (row.match?.kind === 'file') return `Same phone or email as row ${row.match.row}`;
  return '';
}

function PreviewPanel({ preview }: { preview: ImportPreview }) {
  const problems = preview.rows.filter((r) => r.problems.length > 0);
  const matches = preview.rows.filter((r) => r.problems.length === 0 && r.match);
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <h2 id={titleId} className="text-base font-semibold">
        Preview
      </h2>
      <p role="status" data-testid="import-counts" className="text-sm">
        {plural(preview.rows.length, 'row')}: {preview.ready} ready, {plural(preview.withProblems, 'row')} with problems
        {preview.withProblems > 0 ? ' (left out)' : ''}, {preview.matches} likely already in the organisation.
      </p>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">First rows as they will be imported</caption>
          <thead className="bg-muted/50 text-xs">
            <tr>
              <th className="px-2 py-1">Row</th>
              <th className="px-2 py-1">Name</th>
              <th className="px-2 py-1">Phones</th>
              <th className="px-2 py-1">Emails</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.slice(0, 5).map((r) => (
              <tr key={r.row} className="border-t border-border">
                <td className="px-2 py-1">{r.row}</td>
                <td className="px-2 py-1">{r.values.fullName}</td>
                <td className="px-2 py-1">{r.values.phones.join(', ')}</td>
                <td className="px-2 py-1">{r.values.emails.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {problems.length > 0 && (
        <RowList title="Rows with problems" total={problems.length}>
          {problems.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">Row {r.row}</span>
              {r.values.fullName ? ` (${r.values.fullName})` : ''}: {r.problems.join('; ')}.
            </li>
          ))}
        </RowList>
      )}
      {matches.length > 0 && (
        <RowList title="Likely already in the organisation" total={matches.length}>
          {matches.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">Row {r.row}</span> ({r.values.fullName}): {matchText(r)}.
            </li>
          ))}
        </RowList>
      )}
    </section>
  );
}

function RowList({ title, total, children }: { title: string; total: number; children: ReactNode }) {
  const id = useId();
  return (
    <div>
      <h3 id={id} className="text-sm font-medium">
        {title} ({total})
      </h3>
      <ul aria-labelledby={id} className="mt-1 flex flex-col gap-1 text-sm text-neutral-700">
        {children}
      </ul>
      {total > SHOWN && <p className="mt-1 text-xs text-neutral-600">and {total - SHOWN} more</p>}
    </div>
  );
}

function ImportSummary({
  report,
  preview,
  poolName,
  onAgain,
}: {
  report: ImportReport;
  preview: ImportPreview;
  poolName: string;
  onAgain: () => void;
}) {
  const skipped = report.rows.filter((r) => r.status === 'skipped');
  const refused = report.rows.filter((r) => r.status === 'invalid');
  return (
    <section aria-label="Import summary" className="flex flex-col gap-3">
      <ul role="status" data-testid="import-summary" className="flex flex-col gap-1 text-sm">
        <li>Imported into {poolName}: {plural(report.created, 'contact')}.</li>
        <li>
          Skipped as already in the organisation: {report.skipped}
          {report.addedToPool > 0 ? ` (${report.addedToPool} of them added to ${poolName})` : ''}.
        </li>
        {report.invalid > 0 && <li>Refused by the server: {plural(report.invalid, 'row')}.</li>}
        {preview.withProblems > 0 && <li>Left out with problems: {plural(preview.withProblems, 'row')}.</li>}
      </ul>
      {skipped.length > 0 && (
        <RowList title="Skipped rows" total={skipped.length}>
          {skipped.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">Row {r.row}</span> ({r.name}): {importReasonText(r.reason)}
              {r.addedToPool ? `, added to ${poolName}` : ''}.{' '}
              {r.matchedContactId && (
                <Link className="underline" to={`/contacts/${r.matchedContactId}`}>
                  Open the existing contact
                </Link>
              )}
            </li>
          ))}
        </RowList>
      )}
      {refused.length > 0 && (
        <RowList title="Refused rows" total={refused.length}>
          {refused.slice(0, SHOWN).map((r) => (
            <li key={r.row}>
              <span className="font-medium">Row {r.row}</span> ({r.name}): {importReasonText(r.reason)}.
            </li>
          ))}
        </RowList>
      )}
      <div className="flex flex-wrap gap-2">
        <Link
          to="/contacts"
          className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Done
        </Link>
        <Button variant="outline" onClick={onAgain}>
          Import another file
        </Button>
      </div>
    </section>
  );
}

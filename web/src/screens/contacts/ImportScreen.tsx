import { useCallback, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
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
  type ImportReport,
  type ImportRequest,
  type ImportSetup,
  type ImportTarget,
} from '@/bulk';
import type { LocalDb } from '@/db/local';
import { NoOrgState, useLocalQuery, useScope } from '@/shell';
import { Field, OfflineNote, selectClass } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import { AddExistingChoice, fileRows, ImportSummary, plural, PoolPicker, PreviewPanel, UploadNotice } from './ImportParts';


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
        <p className="text-sm text-muted-foreground">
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
      <Link to="/contacts" className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:underline">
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

  if (report && preview)
    return (
      <ImportSummary report={report} preview={preview} poolName={poolName} wording={fileRows} againLabel="Import another file" onAgain={again} />
    );

  return (
    <div className="flex flex-col gap-4">
      <UploadNotice />
      <PoolPicker pools={setup.pools} value={poolId} onChange={setPoolId} />
      <Field label="CSV file" hint="The first row names the columns. Comma, semicolon and tab separated files work.">
        {(id, hintId) => (
          <input
            ref={inputRef}
            id={id}
            type="file"
            accept=".csv,text/csv,text/plain"
            aria-describedby={hintId}
            className="text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-card file:px-3 file:py-1.5"
            onChange={(e) => void onFile(e)}
          />
        )}
      </Field>
      {fileError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {fileError}
        </p>
      )}
      {file && (
        <>
          <MappingTable table={file.table} mapping={mapping} setup={setup} onChange={setMapping} />
          {mappingProblem(mapping) && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {mappingProblem(mapping)}
            </p>
          )}
        </>
      )}
      {preview && (
        <>
          <PreviewPanel preview={preview} wording={fileRows} />
          <AddExistingChoice poolName={poolName} checked={addExisting} onChange={setAddExisting} />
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
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {table.headers.map((h, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <span className="min-w-0 flex-1 basis-40">
              <span className="block truncate text-sm font-medium">{h || `Column ${i + 1}`}</span>
              <span className="block truncate text-xs text-muted-foreground">{sample(i) || 'empty'}</span>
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

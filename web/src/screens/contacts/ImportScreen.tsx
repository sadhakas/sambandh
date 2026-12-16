import { useCallback, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { CircleAlert, FileSpreadsheet } from 'lucide-react';
import { LoadingState } from '@/components/BlankState';
import { Page } from '@/components/Page';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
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
import { cn } from '@/lib/utils';
import { NoOrgState, useLocalQuery, useScope, PageHeader } from '@/shell';
import { Field, OfflineNote, selectClass } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import {
  AddExistingChoice,
  fileRows,
  footerClass,
  ImportSteps,
  ImportSummary,
  padClass,
  plural,
  PoolPicker,
  PreviewPanel,
  problemClass,
  UploadNotice,
} from './ImportParts';

const STEPS = ['Choose a file', 'Match columns', 'Review', 'Done'] as const;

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
        <Card className="px-4 py-8 text-center md:px-5">
          <p className="mx-auto max-w-md text-sm leading-relaxed text-balance text-muted-foreground">
            Importing needs the editor or admin role in a pool of {org.name}. Ask a pool admin if you need it.
          </p>
        </Card>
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
    <Page role="region" aria-labelledby="import-title">
      <PageHeader titleId="import-title" title="Import contacts from CSV" back="/contacts/new" />
      {children}
    </Page>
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
      <>
        <ImportSteps steps={STEPS} current={3} />
        <ImportSummary report={report} preview={preview} poolName={poolName} wording={fileRows} againLabel="Import another file" onAgain={again} />
      </>
    );

  const problem = file ? mappingProblem(mapping) : null;
  return (
    <>
      <ImportSteps steps={STEPS} current={preview ? 2 : file ? 1 : 0} />
      <UploadNotice />
      <Card>
        <CardHeader title="Choose a file" description="Pick the pool the contacts go into, then the file that holds them." />
        <div className={cn(padClass, 'flex flex-col gap-5 pb-5')}>
          <PoolPicker pools={setup.pools} value={poolId} onChange={setPoolId} />
          <Field label="CSV file" hint="The first row names the columns. Comma, semicolon and tab separated files work.">
            {(id, hintId) => (
              <div
                className={cn(
                  'flex items-center gap-3 rounded-xl border border-dashed px-3.5 py-3 transition-colors has-focus-visible:border-ring',
                  file ? 'border-primary/40 bg-accent/40' : 'border-border-strong bg-muted/40 hover:bg-muted/70',
                )}
              >
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-xs ring-1 ring-border">
                  <FileSpreadsheet className="size-[18px]" />
                </span>
                <input
                  ref={inputRef}
                  id={id}
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  aria-describedby={hintId}
                  className="min-w-0 flex-1 cursor-pointer text-sm text-muted-foreground outline-none file:mr-3 file:h-9 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-border-strong/80 file:bg-card file:px-3 file:text-sm file:font-medium file:text-foreground file:shadow-xs hover:file:bg-muted mouse:file:h-8 mouse:file:text-[13px]"
                  onChange={(e) => void onFile(e)}
                />
              </div>
            )}
          </Field>
          {fileError && (
            <p role="alert" className={problemClass}>
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {fileError}
            </p>
          )}
        </div>
      </Card>
      {file && (
        <Card className="overflow-clip">
          <CardHeader title="Match columns" description={`${file.name} · ${plural(file.table.headers.length, 'column')}, ${plural(file.table.rows.length, 'row')}`} />
          <MappingTable table={file.table} mapping={mapping} setup={setup} onChange={setMapping} />
          {problem && (
            <p role="alert" className={cn(problemClass, padClass, 'border-t border-border bg-danger-soft/50 py-3')}>
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {problem}
            </p>
          )}
        </Card>
      )}
      {preview && (
        <PreviewPanel preview={preview} wording={fileRows}>
          <div className={cn(padClass, 'flex flex-col gap-3 pb-4')}>
            <AddExistingChoice poolName={poolName} checked={addExisting} onChange={setAddExisting} />
            {!online && <OfflineNote>You are offline. Importing needs a connection.</OfflineNote>}
          </div>
          <div className={footerClass}>
            <Button variant="outline" disabled={busy} onClick={again}>
              Choose another file
            </Button>
            <Button disabled={!online || busy || preview.ready === 0} onClick={() => void startImport()}>
              {busy ? 'Importing…' : `Import ${plural(preview.ready, 'contact')}`}
            </Button>
          </div>
        </PreviewPanel>
      )}
    </>
  );
}

const GRID = 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_17rem] lg:items-center lg:gap-x-4';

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
    <fieldset className="min-w-0 border-t border-border">
      <legend className="sr-only">Columns</legend>
      <div aria-hidden className={cn(padClass, GRID, 'hidden bg-muted/50 py-2 text-xs font-medium text-muted-foreground')}>
        <span>Column in the file</span>
        <span>First value</span>
        <span>Goes to</span>
      </div>
      <ul className="divide-y divide-border lg:border-t lg:border-border">
        {table.headers.map((h, i) => {
          const skipped = (mapping[i] ?? 'skip') === 'skip';
          return (
            <li key={i} className={cn(padClass, GRID, 'flex flex-col gap-2 py-3 lg:py-2')}>
              <span className="min-w-0 lg:contents">
                <span className={cn('block truncate text-[15px] font-medium mouse:text-sm', skipped && 'text-muted-foreground')}>{h || `Column ${i + 1}`}</span>
                <span className="block truncate text-sm text-muted-foreground mouse:text-[13px]">{sample(i) || 'empty'}</span>
              </span>
              <select
                aria-label={`Column ${h || i + 1} goes to`}
                className={cn(selectClass, 'w-full', skipped && 'text-muted-foreground')}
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
          );
        })}
      </ul>
    </fieldset>
  );
}

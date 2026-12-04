import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Contact } from 'lucide-react';
import { LoadingState } from '@/components/BlankState';
import { Button } from '@/components/ui/button';
import {
  loadImportSetup,
  pickPhoneContacts,
  planImport,
  preparePicked,
  type ImportReport,
  type ImportRequest,
  type ImportSetup,
  type PickedContact,
} from '@/bulk';
import type { LocalDb } from '@/db/local';
import { phoneImportMode } from '@/device';
import { NoOrgState, useLocalQuery, useScope } from '@/shell';
import { OfflineNote } from '../admin/parts';
import { useAdminAction, useOnline } from '../admin/useAdminAction';
import { DeviceChooser } from './DeviceChooser';
import { AddExistingChoice, ImportSummary, plural, PoolPicker, PreviewPanel, UploadNotice, type RowWording } from './ImportParts';

/**
 * §5.1: contacts taken from the phone's address book into a chosen pool. The Android app reads
 * the address book itself (permission asked only here); the PWA uses the browser's Contact
 * Picker. Both go through the same preview, duplicate and import path.
 */
export function PhoneImportScreen() {
  const { org, pool } = useScope();
  const orgId = org?.id ?? null;
  const query = useCallback((db: LocalDb) => (orgId ? loadImportSetup(db, orgId) : Promise.resolve(null)), [orgId]);
  const { data: setup } = useLocalQuery(query);
  const mode = useMemo(() => phoneImportMode(), []);

  if (mode !== 'native' && mode !== 'picker')
    return (
      <Frame>
        <p className="text-sm text-muted-foreground">
          {mode === 'ios'
            ? 'Adding from the phone is not available on iPhone and iPad.'
            : 'This browser cannot open your phone’s contacts. Chrome on Android can.'}{' '}
          Export your contacts to a CSV file and{' '}
          <Link className="underline" to="/contacts/import">
            import the file
          </Link>{' '}
          instead.
        </p>
      </Frame>
    );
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
          Adding contacts needs the editor or admin role in a pool of {org.name}. Ask a pool admin if you need it.
        </p>
      </Frame>
    );
  const startPool = pool && setup.pools.some((p) => p.id === pool.id) ? pool.id : setup.pools[0]!.id;
  return (
    <Frame>
      <PhoneFlow key={org.id} mode={mode} setup={setup} startPool={startPool} />
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 p-4" aria-labelledby="phone-import-title">
      <Link to="/contacts" className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:underline">
        <ArrowLeft aria-hidden className="size-4" />
        Contacts
      </Link>
      <h1 id="phone-import-title" className="text-lg font-semibold">
        Add contacts from your phone
      </h1>
      {children}
    </section>
  );
}

function PhoneFlow({ mode, setup, startPool }: { mode: 'native' | 'picker'; setup: ImportSetup; startPool: string }) {
  const [poolId, setPoolId] = useState(startPool);
  const [picked, setPicked] = useState<PickedContact[] | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [addExisting, setAddExisting] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const plan = useRef<{ key: unknown[]; request: ImportRequest } | null>(null);
  const { busy, run } = useAdminAction();
  const online = useOnline();

  const preview = useMemo(() => (picked ? preparePicked(picked, setup.schema, setup.index) : null), [picked, setup]);
  const poolName = setup.pools.find((p) => p.id === poolId)?.name ?? '';
  const wording = useMemo<RowWording>(() => {
    const name = (row: number) => preview?.rows.find((r) => r.row === row)?.values.fullName ?? '';
    return {
      noun: 'contact',
      column: '#',
      label: (row, n) => n || `Contact ${row}`,
      earlier: (row) => `${name(row) || `contact ${row}`}, picked above`,
    };
  }, [preview]);

  // Choosing nothing keeps what was chosen before (the picker is closed, the list cancelled).
  const choose = (chosen: PickedContact[]) => {
    if (chosen.length === 0) return;
    setPicked(chosen);
    setReport(null);
  };

  const pick = async () => {
    setPickError(null);
    try {
      choose(await pickPhoneContacts());
    } catch (e) {
      setPickError(e instanceof Error ? e.message : String(e));
    }
  };

  const startImport = async () => {
    if (!preview) return;
    // The same picked contacts, pool and choice keep their ids, so pressing Import again after a
    // lost answer imports nothing twice (§5.5).
    const key = [picked, poolId, addExisting];
    if (!plan.current || plan.current.key.some((k, i) => k !== key[i])) {
      plan.current = { key, request: planImport(preview.rows, poolId, addExisting) };
    }
    const request = plan.current.request;
    const result = await run('Importing', (api) => api.importContacts(request));
    if (result) setReport(result.value);
  };

  const again = () => {
    setReport(null);
    setPicked(null);
    plan.current = null;
  };

  if (report && preview)
    return (
      <ImportSummary report={report} preview={preview} poolName={poolName} wording={wording} againLabel="Add more from the phone" onAgain={again} />
    );

  return (
    <div className="flex flex-col gap-4">
      <UploadNotice />
      <p className="text-sm text-muted-foreground">
        Only the contacts you choose are read, once. Nothing is kept in step with your phone afterwards.
      </p>
      <PoolPicker pools={setup.pools} value={poolId} onChange={setPoolId} />
      {mode === 'native' ? (
        <DeviceChooser chosen={picked !== null} disabled={busy} onChosen={choose} />
      ) : (
        <>
          <Button variant={picked ? 'outline' : 'default'} className="self-start" disabled={busy} onClick={() => void pick()}>
            <Contact aria-hidden className="mr-1.5 size-4" />
            {picked ? 'Pick again' : 'Pick contacts'}
          </Button>
          {pickError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {pickError} You can also{' '}
              <Link className="underline" to="/contacts/import">
                import a CSV file
              </Link>
              .
            </p>
          )}
        </>
      )}
      {preview && (
        <>
          <PreviewPanel preview={preview} wording={wording} />
          <AddExistingChoice poolName={poolName} checked={addExisting} onChange={setAddExisting} />
          {!online && <OfflineNote>You are offline. Importing needs a connection.</OfflineNote>}
          <Button className="self-start" disabled={!online || busy || preview.ready === 0} onClick={() => void startImport()}>
            {busy ? 'Importing…' : `Import ${plural(preview.ready, 'contact')}`}
          </Button>
        </>
      )}
    </div>
  );
}

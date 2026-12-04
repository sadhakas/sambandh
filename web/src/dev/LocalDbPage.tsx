import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import * as harness from './localDbApi';

declare global {
  interface Window {
    localDbHarness?: typeof harness;
  }
}

export function LocalDbPage() {
  const [results, setResults] = useState<harness.CaseResult[] | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    window.localDbHarness = harness;
    return () => {
      delete window.localDbHarness;
    };
  }, []);

  async function run() {
    setRunning(true);
    setResults(await harness.runContract());
    setRunning(false);
  }

  const failed = results?.filter((r) => !r.ok).length ?? 0;
  return (
    <main className="mx-auto max-w-md p-4">
      <h1 className="text-xl font-semibold">LocalDb harness (OPFS)</h1>
      <Button className="mt-4" onClick={run} disabled={running}>
        {running ? 'Running…' : 'Run contract suite'}
      </Button>
      {results && (
        <>
          <p className="mt-4 font-medium" data-testid="summary">
            {results.length - failed} passed, {failed} failed
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {results.map((r) => (
              <li key={r.name} className={r.ok ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}>
                {r.ok ? '✓' : '✗'} {r.name}
                {r.error && <div className="text-xs">{r.error}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

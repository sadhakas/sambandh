import { localDbContract } from '@/db/local/contract';
import { opfsDriver } from '@/db/local/opfs';

export type CaseResult = { name: string; ok: boolean; error?: string };

const driver = opfsDriver();
const MARKER = 'harness-persist';

export async function runContract(): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const c of localDbContract) {
    try {
      await c.run(driver, 'opfs-');
      results.push({ name: c.name, ok: true });
    } catch (e) {
      results.push({ name: c.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return results;
}

export async function writeMarker(value: string): Promise<void> {
  const db = await driver.open(MARKER);
  await db.exec('CREATE TABLE IF NOT EXISTS marker (v TEXT)');
  await db.run('DELETE FROM marker');
  await db.run('INSERT INTO marker VALUES (?)', [value]);
  await db.close();
}

export async function readMarker(): Promise<string | null> {
  const db = await driver.open(MARKER);
  try {
    const rows = await db.query<{ v: string }>(
      "SELECT v FROM marker WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'marker')",
    ).catch(() => []);
    return rows[0]?.v ?? null;
  } finally {
    await db.close();
  }
}

export function destroyMarker(): Promise<void> {
  return driver.destroy(MARKER);
}

export async function opfsEntries(): Promise<string[]> {
  const root = await navigator.storage.getDirectory();
  const names: string[] = [];
  for await (const name of (root as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }).keys()) names.push(name);
  return names;
}

export { applyBench } from './syncBench';

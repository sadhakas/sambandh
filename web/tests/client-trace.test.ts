import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface Row {
  id: string;
  file: string;
  titles: string;
}

const REPO = path.resolve(import.meta.dirname, '..', '..');
const spec = readFileSync(path.join(REPO, 'SPEC.md'), 'utf8');
const trace = readFileSync(path.join(REPO, 'CLIENT-TRACE.md'), 'utf8');

const specIds = [...spec.matchAll(/^\s*(?:\* )?(\d+\.\d+) /gm)].map((m) => m[1] ?? '');

const rows: Row[] = trace
  .split('\n')
  .filter((l) => l.startsWith('|'))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
  .filter((c) => c.length === 3 && c[0] !== 'id' && !(c[0] ?? '').startsWith('---'))
  .map((c) => ({ id: c[0] ?? '', file: c[1] ?? '', titles: c[2] ?? '' }));

const normalise = (s: string): string => s.replace(/\\'/g, "'").replace(/'/g, '');

describe('CLIENT-TRACE.md', () => {
  it('lists every numbered spec requirement', () => {
    expect(specIds.length).toBeGreaterThan(50);
    const traced = new Set(rows.map((r) => r.id));
    expect(specIds.filter((id) => !traced.has(id))).toEqual([]);
  });

  it('only references files that exist', () => {
    const missing = rows.filter((r) => r.file !== '-').map((r) => r.file).filter((f) => !existsSync(path.join(REPO, f)));
    expect(missing).toEqual([]);
  });

  it('only cites test titles that appear in the named file', () => {
    const missing: string[] = [];
    for (const r of rows) {
      if (r.file === '-') continue;
      const body = normalise(readFileSync(path.join(REPO, r.file), 'utf8'));
      const cited = (r.titles.split('. ')[0] ?? '').split(';').map((t) => t.trim());
      for (const t of cited) {
        if (t && !body.includes(normalise(t))) missing.push(`${r.id} ${r.file}: ${t}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('explains every requirement without a test', () => {
    expect(rows.filter((r) => r.file === '-' && r.titles.length < 10)).toEqual([]);
  });
});

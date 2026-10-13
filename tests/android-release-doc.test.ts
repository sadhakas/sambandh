import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * C4-08: the owner's checklist is the only way the release pipeline and the device checks reach
 * a real repository and a real phone, so it must not drift from what the workflow reads and what
 * the device-check list holds.
 */
const root = path.join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
const checklist = read('docs/ANDROID-RELEASE.md');
const workflow = read('.github/workflows/release.yml');
const deviceChecks = read('docs/ANDROID-DEVICE-CHECKS.md');
const trace = read('CLIENT-TRACE.md');

const unique = (xs: string[]) => [...new Set(xs)].sort();

describe('docs/ANDROID-RELEASE.md', () => {
  it('names every secret and variable the release workflow reads', () => {
    const names = unique([...workflow.matchAll(/\$\{\{\s*(?:secrets|vars)\.(\w+)\s*\}\}/g)].map((m) => m[1] ?? ''));
    expect(names.length).toBeGreaterThan(5);
    expect(names.filter((n) => !checklist.includes(`\`${n}\``))).toEqual([]);
  });

  it('tells secrets from variables the way the workflow reads them', () => {
    for (const m of workflow.matchAll(/\$\{\{\s*(secrets|vars)\.(\w+)\s*\}\}/g)) {
      const kind = m[1] === 'secrets' ? 'secret' : 'variable';
      expect(checklist, m[2]).toMatch(new RegExp(`\\|\\s*\`${m[2]}\`\\s*\\|\\s*${kind}\\s*\\|`));
    }
  });

  it('covers the device checks of every task that added some', () => {
    const tasks = unique([...deviceChecks.matchAll(/^\| (C4-\d\d) \|/gm)].map((m) => m[1] ?? ''));
    expect(tasks.length).toBeGreaterThan(5);
    const section = checklist.split(/^## /m).find((s) => s.startsWith('Device checks')) ?? '';
    expect(section).toContain('docs/ANDROID-DEVICE-CHECKS.md');
    expect(tasks.filter((t) => !section.includes(t))).toEqual([]);
  });

  it('walks through every setup step the plan asks for', () => {
    for (const step of [
      /releases? public/i,
      /keytool -genkeypair/,
      /cli\.ts keygen/,
      /Firebase/,
      /google-services\.json/,
      /`FCM_SERVICE_ACCOUNT_JSON`/,
      /two-factor|2FA/i,
      /branch protection|ruleset/i,
      /npm run android:debug/,
      /VITE_SUPABASE_URL=http:\/\/<lan ip>:54321/,
      /adb install/,
    ]) expect(checklist).toMatch(step);
  });

  it('keeps the app id and says no secret goes in the repository', () => {
    expect(checklist).toContain('app.sambandh');
    expect(checklist).toMatch(/never commit/i);
  });
});

describe('CLIENT-TRACE.md for Android', () => {
  const section = trace.split(/^## /m).find((s) => s.startsWith('Android')) ?? '';

  it('marks every C4 task done and points at the device checks', () => {
    for (const t of ['C4-01', 'C4-02', 'C4-03', 'C4-04', 'C4-05', 'C4-06', 'C4-07', 'C4-08']) {
      expect(section, t).toMatch(new RegExp(`done in \\*\\*${t}\\*\\*`));
    }
    expect(section).toContain('docs/ANDROID-DEVICE-CHECKS.md');
    expect(section).toContain('docs/ANDROID-RELEASE.md');
  });

  it('lists what is left unverified without a device', () => {
    expect(section).toMatch(/^### Unverified without a device/m);
  });
});

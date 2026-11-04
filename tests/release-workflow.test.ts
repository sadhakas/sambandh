import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * C4-06: the release workflow cannot run in this sandbox (no GitHub runner, no keystore),
 * so it is checked here the way a reviewer would: it parses, it builds what the release has
 * to contain, and nothing it needs is or could be committed. `actionlint` runs too when the
 * binary is around (`ACTIONLINT=/path/to/actionlint`, or on PATH).
 */
const root = path.join(import.meta.dirname, '..');
const workflowPath = path.join(root, '.github', 'workflows', 'release.yml');
const source = readFileSync(workflowPath, 'utf8');
const workflow = parse(source) as {
  name: string;
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, { 'runs-on': string; steps: Step[] }>;
};
interface Step {
  name?: string; uses?: string; run?: string; if?: string; shell?: string;
  with?: Record<string, string>; env?: Record<string, string>;
}
const steps = workflow.jobs.release?.steps ?? [];
const stepText = steps.map((s) => s.run ?? '').join('\n');
const stepNamed = (fragment: string) =>
  steps.find((s) => s.name?.toLowerCase().includes(fragment.toLowerCase()));

describe('the release workflow', () => {
  it('runs on a version tag and on demand, and may write releases', () => {
    expect(workflow.on).toHaveProperty('workflow_dispatch');
    expect((workflow.on.push as { tags: string[] }).tags).toEqual(['v*']);
    expect(workflow.permissions.contents).toBe('write');
  });

  it('pins the toolchains the Android build needs', () => {
    const node = steps.find((s) => s.uses?.startsWith('actions/setup-node'));
    const java = steps.find((s) => s.uses?.startsWith('actions/setup-java'));
    // The release scripts are TypeScript run straight by Node, which needs 22.18 or newer.
    expect(node?.with?.['node-version']).toBe('22');
    expect(java?.with?.['java-version']).toBe('21');
  });

  it('every action it uses is pinned to a major version', () => {
    const uses = steps.flatMap((s) => (s.uses ? [s.uses] : []));
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/@v\d+$/);
  });

  it('builds the web bundle once and ships that same build in the APK and over the air', () => {
    const build = stepNamed('web bundle');
    expect(build?.run).toMatch(/npm --prefix web run build/);
    const order = ['web bundle', 'bundle zip', 'release APK'].map((n) => steps.indexOf(stepNamed(n)!));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
    expect(stepText).toMatch(/cap sync android/);
    expect(stepText).toMatch(/assembleRelease/);
  });

  it('builds the web bundle from the web package alone, as the runner and the website host install it', () => {
    expect(stepText).toMatch(/npm ci --prefix web/);
    const web = path.join(root, 'web');
    const scripts = (JSON.parse(readFileSync(path.join(web, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts.build).toMatch(/^npm run typecheck:app && /);
    const tsc = path.join(web, 'node_modules', '.bin', 'tsc');
    const read = ['tsconfig.app.json', 'tsconfig.sw.json'].flatMap((p) =>
      execFileSync(tsc, ['-p', p, '--listFilesOnly'], { cwd: web, encoding: 'utf8' }).split('\n'));
    expect(read.filter((f) => f.startsWith(path.join(root, 'node_modules')) || f.startsWith(path.join(root, 'tests')))).toEqual([]);
  }, 60_000);

  it('gives the build the native version and the Supabase settings from repository config', () => {
    const build = stepNamed('web bundle');
    expect(build?.env?.VITE_NATIVE_VERSION).toMatch(/env\.NATIVE_VERSION/);
    expect(build?.env?.VITE_SUPABASE_URL).toMatch(/vars\.SUPABASE_URL/);
    expect(build?.env?.VITE_SUPABASE_ANON_KEY).toMatch(/secrets\.SUPABASE_ANON_KEY/);
    expect(build?.env?.VITE_BUNDLE_PUBLIC_KEY).toMatch(/vars\.BUNDLE_PUBLIC_KEY/);
    // The app runs at https://localhost: invite links and sign-in mail need the website's address.
    expect(build?.env?.VITE_PUBLIC_URL).toMatch(/vars\.PUBLIC_URL/);
    expect(build?.run).toMatch(/VITE_PUBLIC_URL:\?/);
    expect(build?.run).toMatch(/https:\/\/\*/);
    // The native version is read from the file both the debug and the release build read.
    expect(stepText).toMatch(/android\/native-version\.txt/);
  });

  it('takes the keystore from Actions secrets, keeps it out of the workspace and deletes it', () => {
    const write = stepNamed('keystore');
    expect(write?.run).toMatch(/secrets\.ANDROID_KEYSTORE_BASE64|ANDROID_KEYSTORE_BASE64/);
    expect(write?.run).toMatch(/RUNNER_TEMP/);
    expect(write?.run).not.toMatch(/GITHUB_WORKSPACE|\.\/android/);
    const remove = steps.find((s) => s.if === 'always()' && /rm -f/.test(s.run ?? ''));
    expect(remove?.run).toMatch(/RUNNER_TEMP/);
    expect(steps.indexOf(remove!)).toBe(steps.length - 1);
  });

  it('passes the signing passwords to Gradle as environment, never on the command line', () => {
    const apk = stepNamed('release APK');
    expect(apk?.env?.SAMBANDH_KEYSTORE_PASSWORD).toMatch(/secrets\.ANDROID_KEYSTORE_PASSWORD/);
    expect(apk?.env?.SAMBANDH_KEY_PASSWORD).toMatch(/secrets\.ANDROID_KEY_PASSWORD/);
    expect(apk?.env?.SAMBANDH_KEY_ALIAS).toMatch(/secrets\.ANDROID_KEY_ALIAS/);
    expect(apk?.run).not.toMatch(/-Pandroid\.injected\.signing|storePassword=/);
  });

  it('signs latest.json with the bundle key from secrets and verifies what it produced', () => {
    const sign = stepNamed('sign');
    expect(sign?.run).toMatch(/scripts\/release\/cli\.ts sign/);
    expect(sign?.env?.BUNDLE_SIGNING_KEY).toMatch(/secrets\.BUNDLE_SIGNING_KEY/);
    expect(sign?.run).not.toMatch(/\$BUNDLE_SIGNING_KEY/);
    const verify = stepNamed('verify');
    expect(verify?.run).toMatch(/scripts\/release\/cli\.ts verify/);
    expect(verify?.run).toMatch(/vars\.BUNDLE_PUBLIC_KEY|BUNDLE_PUBLIC_KEY/);
  });

  it('builds App Links for the website and checks both ends before publishing', () => {
    // The APK claims the website's host (AndroidManifest.xml, ${appLinkHost} from build.gradle).
    expect(stepNamed('release APK')?.env?.SAMBANDH_PUBLIC_URL).toMatch(/vars\.PUBLIC_URL/);
    const gradle = readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
    expect(gradle).toMatch(/System\.getenv\("SAMBANDH_PUBLIC_URL"\)/);
    expect(gradle).toMatch(/manifestPlaceholders \+= \[appLinkHost: appLinkHost\(\)\]/);
    expect(gradle).toContain('"sambandh.invalid"');
    expect(readFileSync(path.join(root, 'scripts', 'android-debug.sh'), 'utf8')).toMatch(/SAMBANDH_PUBLIC_URL=/);
    // The release stops if the website does not vouch for the signing certificate, or the APK
    // claims another host.
    const verify = stepNamed('verify');
    expect(verify?.env?.PUBLIC_URL).toMatch(/vars\.PUBLIC_URL/);
    expect(verify?.run).toMatch(/certificate SHA-256 digest/);
    expect(verify?.run).toMatch(/web\/public\/\.well-known\/assetlinks\.json/);
    expect(verify?.run).toMatch(/aapt2/);
    expect(verify?.run).toMatch(/:host\(/);
  });

  it('serves an assetlinks.json naming the app and a release certificate', () => {
    const links = JSON.parse(
      readFileSync(path.join(root, 'web', 'public', '.well-known', 'assetlinks.json'), 'utf8'),
    ) as { relation: string[]; target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] } }[];
    expect(links).toHaveLength(1);
    const [entry] = links;
    expect(entry?.relation).toEqual(['delegate_permission/common.handle_all_urls']);
    expect(entry?.target.namespace).toBe('android_app');
    expect(entry?.target.package_name).toBe('app.sambandh');
    expect(entry?.target.sha256_cert_fingerprints.length).toBeGreaterThan(0);
    for (const fp of entry?.target.sha256_cert_fingerprints ?? []) expect(fp).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it('refuses to publish when the tag and the versions in the repo disagree', () => {
    const check = stepNamed('version');
    expect(check?.run).toMatch(/web\/package\.json/);
    expect(check?.run).toMatch(/exit 1/);
  });

  it('publishes the APK, the web bundle and latest.json on the tag', () => {
    const release = stepNamed('publish');
    expect(release?.if).toMatch(/refs\/tags\//);
    expect(release?.run).toMatch(/gh release create/);
    for (const asset of ['.apk', '.zip', 'latest.json']) expect(release?.run).toContain(asset);
    // Without a tag the run still has to prove it builds, so it keeps the files as artifacts.
    const artifact = steps.find((s) => s.uses?.startsWith('actions/upload-artifact'));
    expect(artifact?.if).toMatch(/refs\/tags\//);
  });

  it('points the app at a URL that always resolves to the newest release', () => {
    expect(source).toMatch(/releases\/latest\/download\/latest\.json/);
  });

  it('lints clean under actionlint when it is available', () => {
    const bin = process.env.ACTIONLINT ?? 'actionlint';
    let out: string;
    try {
      out = execFileSync(bin, [workflowPath], { encoding: 'utf8', cwd: root });
    } catch (e) {
      const err = e as { status?: number; stdout?: string; code?: string };
      if (err.code === 'ENOENT') return; // not installable here; the checks above stand in
      throw new Error(`actionlint reported problems:\n${err.stdout ?? ''}`, { cause: e });
    }
    expect(out).toBe('');
  });
});

describe('nothing the release needs is in the repository', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');

  it('holds no keystore, no Firebase config, no service account and no signing key', () => {
    const banned = /(\.jks|\.keystore|\.p12|\.pem|\.pfx)$|google-services\.json|local\.properties|service[-_]account/i;
    expect(tracked.filter((f) => f && banned.test(f))).toEqual([]);
  });

  it('ignores keystores so one cannot be committed by accident', () => {
    const ignores = readFileSync(path.join(root, 'android', '.gitignore'), 'utf8');
    expect(ignores).toMatch(/^\*\.jks$/m);
    expect(ignores).toMatch(/^\*\.keystore$/m);
  });

  it('builds a release APK from a keystore given by the environment, with no password in the file', () => {
    const gradle = readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
    expect(gradle).toMatch(/System\.getenv\("SAMBANDH_KEYSTORE_FILE"\)/);
    expect(gradle).toMatch(/System\.getenv\("SAMBANDH_KEYSTORE_PASSWORD"\)/);
    expect(gradle).toMatch(/System\.getenv\("SAMBANDH_KEY_ALIAS"\)/);
    expect(gradle).toMatch(/System\.getenv\("SAMBANDH_KEY_PASSWORD"\)/);
    expect(gradle).not.toMatch(/storePassword\s+['"]/);
    expect(gradle).not.toMatch(/keyPassword\s+['"]/);
  });

  it('keeps the APK version in step with the native version the release reports', () => {
    const gradle = readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
    expect(gradle).toMatch(/versionCode .*SAMBANDH_VERSION_CODE/);
    expect(gradle).toMatch(/versionName .*SAMBANDH_VERSION_NAME/);
    const nativeVersion = readFileSync(path.join(root, 'android', 'native-version.txt'), 'utf8').trim();
    expect(nativeVersion).toMatch(/^[1-9][0-9]*$/);
  });

  it('writes down what the owner has to hold outside the repository', () => {
    const doc = path.join(root, 'docs', 'RELEASES.md');
    expect(existsSync(doc)).toBe(true);
    const text = readFileSync(doc, 'utf8');
    for (const name of ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS',
      'ANDROID_KEY_PASSWORD', 'BUNDLE_SIGNING_KEY', 'BUNDLE_PUBLIC_KEY', 'SUPABASE_ANON_KEY',
      'SUPABASE_URL']) {
      expect(text).toContain(name);
      expect(source).toContain(name);
    }
  });

  it('builds a debug APK from the same native version file', () => {
    const script = readFileSync(path.join(root, 'scripts', 'android-debug.sh'), 'utf8');
    expect(script).toMatch(/android\/native-version\.txt/);
  });
});

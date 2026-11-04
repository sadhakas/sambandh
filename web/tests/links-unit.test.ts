import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { APP_LINK_PATHS, IncomingLinks, appIncomingLinks, appLinkPath, fakeAppUrls } from '@/links';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
    getLaunchUrl: () => Promise.resolve(undefined),
  },
}));

const SITE = 'https://sambandh.example.org';
const settle = () => new Promise((r) => setTimeout(r, 0));

function setup(launchUrl?: string) {
  const plugin = fakeAppUrls(launchUrl);
  let now = 1_000;
  const links = new IncomingLinks(plugin, SITE, () => now);
  const opened: string[] = [];
  const stop = links.start((p) => opened.push(p));
  return { plugin, opened, stop, later: (ms: number) => (now += ms) };
}

describe('which website links the app opens', () => {
  it('opens sign-in callbacks and invites on this website, with their query and fragment', () => {
    expect(appLinkPath(`${SITE}/auth/callback?token_hash=abc&type=email`, SITE)).toBe(
      '/auth/callback?token_hash=abc&type=email',
    );
    expect(appLinkPath(`${SITE}/invite#token=xyz`, SITE)).toBe('/invite#token=xyz');
  });

  it('ignores other websites, other paths, bad links and a build without a website', () => {
    expect(appLinkPath('https://evil.example/auth/callback?token_hash=abc', SITE)).toBeNull();
    expect(appLinkPath(`${SITE.replace('https', 'http')}/invite#token=x`, SITE)).toBeNull();
    expect(appLinkPath(`${SITE}/contacts`, SITE)).toBeNull();
    expect(appLinkPath(`${SITE}/auth/callback/extra`, SITE)).toBeNull();
    expect(appLinkPath('not a link', SITE)).toBeNull();
    expect(appLinkPath(`${SITE}/invite#token=x`, null)).toBeNull();
  });

  it('opens exactly the paths the Android manifest claims', () => {
    const manifest = readFileSync(
      path.join(import.meta.dirname, '..', '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
      'utf8',
    );
    const filter = /<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/.exec(manifest)?.[1] ?? '';
    expect(filter).toContain('android.intent.action.VIEW');
    expect(filter).toContain('android.intent.category.BROWSABLE');
    expect(filter).toContain('android:scheme="https" android:host="${appLinkHost}"');
    const paths = [...filter.matchAll(/android:path="([^"]+)"/g)].map((m) => m[1]);
    expect(paths).toEqual([...APP_LINK_PATHS]);
  });
});

describe('links Android hands to the app', () => {
  it('opens the link the app was started with', async () => {
    const { opened } = setup(`${SITE}/invite#token=t1`);
    await settle();
    expect(opened).toEqual(['/invite#token=t1']);
  });

  it('opens each link that arrives while the app runs, and nothing from elsewhere', async () => {
    const { plugin, opened } = setup();
    await settle();
    plugin.open(`${SITE}/auth/callback?token_hash=h1&type=email`);
    plugin.open('https://elsewhere.example/auth/callback?token_hash=h2');
    plugin.open(`${SITE}/contacts`);
    expect(opened).toEqual(['/auth/callback?token_hash=h1&type=email']);
  });

  it('opens the starting link once when Capacitor also sends it as an event', async () => {
    const link = `${SITE}/auth/callback?token_hash=h1&type=email`;
    const { plugin, opened } = setup(link);
    plugin.open(link);
    await settle();
    expect(opened).toEqual(['/auth/callback?token_hash=h1&type=email']);
  });

  it('opens the same invite again when it is tapped again later', async () => {
    const link = `${SITE}/invite#token=t1`;
    const { plugin, opened, later } = setup();
    await settle();
    plugin.open(link);
    later(5_000);
    plugin.open(link);
    expect(opened).toEqual(['/invite#token=t1', '/invite#token=t1']);
  });

  it('stops listening when stopped', async () => {
    const { plugin, opened, stop } = setup();
    await settle();
    expect(plugin.listeners).toBe(1);
    stop();
    await settle();
    plugin.open(`${SITE}/invite#token=t1`);
    expect(plugin.listeners).toBe(0);
    expect(opened).toEqual([]);
  });

  it('listens only in the Android app', () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    try {
      expect(appIncomingLinks(false)).toBeNull();
      expect(appIncomingLinks(true)).toBeInstanceOf(IncomingLinks);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

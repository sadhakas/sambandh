import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { contactPickerSupport } from '@/bulk';
import {
  InstallPrompt,
  isIos,
  isStandalone,
  manifest,
  notificationFor,
  notificationTarget,
  type PlatformEnv,
} from '@/pwa';

const pub = (file: string) => path.resolve(import.meta.dirname, '../public', file.replace(/^\//, ''));

describe('manifest', () => {
  it('makes the app installable: name, start url, standalone, theme and icons that exist', () => {
    expect(manifest).toMatchObject({ name: 'Sambandh', short_name: 'Sambandh', start_url: '/', scope: '/', display: 'standalone' });
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/);
    const icons = manifest.icons ?? [];
    expect(icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']));
    for (const icon of icons) expect(existsSync(pub(icon.src)), icon.src).toBe(true);
  });

  it('PNG icons have the size they claim', () => {
    for (const icon of manifest.icons ?? []) {
      if (icon.type !== 'image/png') continue;
      const png = readFileSync(pub(icon.src));
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    }
    const apple = readFileSync(pub('icons/apple-touch-icon.png'));
    expect(apple.readUInt32BE(16)).toBe(180);
  });
});

describe('push notifications shown by the service worker', () => {
  it('shows the title, body and tag of a message and opens its app path', () => {
    expect(notificationFor(JSON.stringify({ title: 'Call Asha', body: 'Due 09:00', url: '/contacts/c1', tag: 'r1' }))).toEqual({
      title: 'Call Asha',
      options: { body: 'Due 09:00', tag: 'r1', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: '/contacts/c1' } },
    });
  });

  it('a plain or empty message still reaches the user', () => {
    expect(notificationFor('Reminder due')).toMatchObject({ title: 'Sambandh', options: { body: 'Reminder due', data: { url: '/reminders' } } });
    expect(notificationFor(null)).toMatchObject({ title: 'Sambandh', options: { body: undefined } });
    expect(notificationFor('[1,2]')).toMatchObject({ title: 'Sambandh', options: { body: '[1,2]' } });
    expect(notificationFor(JSON.stringify({ title: '  ', body: 3 }))).toMatchObject({ title: 'Sambandh', options: { body: undefined } });
  });

  it('never opens a page outside the app', () => {
    for (const url of ['https://evil.test/x', '//evil.test/x', 'javascript:alert(1)', '/\\evil.test', 42, null]) {
      expect(notificationFor(JSON.stringify({ title: 't', url })).options.data.url).toBe('/reminders');
    }
    expect(notificationTarget({ url: '/contacts/c1' }, 'https://app.test')).toBe('https://app.test/contacts/c1');
    expect(notificationTarget({ url: '//evil.test' }, 'https://app.test')).toBe('https://app.test/reminders');
    expect(notificationTarget(undefined, 'https://app.test')).toBe('https://app.test/reminders');
  });
});

const env = (ua: string, o: { standalone?: boolean; displayMode?: boolean; platform?: string; touch?: number } = {}): PlatformEnv => ({
  navigator: { userAgent: ua, platform: o.platform ?? 'Linux armv8l', maxTouchPoints: o.touch ?? 5, standalone: o.standalone },
  matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' && o.displayMode === true }),
});
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

describe('platform', () => {
  it('tells iPhone and iPad (also as a Mac with touch) apart from the rest', () => {
    expect(isIos(env(IPHONE))).toBe(true);
    expect(isIos(env(IPAD_AS_MAC, { platform: 'MacIntel', touch: 5 }))).toBe(true);
    expect(isIos(env(IPAD_AS_MAC, { platform: 'MacIntel', touch: 0 }))).toBe(false);
    expect(isIos(env(ANDROID))).toBe(false);
  });

  it('knows when it runs as the installed app', () => {
    expect(isStandalone(env(ANDROID))).toBe(false);
    expect(isStandalone(env(ANDROID, { displayMode: true }))).toBe(true);
    expect(isStandalone(env(IPHONE, { standalone: true }))).toBe(true);
  });

  it('the Contact Picker rule still hides it on iPhone and iPad', () => {
    expect(contactPickerSupport({ navigator: { ...env(IPHONE).navigator, contacts: { getProperties: vi.fn(), select: vi.fn() } } })).toBe('ios');
  });
});

class FakeTarget {
  private readonly map = new Map<string, Set<(e: Event) => void>>();
  addEventListener(type: string, l: (e: Event) => void) {
    if (!this.map.has(type)) this.map.set(type, new Set());
    this.map.get(type)!.add(l);
  }
  removeEventListener(type: string, l: (e: Event) => void) {
    this.map.get(type)?.delete(l);
  }
  dispatch(type: string, e: Event = new Event(type)) {
    this.map.get(type)?.forEach((l) => l(e));
  }
  count(type: string) {
    return this.map.get(type)?.size ?? 0;
  }
}

function promptEvent(outcome: 'accepted' | 'dismissed') {
  const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome }),
  });
  return e;
}

describe('InstallPrompt', () => {
  it('guides per platform before any prompt', () => {
    expect(new InstallPrompt(env(ANDROID), new FakeTarget()).state).toBe('manual');
    expect(new InstallPrompt(env(IPHONE), new FakeTarget()).state).toBe('ios');
    expect(new InstallPrompt(env(IPHONE, { standalone: true }), new FakeTarget()).state).toBe('installed');
    expect(new InstallPrompt(env(ANDROID, { displayMode: true }), new FakeTarget()).state).toBe('installed');
  });

  it("keeps Chrome's prompt for the Install button and shows it once", async () => {
    const target = new FakeTarget();
    const install = new InstallPrompt(env(ANDROID), target);
    const stop = install.start();
    const seen = vi.fn();
    install.subscribe(seen);
    const e = promptEvent('accepted');
    target.dispatch('beforeinstallprompt', e);
    expect(e.defaultPrevented).toBe(true);
    expect(install.state).toBe('prompt');
    expect(await install.install()).toBe('accepted');
    expect(e.prompt).toHaveBeenCalledTimes(1);
    expect(install.state).toBe('installed');
    expect(await install.install()).toBe('unavailable');
    expect(seen).toHaveBeenCalled();
    stop();
    expect(target.count('beforeinstallprompt')).toBe(0);
    expect(target.count('appinstalled')).toBe(0);
  });

  it('a dismissed prompt falls back to the browser menu; installing from the menu is noticed', async () => {
    const target = new FakeTarget();
    const install = new InstallPrompt(env(ANDROID), target);
    install.start();
    target.dispatch('beforeinstallprompt', promptEvent('dismissed'));
    expect(await install.install()).toBe('dismissed');
    expect(install.state).toBe('manual');
    target.dispatch('appinstalled');
    expect(install.state).toBe('installed');
  });
});

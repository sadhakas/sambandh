import { describe, expect, it, vi } from 'vitest';
import { AppForeground, fakeAppState } from '@/lifecycle';
import type { ForegroundTarget } from '@/version';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));
vi.mock('@capacitor/app', () => ({
  App: { addListener: () => Promise.resolve({ remove: () => Promise.resolve() }) },
}));

/** A stand-in for `document`: the page's own visibility. */
function page() {
  const listeners = new Set<() => void>();
  const target: ForegroundTarget = {
    visibilityState: 'visible',
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  };
  return {
    target,
    listeners,
    set: (v: DocumentVisibilityState) => {
      (target as { visibilityState: DocumentVisibilityState }).visibilityState = v;
      listeners.forEach((l) => l());
    },
  };
}

function setup() {
  const doc = page();
  const app = fakeAppState();
  const foreground = new AppForeground(doc.target, app);
  const seen = vi.fn();
  foreground.addEventListener('visibilitychange', seen);
  return { doc, app, foreground, seen, stop: foreground.start() };
}

describe('foreground in the Android app (§0.2)', () => {
  it('reads the app leaving the screen even when the page says nothing', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.app.listeners).toBe(1));
    expect(s.foreground.visibilityState).toBe('visible');

    // The dialer opens over the app: Android pauses the activity, the WebView stays "visible".
    s.app.setActive(false);
    expect(s.foreground.visibilityState).toBe('hidden');
    expect(s.seen).toHaveBeenCalledTimes(1);
    s.app.setActive(true);
    expect(s.foreground.visibilityState).toBe('visible');
    expect(s.seen).toHaveBeenCalledTimes(2);
  });

  it('reads the page hiding as well, and stays hidden while either source is away', () => {
    const s = setup();
    s.doc.set('hidden');
    expect(s.foreground.visibilityState).toBe('hidden');
    expect(s.seen).toHaveBeenCalledTimes(1);

    // Both sources report the same change: the listeners still hear it once.
    s.app.setActive(false);
    expect(s.seen).toHaveBeenCalledTimes(1);
    s.app.setActive(true);
    expect(s.foreground.visibilityState).toBe('hidden');
    expect(s.seen).toHaveBeenCalledTimes(1);
    s.doc.set('visible');
    expect(s.foreground.visibilityState).toBe('visible');
    expect(s.seen).toHaveBeenCalledTimes(2);
  });

  it('lets go of both sources when it is stopped', async () => {
    const s = setup();
    await vi.waitFor(() => expect(s.app.listeners).toBe(1));
    s.stop();
    await vi.waitFor(() => expect(s.app.listeners).toBe(0));
    expect(s.doc.listeners.size).toBe(0);
    s.foreground.removeEventListener('visibilitychange', s.seen);
    s.app.setActive(false);
    expect(s.seen).not.toHaveBeenCalled();
  });

  it('starts from the page it was given', () => {
    const doc = page();
    doc.set('hidden');
    const foreground = new AppForeground(doc.target, fakeAppState());
    expect(foreground.visibilityState).toBe('hidden');
  });
});

describe('the build picks its foreground signal at startup', () => {
  it('is the document alone in the PWA and both sources in the app', async () => {
    const { appForeground } = await import('@/lifecycle');
    const doc = page();
    expect(appForeground(doc.target, false)).toBe(doc.target);
    const native = appForeground(doc.target, true);
    expect(native).not.toBe(doc.target);
    expect(native.visibilityState).toBe('visible');
    expect(doc.listeners.size).toBe(1);
  });
});

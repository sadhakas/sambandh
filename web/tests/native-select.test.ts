import { beforeEach, describe, expect, it, vi } from 'vitest';

const capacitor = vi.hoisted(() => ({ native: false, registered: [] as string[] }));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => capacitor.native },
  registerPlugin: (name: string) => {
    capacitor.registered.push(name);
    return {};
  },
}));

const { NATIVE_SQLITE_PLUGIN, appLocalDbDriver } = await import('@/db/local/select');

describe('the build picks its LocalDb driver at startup', () => {
  beforeEach(() => {
    capacitor.native = false;
    capacitor.registered.length = 0;
  });

  it('uses OPFS in the browser and registers no native plugin', () => {
    expect(appLocalDbDriver().kind).toBe('opfs');
    expect(capacitor.registered).toEqual([]);
  });

  it('uses the encrypted native database inside the Android app', () => {
    capacitor.native = true;
    expect(appLocalDbDriver().kind).toBe('native');
    expect(capacitor.registered).toEqual([NATIVE_SQLITE_PLUGIN]);
  });
});

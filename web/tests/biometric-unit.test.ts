import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppLock,
  DeviceKeyError,
  fakeBiometric,
  nativeUnlock,
  webauthnUnlock,
  type DeviceKey,
  type FakeBiometric,
} from '@/applock';
import { memoryKv } from '@/auth';
import { deviceKeyErrorText, deviceKeyName } from '@/screens/lock/messages';

const capacitor = vi.hoisted(() => ({ registered: [] as string[] }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: (name: string) => {
    capacitor.registered.push(name);
    return {};
  },
}));

async function setup(options: Parameters<typeof fakeBiometric>[0] = {}) {
  const plugin = await fakeBiometric(options);
  const store = memoryKv();
  const erase = vi.fn(async () => undefined);
  const unlock = nativeUnlock(plugin);
  const make = () => new AppLock({ store, erase, unlock });
  return { plugin, store, erase, unlock, lock: make(), reopen: make };
}

describe('biometric unlock on Android (§0.2, §8.5)', () => {
  it('is offered only when the phone has a biometric set up', async () => {
    for (const [state, expected] of [
      ['available', true],
      ['not_enrolled', false],
      ['no_hardware', false],
      ['unavailable', false],
    ] as const) {
      const s = await setup({ state });
      expect(await s.unlock.available()).toBe(expected);
    }
    const broken = nativeUnlock({
      status: () => Promise.reject(new Error('no bridge')),
      enrol: () => Promise.reject(new Error('no bridge')),
      sign: () => Promise.reject(new Error('no bridge')),
      remove: () => Promise.resolve(),
    });
    expect(await broken.available()).toBe(false);
    expect(broken.kind).toBe('biometric');
  });

  it('registers a keystore key and unlocks with a signature over a fresh challenge', async () => {
    const s = await setup();
    await s.lock.enable('1357');
    await s.lock.addDeviceKey();
    expect(s.plugin.keys).toHaveLength(1);
    expect(s.lock.state.deviceKey).toBe(true);

    const lock = s.reopen();
    expect(lock.state.locked).toBe(true);
    await lock.unlockWithDeviceKey();
    expect(lock.state.locked).toBe(false);
    expect(s.plugin.prompts).toBe(1);
    // Nothing of the private key, and no reusable proof, is kept by the app.
    expect([...s.store.keys()].map((k) => s.store.getItem(k)).join()).not.toContain('signature');
  });

  it('asks for a different challenge every time, so an old answer cannot be replayed', async () => {
    const plugin = await fakeBiometric();
    const seen: string[] = [];
    const watched = { ...plugin, sign: (o: { id: string; challenge: string }) => (seen.push(o.challenge), plugin.sign(o)) };
    const unlock = nativeUnlock(watched);
    const key = await unlock.create();
    expect(await unlock.verify(key)).toBe(true);
    expect(await unlock.verify(key)).toBe(true);
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
  });

  it('refuses a signature from another key and leaves the lock closed', async () => {
    const s = await setup({ imposter: true });
    await s.lock.enable('1357');
    await s.lock.addDeviceKey();
    const lock = s.reopen();
    await expect(lock.unlockWithDeviceKey()).rejects.toMatchObject({ reason: 'invalid' });
    expect(lock.state.locked).toBe(true);
  });

  it('refuses a mangled signature without throwing something else', async () => {
    const plugin = await fakeBiometric();
    const unlock = nativeUnlock({ ...plugin, sign: () => Promise.resolve({ signature: 'not base64url DER' }) });
    const key = await unlock.create();
    expect(await unlock.verify(key)).toBe(false);
    const missing = nativeUnlock({ ...plugin, sign: () => Promise.resolve({} as { signature: string }) });
    expect(await missing.verify(key)).toBe(false);
  });

  it('a cancelled prompt counts no PIN failure and keeps the key', async () => {
    const s = await setup({ answer: 'cancelled' });
    await s.lock.enable('1357');
    await s.lock.addDeviceKey();
    const lock = s.reopen();
    await expect(lock.unlockWithDeviceKey()).rejects.toMatchObject({ reason: 'cancelled' });
    expect(lock.state).toMatchObject({ locked: true, failures: 0, deviceKey: true });
    expect(await lock.unlock('1357')).toEqual({ kind: 'ok' });
  });

  it('a key voided by new fingerprints is dropped, leaving the PIN as the way in', async () => {
    const s = await setup({ answer: 'invalidated' });
    await s.lock.enable('1357');
    await s.lock.addDeviceKey();
    const lock = s.reopen();
    await expect(lock.unlockWithDeviceKey()).rejects.toMatchObject({ reason: 'invalidated' });
    expect(lock.state).toMatchObject({ locked: true, deviceKey: false });
    expect(s.reopen().state.deviceKey).toBe(false);
    expect(await lock.unlock('1357')).toEqual({ kind: 'ok' });
  });

  it('turning the biometric off deletes the keystore key', async () => {
    const s = await setup();
    await s.lock.enable('1357');
    await s.lock.addDeviceKey();
    s.lock.removeDeviceKey();
    await vi.waitFor(() => expect(s.plugin.keys).toEqual([]));
    expect(s.lock.state.deviceKey).toBe(false);
    // A keystore that refuses is not an error for the app: the key is gone from it either way.
    const stubborn = nativeUnlock({ ...s.plugin, remove: () => Promise.reject(new Error('keystore busy')) });
    await expect(stubborn.forget?.({ id: 'x', publicKey: '', alg: -7 })).resolves.toBeUndefined();
  });

  it('refuses a registration answer the real plugin would never send', async () => {
    const s = await setup({ broken: true });
    await s.lock.enable('1357');
    await expect(s.lock.addDeviceKey()).rejects.toMatchObject({ reason: 'unavailable' });
    expect(s.lock.state.deviceKey).toBe(false);
  });

  it('maps the plugin rejections, and anything unexpected, to a device key error', async () => {
    const s = await setup({ state: 'not_enrolled' });
    await s.lock.enable('1357');
    await expect(s.lock.addDeviceKey()).rejects.toMatchObject({ reason: 'unavailable' });
    const odd = nativeUnlock({ ...s.plugin, enrol: () => Promise.reject(new Error('boom')) });
    await expect(odd.create()).rejects.toMatchObject({ reason: 'unavailable' });
    const thrown = nativeUnlock({ ...s.plugin, enrol: () => Promise.reject(new DeviceKeyError('cancelled')) });
    await expect(thrown.create()).rejects.toMatchObject({ reason: 'cancelled' });
  });

  it('only JSON crosses the bridge', async () => {
    const plugin = await fakeBiometric();
    const crossed: unknown[] = [];
    const watched: FakeBiometric = {
      ...plugin,
      sign: (o) => {
        crossed.push(o);
        return plugin.sign(o);
      },
    };
    const unlock = nativeUnlock(watched);
    const key = await unlock.create();
    await unlock.verify(key);
    for (const value of crossed) expect(JSON.parse(JSON.stringify(value))).toEqual(value);
    expect(typeof (crossed[0] as { challenge: string }).challenge).toBe('string');
  });
});

describe('the build picks its device unlock at startup (§0.2)', () => {
  beforeEach(() => {
    capacitor.registered.length = 0;
    vi.stubGlobal('location', { hostname: 'app.sambandh.test', origin: 'https://app.sambandh.test' });
  });

  it('uses WebAuthn in the PWA and the phone in the app', async () => {
    const { appDeviceUnlock, BIOMETRIC_PLUGIN } = await import('@/applock');
    expect(appDeviceUnlock(false).kind).toBe('webauthn');
    expect(capacitor.registered).toEqual([]);
    expect(appDeviceUnlock(true).kind).toBe('biometric');
    expect(capacitor.registered).toEqual([BIOMETRIC_PLUGIN]);
  });
});

describe('what the screens call it', () => {
  it('names the device check the way each platform does', () => {
    expect(deviceKeyName('biometric')).toBe('fingerprint or face');
    expect(deviceKeyName('webauthn')).toBe('fingerprint, face or screen lock');
    expect(deviceKeyName(undefined)).toBe('fingerprint, face or screen lock');
    expect(deviceKeyErrorText(new DeviceKeyError('unavailable'), 'biometric')).toBe(
      'Fingerprint or face is not available here. Use your PIN.',
    );
    expect(deviceKeyErrorText(new DeviceKeyError('invalidated'), 'biometric')).toContain('no longer recognises');
    expect(deviceKeyErrorText(new DeviceKeyError('cancelled'), 'biometric')).toBe('Cancelled. Try again or use your PIN.');
  });

  it('wraps the browser authenticator with a fresh challenge', async () => {
    const authenticator = {
      origin: 'https://app.sambandh.test',
      rpId: 'app.sambandh.test',
      available: () => Promise.resolve(true),
      create: (challenge: Uint8Array) => {
        expect(challenge.length).toBe(32);
        return Promise.resolve<DeviceKey>({ id: 'c', publicKey: 'p', alg: -7 });
      },
      get: () => Promise.reject(new DeviceKeyError('cancelled')),
    };
    const unlock = webauthnUnlock(authenticator);
    expect(unlock.kind).toBe('webauthn');
    expect(await unlock.available()).toBe(true);
    expect(await unlock.create()).toEqual({ id: 'c', publicKey: 'p', alg: -7 });
    await expect(unlock.verify({ id: 'c', publicKey: 'p', alg: -7 })).rejects.toMatchObject({ reason: 'cancelled' });
  });
});

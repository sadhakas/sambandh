import { describe, expect, it, vi } from 'vitest';
import {
  AppLock,
  DEFAULT_RELOCK_MS,
  DeviceKeyError,
  MAX_ATTEMPTS,
  derToRaw,
  hashPin,
  toBase64Url,
  validPin,
  verifyAssertion,
  verifyPin,
  webauthnUnlock,
  type Assertion,
  type Authenticator,
  type DeviceKey,
} from '@/applock';
import { memoryKv } from '@/auth';
import { LEASE_MS, leaseWarning } from '@/lease';
import { formatBytes, requestPersistence, storageStatus } from '@/pwa';
import { leaseWarningText } from '@/shell/LeaseBanner';
import { deviceKeyErrorText, pinResultText, relockLabel, waitText } from '@/screens/lock/messages';
import { newPinProblem } from '@/screens/settings/AppLockSection';
import { leaseText, persistenceText } from '@/screens/settings/DataSection';

const ORIGIN = 'https://app.sambandh.test';
const RP = 'app.sambandh.test';
const T0 = Date.parse('2026-03-01T10:00:00Z');

const sha256 = async (data: BufferSource) => new Uint8Array(await crypto.subtle.digest('SHA-256', data));

/** r‖s to DER, as authenticators send ECDSA signatures. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.subarray(i);
    return v[0]! & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
}

interface FakeOptions {
  alg?: -7 | -257;
  flags?: number;
  rpId?: string;
  origin?: string;
  type?: string;
  challenge?: (c: Uint8Array) => Uint8Array;
  tamper?: boolean;
  available?: boolean;
  fail?: DeviceKeyError;
}

/** A platform authenticator backed by a real key pair, signing like WebAuthn does. */
async function fakeAuthenticator(o: FakeOptions = {}) {
  const alg = o.alg ?? -7;
  const params =
    alg === -7
      ? { name: 'ECDSA', namedCurve: 'P-256' }
      : { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  const pair = (await crypto.subtle.generateKey(params, true, ['sign', 'verify'])) as CryptoKeyPair;
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  const calls = { create: 0, get: 0 };
  const sign = async (challenge: Uint8Array): Promise<Assertion> => {
    const client = new TextEncoder().encode(
      JSON.stringify({
        type: o.type ?? 'webauthn.get',
        challenge: toBase64Url(o.challenge ? o.challenge(challenge) : challenge),
        origin: o.origin ?? ORIGIN,
      }),
    );
    const auth = new Uint8Array(37);
    auth.set(await sha256(new TextEncoder().encode(o.rpId ?? RP)));
    auth[32] = o.flags ?? 0x05;
    auth[36] = 1;
    const signed = new Uint8Array([...auth, ...(await sha256(client))]);
    const raw = new Uint8Array(
      alg === -7
        ? await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed)
        : await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, signed),
    );
    const signature = alg === -7 ? rawToDer(raw) : raw;
    if (o.tamper) signature[signature.length - 1]! ^= 1;
    return { authenticatorData: auth.buffer, clientDataJSON: client.buffer, signature: signature.slice().buffer };
  };
  const authenticator: Authenticator = {
    origin: ORIGIN,
    rpId: RP,
    available: async () => o.available ?? true,
    create: async () => {
      calls.create++;
      if (o.fail) throw o.fail;
      return { id: 'cred-1', publicKey: toBase64Url(spki), alg };
    },
    get: async (_key, challenge) => {
      calls.get++;
      if (o.fail) throw o.fail;
      return sign(challenge);
    },
  };
  const key: DeviceKey = { id: 'cred-1', publicKey: toBase64Url(spki), alg };
  return { authenticator, key, sign, calls };
}

function foreground() {
  const listeners = new Set<() => void>();
  const target = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (_: 'visibilitychange', l: () => void) => void listeners.add(l),
    removeEventListener: (_: 'visibilitychange', l: () => void) => void listeners.delete(l),
  };
  const set = (v: DocumentVisibilityState) => {
    target.visibilityState = v;
    listeners.forEach((l) => l());
  };
  return { target, hide: () => set('hidden'), show: () => set('visible'), listeners };
}

function setup(o: { authenticator?: Authenticator; store?: ReturnType<typeof memoryKv> } = {}) {
  const store = o.store ?? memoryKv();
  let now = T0;
  const erase = vi.fn(async () => undefined);
  const unlock = o.authenticator && webauthnUnlock(o.authenticator);
  const make = () => new AppLock({ store, erase, unlock, now: () => now });
  return {
    store,
    erase,
    lock: make(),
    reopen: make,
    advance: (ms: number) => void (now += ms),
    at: () => now,
  };
}

describe('PIN', () => {
  it('takes 4 to 8 digits only', () => {
    for (const ok of ['1234', '12345678', '0000']) expect(validPin(ok)).toBe(true);
    for (const bad of ['123', '123456789', '12a4', ' 1234', '', '١٢٣٤']) expect(validPin(bad)).toBe(false);
  });

  it('stores a salted hash, never the PIN, and checks it', async () => {
    const a = await hashPin('4821', 1000);
    const b = await hashPin('4821', 1000);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(JSON.stringify(a)).not.toContain('4821');
    expect(await verifyPin('4821', a)).toBe(true);
    expect(await verifyPin('4822', a)).toBe(false);
    expect(await verifyPin('48210', a)).toBe(false);
  });
});

describe('AppLock (§8.5)', () => {
  it('is off until a PIN is set; then the app opens locked and the PIN opens it', async () => {
    const s = setup();
    expect(s.lock.state).toMatchObject({ enabled: false, locked: false });
    await expect(s.lock.enable('12')).rejects.toThrow();
    await s.lock.enable('482193');
    expect(s.lock.state).toMatchObject({ enabled: true, locked: false, relockMs: DEFAULT_RELOCK_MS, deviceKey: false });
    expect([...s.store.keys()].map((k) => s.store.getItem(k)).join()).not.toContain('482193');

    const reopened = s.reopen();
    expect(reopened.state.locked).toBe(true);
    const seen = vi.fn();
    reopened.subscribe(seen);
    expect(await reopened.unlock('482193')).toEqual({ kind: 'ok' });
    expect(reopened.state.locked).toBe(false);
    expect(seen).toHaveBeenCalled();
  });

  it('counts wrong PINs across restarts, waits from the fifth, doubling, and a right PIN resets the count', async () => {
    const s = setup();
    await s.lock.enable('1357');
    let lock = s.reopen();
    for (let i = 1; i <= 4; i++) expect(await lock.unlock('0000')).toEqual({ kind: 'wrong', left: MAX_ATTEMPTS - i, waitUntil: null });
    lock = s.reopen();
    expect(lock.state.failures).toBe(4);
    expect(await lock.unlock('0000')).toEqual({ kind: 'wrong', left: 5, waitUntil: s.at() + 30_000 });
    // Even the right PIN waits.
    expect(await lock.unlock('1357')).toEqual({ kind: 'wait', until: s.at() + 30_000 });
    expect(lock.state.locked).toBe(true);
    s.advance(30_000);
    expect(await lock.unlock('0000')).toEqual({ kind: 'wrong', left: 4, waitUntil: s.at() + 60_000 });
    s.advance(60_000);
    expect(await lock.unlock('1357')).toEqual({ kind: 'ok' });
    expect(lock.state).toMatchObject({ locked: false, failures: 0, waitUntil: null });
    expect(s.erase).not.toHaveBeenCalled();
  });

  it('the tenth wrong PIN signs out of every account and removes the lock', async () => {
    const s = setup();
    await s.lock.enable('1357');
    const lock = s.reopen();
    let last;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      last = await lock.unlock('2468');
      if (last.kind === 'wrong' && last.waitUntil) s.advance(last.waitUntil - s.at());
    }
    expect(last).toEqual({ kind: 'erased' });
    expect(s.erase).toHaveBeenCalledTimes(1);
    expect(lock.state).toMatchObject({ enabled: false, locked: false });
    expect(s.reopen().state.enabled).toBe(false);
  });

  it('a failed erase keeps the lock closed and the next wrong PIN erases again', async () => {
    const s = setup();
    await s.lock.enable('1357');
    s.erase.mockRejectedValueOnce(new Error('offline'));
    const lock = s.reopen();
    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) {
      const r = await lock.unlock('2468');
      if (r.kind === 'wrong' && r.waitUntil) s.advance(r.waitUntil - s.at());
    }
    await expect(lock.unlock('2468')).rejects.toThrow('offline');
    expect(lock.state).toMatchObject({ enabled: true, locked: true });
    expect(await lock.unlock('2468')).toEqual({ kind: 'erased' });
    expect(s.erase).toHaveBeenCalledTimes(2);
  });

  it('forgetting the PIN signs out of every account and removes the lock', async () => {
    const s = setup();
    await s.lock.enable('1357');
    const lock = s.reopen();
    await lock.forget();
    expect(s.erase).toHaveBeenCalledTimes(1);
    expect(lock.state).toMatchObject({ enabled: false, locked: false });
  });

  it('changing or turning off the lock needs the current PIN, and a wrong one counts', async () => {
    const s = setup();
    await s.lock.enable('1357');
    await expect(s.lock.changePin('1357', '1')).rejects.toThrow();
    expect(await s.lock.changePin('9999', '2468')).toMatchObject({ kind: 'wrong', left: 9 });
    expect(await s.lock.changePin('1357', '2468')).toEqual({ kind: 'ok' });
    const lock = s.reopen();
    expect(await lock.unlock('1357')).toMatchObject({ kind: 'wrong' });
    expect(await lock.unlock('2468')).toEqual({ kind: 'ok' });
    expect(await lock.disable('1357')).toMatchObject({ kind: 'wrong' });
    expect(lock.state.enabled).toBe(true);
    expect(await lock.disable('2468')).toEqual({ kind: 'ok' });
    expect(lock.state.enabled).toBe(false);
    expect(s.reopen().state.locked).toBe(false);
  });

  it('locks again after the chosen time in the background, not sooner', async () => {
    const s = setup();
    const fg = foreground();
    const stop = s.lock.watch(fg.target);
    // Off: nothing locks.
    fg.hide();
    s.advance(DEFAULT_RELOCK_MS * 10);
    fg.show();
    expect(s.lock.state.locked).toBe(false);

    await s.lock.enable('1357');
    fg.hide();
    s.advance(DEFAULT_RELOCK_MS - 1);
    fg.show();
    expect(s.lock.state.locked).toBe(false);
    fg.hide();
    s.advance(DEFAULT_RELOCK_MS);
    fg.show();
    expect(s.lock.state.locked).toBe(true);
    await s.lock.unlock('1357');

    s.lock.setRelock(0);
    expect(s.reopen().state.relockMs).toBe(0);
    fg.hide();
    fg.show();
    expect(s.lock.state.locked).toBe(true);
    await s.lock.unlock('1357');

    stop();
    expect(fg.listeners.size).toBe(0);
  });

  it('locks now on request, only when on', async () => {
    const s = setup();
    s.lock.lock();
    expect(s.lock.state.locked).toBe(false);
    await s.lock.enable('1357');
    s.lock.lock();
    expect(s.lock.state.locked).toBe(true);
  });

  it('clearing when no lock is set tells nobody', () => {
    const s = setup();
    const seen = vi.fn();
    s.lock.subscribe(seen);
    s.lock.clear();
    expect(seen).not.toHaveBeenCalled();
  });

  describe('fingerprint, face or screen lock (WebAuthn)', () => {
    it('registers a platform key and unlocks with a signature checked against it; a wait does not apply', async () => {
      const fake = await fakeAuthenticator();
      const s = setup({ authenticator: fake.authenticator });
      await expect(s.lock.addDeviceKey()).rejects.toBeInstanceOf(DeviceKeyError);
      await s.lock.enable('1357');
      await s.lock.addDeviceKey();
      expect(s.lock.state.deviceKey).toBe(true);
      const lock = s.reopen();
      for (let i = 0; i < 5; i++) await lock.unlock('0000');
      expect(lock.state.waitUntil).not.toBeNull();
      await lock.unlockWithDeviceKey();
      expect(lock.state).toMatchObject({ locked: false, failures: 0, waitUntil: null });
      lock.removeDeviceKey();
      expect(lock.state.deviceKey).toBe(false);
      await expect(lock.unlockWithDeviceKey()).rejects.toMatchObject({ reason: 'unavailable' });
    });

    it.each([
      ['another challenge', { challenge: (c: Uint8Array) => c.map((b) => b ^ 1) }],
      ['another origin', { origin: 'https://evil.test' }],
      ['another relying party', { rpId: 'evil.test' }],
      ['a registration answer', { type: 'webauthn.create' }],
      ['no user verification', { flags: 0x01 }],
      ['no user presence', { flags: 0x04 }],
      ['a changed signature', { tamper: true }],
    ])('stays locked on %s', async (_label, o) => {
      const fake = await fakeAuthenticator(o);
      const s = setup({ authenticator: fake.authenticator });
      await s.lock.enable('1357');
      await s.lock.addDeviceKey();
      const lock = s.reopen();
      await expect(lock.unlockWithDeviceKey()).rejects.toMatchObject({ reason: 'invalid' });
      expect(lock.state.locked).toBe(true);
    });

    it('accepts RS256 keys too', async () => {
      const fake = await fakeAuthenticator({ alg: -257 });
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      expect(await verifyAssertion(fake.key, challenge, await fake.sign(challenge), fake.authenticator)).toBe(true);
    });

    it('a key that does not match the signer is refused', async () => {
      const signer = await fakeAuthenticator();
      const other = await fakeAuthenticator();
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      expect(await verifyAssertion(other.key, challenge, await signer.sign(challenge), signer.authenticator)).toBe(false);
    });

    it('a cancelled prompt leaves the lock closed and counts no PIN failure', async () => {
      const ok = await fakeAuthenticator();
      const cancelled = { ...ok.authenticator, get: async () => Promise.reject(new DeviceKeyError('cancelled')) };
      const s = setup({ authenticator: cancelled });
      await s.lock.enable('1357');
      await s.lock.addDeviceKey();
      const lock = s.reopen();
      await expect(lock.unlockWithDeviceKey()).rejects.toMatchObject({ reason: 'cancelled' });
      expect(lock.state).toMatchObject({ locked: true, failures: 0 });
    });

    it('reads DER signatures with and without leading zeros', () => {
      const raw = new Uint8Array(64);
      raw[0] = 0x80;
      raw[31] = 7;
      raw[33] = 0x12;
      raw[63] = 9;
      expect(derToRaw(rawToDer(raw))).toEqual(raw);
      expect(() => derToRaw(Uint8Array.from([0x31, 0]))).toThrow(DeviceKeyError);
    });
  });
});

describe('texts', () => {
  it('says what a refused PIN means and how long to wait', () => {
    expect(pinResultText({ kind: 'ok' }, T0)).toBeNull();
    expect(pinResultText({ kind: 'wrong', left: 9, waitUntil: null }, T0)).toBe(
      'Wrong PIN. 9 tries left before every account on this device is signed out.',
    );
    expect(pinResultText({ kind: 'wrong', left: 1, waitUntil: T0 + 1 }, T0)).toContain('1 try left');
    expect(pinResultText({ kind: 'wait', until: T0 + 30_000 }, T0)).toBe('Too many wrong PINs. Try again in 30 s.');
    expect(waitText(T0 + 125_000, T0)).toBe('Too many wrong PINs. Try again in 3 min.');
    expect(waitText(T0, T0)).toBe('Too many wrong PINs. Try again in 1 s.');
    expect(pinResultText({ kind: 'erased' }, T0)).toContain('signed out');
    expect(deviceKeyErrorText(new DeviceKeyError('cancelled'))).toBe('Cancelled. Try again or use your PIN.');
    expect(deviceKeyErrorText(new DeviceKeyError('invalid'))).toContain('could not confirm');
    expect(deviceKeyErrorText(new Error('x'))).toContain('not available');
    expect(relockLabel(0)).toBe('As soon as it leaves the screen');
    expect(relockLabel(60_000)).toBe('After 1 minute in the background');
    expect(relockLabel(15 * 60_000)).toBe('After 15 minutes in the background');
  });

  it('checks a new PIN and its repeat', () => {
    expect(newPinProblem('12', '12')).toBe('The PIN needs 4 to 8 digits.');
    expect(newPinProblem('1234', '1235')).toBe('The two PINs are not the same.');
    expect(newPinProblem('1234', '1234')).toBeNull();
  });
});

describe('lease UI (§8.5)', () => {
  const state = (lastSyncAt: number, locked = false) => ({
    lastSyncAt: new Date(lastSyncAt).toISOString(),
    expiresAt: new Date(lastSyncAt + LEASE_MS).toISOString(),
    locked,
  });
  const DAY = 24 * 60 * 60 * 1000;

  it('warns in the last 3 days only, never for a locked or unknown lease', () => {
    expect(leaseWarning(null, T0)).toBeNull();
    expect(leaseWarning(state(T0 - 10 * DAY), T0)).toBeNull();
    expect(leaseWarning(state(T0 - 11 * DAY), T0)).toEqual({ days: 11, expiresAt: new Date(T0 + 3 * DAY) });
    expect(leaseWarning(state(T0 - 13.5 * DAY), T0)).toMatchObject({ days: 13 });
    expect(leaseWarning(state(T0 - 15 * DAY, true), T0)).toBeNull();
    expect(leaseWarningText(12, new Date(T0))).toMatch(/^Not synced for 12 days\. Connect to the internet by .+, or this account’s data on this device will be removed until it syncs again\.$/);
    expect(leaseWarningText(1, new Date(T0))).toContain('Not synced for 1 day.');
  });

  it('describes each account’s lease', () => {
    expect(leaseText('a@x.test', null)).toBe('a@x.test: not synced on this device yet.');
    expect(leaseText('a@x.test', state(T0, true))).toContain('removed from this device after 14 days without a sync');
    expect(leaseText('a@x.test', state(T0))).toMatch(/^a@x\.test: last synced .+\. If it has not synced again by .+, its data/);
  });
});

describe('browser storage (§8.5, §0.2)', () => {
  it('reads persistence and usage, and asks once', async () => {
    const persist = vi.fn(async () => true);
    expect(await storageStatus({ persisted: async () => false, persist, estimate: async () => ({ usage: 5_000_000, quota: 1e9 }) })).toEqual({
      persisted: false,
      canAsk: true,
      usage: 5_000_000,
      quota: 1e9,
    });
    expect(await storageStatus({ persisted: async () => true, persist })).toMatchObject({ persisted: true, canAsk: false, usage: null });
    expect(await storageStatus({})).toEqual({ persisted: null, canAsk: false, usage: null, quota: null });
    expect(await storageStatus({ persisted: () => Promise.reject(new Error('x')) })).toMatchObject({ persisted: null });
    expect(await requestPersistence({ persist })).toBe(true);
    expect(await requestPersistence({})).toBe(false);
    expect(await requestPersistence({ persist: () => Promise.reject(new Error('x')) })).toBe(false);
  });

  it('formats sizes and says what the browser promised', () => {
    expect(formatBytes(10)).toBe('1 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3.0 GB');
    const base = { canAsk: false, usage: null, quota: null };
    expect(persistenceText({ ...base, persisted: true })).toContain('agreed to keep');
    expect(persistenceText({ ...base, persisted: false })).toContain('may clear');
    expect(persistenceText({ ...base, persisted: null })).toContain('does not say');
  });
});

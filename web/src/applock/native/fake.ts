import { toBase64Url } from '../pin';
import type { BiometricErrorCode, BiometricPlugin, BiometricStatus } from './plugin';

export interface FakeBiometric extends BiometricPlugin {
  /** What the phone reports it can do. */
  state: BiometricStatus;
  /** How the next prompt ends; `ok` signs, the rest reject like the plugin does. */
  answer: 'ok' | BiometricErrorCode;
  /** Signs with a key the app never registered, as a stolen or swapped key would. */
  imposter: boolean;
  keys: string[];
  prompts: number;
}

export interface FakeBiometricOptions {
  state?: BiometricStatus;
  answer?: 'ok' | BiometricErrorCode;
  imposter?: boolean;
  /** Answers `enrol` with a payload the real plugin would never send, to prove it is checked. */
  broken?: boolean;
}

class BridgeError extends Error {
  constructor(readonly code: BiometricErrorCode) {
    super(code);
  }
}

async function keyPair() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  return { pair, spki: toBase64Url(await crypto.subtle.exportKey('spki', pair.publicKey)) };
}

/**
 * The `SambandhBiometric` plugin without a phone: real P-256 keys, so the signature the app
 * checks is a real one, and the Capacitor bridge's JSON crossing and rejections are kept.
 */
export async function fakeBiometric(options: FakeBiometricOptions = {}): Promise<FakeBiometric> {
  const held = new Map<string, CryptoKey>();
  const other = await keyPair();
  let made = 0;
  const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const fake: FakeBiometric = {
    state: options.state ?? 'available',
    answer: options.answer ?? 'ok',
    imposter: options.imposter ?? false,
    keys: [],
    prompts: 0,
    status: () => Promise.resolve({ status: fake.state }),
    enrol: async () => {
      if (fake.state !== 'available') throw new BridgeError('unavailable');
      const { pair, spki } = await keyPair();
      const id = `sambandh.lock.${(made += 1)}`;
      held.set(id, pair.privateKey);
      fake.keys.push(id);
      return json(options.broken ? ({ id, publicKey: spki, alg: 'ES256' } as unknown as { id: string; publicKey: string; alg: number }) : { id, publicKey: spki, alg: -7 });
    },
    sign: async ({ id, challenge }) => {
      const parsed = json({ id, challenge });
      const key = held.get(parsed.id);
      if (!key) throw new BridgeError('invalidated');
      fake.prompts += 1;
      if (fake.answer !== 'ok') throw new BridgeError(fake.answer);
      const bytes = Uint8Array.from(atob(parsed.challenge.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const raw = new Uint8Array(
        await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, fake.imposter ? other.pair.privateKey : key, bytes),
      );
      return json({ signature: toBase64Url(der(raw)) });
    },
    remove: ({ id }) => {
      held.delete(json({ id }).id);
      fake.keys = fake.keys.filter((k) => k !== id);
      return Promise.resolve();
    },
  };
  return fake;
}

/** r‖s to the DER `SEQUENCE { INTEGER r, INTEGER s }` the keystore produces. */
function der(raw: Uint8Array): Uint8Array {
  const part = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.subarray(i);
    return v[0]! & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
  };
  const body = [...part(raw.subarray(0, 32)), ...part(raw.subarray(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
}

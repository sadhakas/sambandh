import type { DeviceContactRecord, DeviceContactsPlugin, DevicePermission, WirePermission } from './plugin';

export interface FakeDeviceContacts extends DeviceContactsPlugin {
  permission: WirePermission;
  /** What the system dialog answers the next time the permission is asked for. */
  answer: DevicePermission;
  contacts: DeviceContactRecord[];
  requests: number;
  reads: number;
}

export interface FakeDeviceContactsOptions {
  permission?: WirePermission;
  answer?: DevicePermission;
  contacts?: readonly DeviceContactRecord[];
  /** Answers `read` with a payload the bridge should never send, to prove it is checked. */
  broken?: boolean;
}

/**
 * The `SambandhContacts` plugin without a phone: the Capacitor bridge is JSON, so everything
 * it hands over is round-tripped, and a call that the real plugin rejects rejects here too.
 */
export function fakeDeviceContacts(options: FakeDeviceContactsOptions = {}): FakeDeviceContacts {
  const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const fake: FakeDeviceContacts = {
    permission: options.permission ?? 'prompt',
    answer: options.answer ?? 'granted',
    contacts: json([...(options.contacts ?? [])]),
    requests: 0,
    reads: 0,
    checkPermission: () => Promise.resolve({ contacts: fake.permission }),
    requestPermission: () => {
      fake.requests += 1;
      if (fake.permission !== 'granted') fake.permission = fake.answer;
      return Promise.resolve({ contacts: fake.permission });
    },
    read: () => {
      if (fake.permission !== 'granted') return Promise.reject(new Error('Permission to read contacts was not granted'));
      fake.reads += 1;
      return Promise.resolve(options.broken ? ({ contacts: 'all of them' } as unknown as { contacts: DeviceContactRecord[] }) : json({ contacts: fake.contacts }));
    },
  };
  return fake;
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { preparePicked, type ImportSchema, type MatchIndex } from '@/bulk';
import {
  DevicePersonalLayer,
  chosenDeviceContacts,
  deviceAddressBook,
  deviceContactLine,
  fakeDeviceContacts,
  searchDeviceContacts,
  type DeviceContact,
  type DeviceContactRecord,
} from '@/device';

const capacitor = vi.hoisted(() => ({ native: false, registered: [] as string[] }));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => capacitor.native },
  registerPlugin: (name: string) => {
    capacitor.registered.push(name);
    return {};
  },
}));

const SCHEMA: ImportSchema = { fields: [], levels: [], country: 'IN' };

const RECORDS: DeviceContactRecord[] = [
  {
    id: 'd2',
    name: '  Ravi Kumar  ',
    phones: [' 98450 80002 ', '+91 98450 80002', '98450 80002', '  '],
    emails: ['Ravi@Example.test', 'ravi@example.test'],
    addresses: ['12 MG Road, Pune', ''],
  },
  { id: 'd1', name: 'Asha Rao', phones: ['098450 80001'], emails: [], addresses: [] },
  { id: 'd3', name: '', phones: ['98450 80003'], emails: [], addresses: [] },
];

describe('the device address book (§5.1)', () => {
  it('asks for the permission only when it is asked for, never on reading its state', async () => {
    const plugin = fakeDeviceContacts({ contacts: RECORDS });
    const book = deviceAddressBook(plugin);
    expect(await book.permission()).toBe('prompt');
    expect(plugin.requests).toBe(0);
    expect(await book.request()).toBe('granted');
    expect(plugin.requests).toBe(1);
    expect(await book.permission()).toBe('granted');
    expect(plugin.requests).toBe(1);
  });

  it('reports a rationale prompt as a prompt and a refusal as denied', async () => {
    const plugin = fakeDeviceContacts({ permission: 'prompt-with-rationale', answer: 'denied' });
    const book = deviceAddressBook(plugin);
    expect(await book.permission()).toBe('prompt');
    expect(await book.request()).toBe('denied');
    expect(await book.permission()).toBe('denied');
  });

  it('refuses to read without the permission, saying so plainly', async () => {
    const book = deviceAddressBook(fakeDeviceContacts({ permission: 'denied', contacts: RECORDS }));
    await expect(book.read()).rejects.toThrow('Sambandh may not read the contacts on this phone.');
  });

  it('reads every contact once the permission is granted, tidied and in name order', async () => {
    const plugin = fakeDeviceContacts({ permission: 'granted', contacts: RECORDS });
    const list = await deviceAddressBook(plugin).read();
    expect(plugin.reads).toBe(1);
    expect(list).toEqual<DeviceContact[]>([
      { id: 'd3', name: '', phones: ['98450 80003'], emails: [], address: '' },
      { id: 'd1', name: 'Asha Rao', phones: ['098450 80001'], emails: [], address: '' },
      {
        id: 'd2',
        name: 'Ravi Kumar',
        phones: ['98450 80002', '+91 98450 80002'],
        emails: ['Ravi@Example.test'],
        address: '12 MG Road, Pune',
      },
    ]);
  });

  it('only lets JSON cross the bridge', async () => {
    const plugin = fakeDeviceContacts({ permission: 'granted', contacts: RECORDS });
    const book = deviceAddressBook(plugin);
    const first = await book.read();
    plugin.contacts[1]!.name = 'Asha Rao (renamed on the phone)';
    const second = await book.read();
    expect(plugin.contacts[1]).not.toBe(RECORDS[1]);
    expect(first[1]?.name).toBe('Asha Rao');
    expect(second.map((c) => c.name)).toEqual(['', 'Asha Rao (renamed on the phone)', 'Ravi Kumar']);
  });

  it('refuses a payload that is not a list of contacts', async () => {
    const book = deviceAddressBook(fakeDeviceContacts({ permission: 'granted', contacts: RECORDS, broken: true }));
    await expect(book.read()).rejects.toThrow('The contacts on this phone could not be read.');
  });
});

describe('choosing contacts to import (§5.1)', () => {
  const list: DeviceContact[] = [
    { id: 'd1', name: 'Asha Rao', phones: ['098450 80001'], emails: ['asha@example.test'], address: '' },
    { id: 'd2', name: 'Ravi Kumar', phones: ['98450 80002'], emails: [], address: '12 MG Road, Pune' },
    { id: 'd3', name: '', phones: ['98450 80003'], emails: [], address: '' },
  ];

  it('searches the name, the digits of a number and the email', () => {
    expect(searchDeviceContacts(list, '  ').map((c) => c.id)).toEqual(['d1', 'd2', 'd3']);
    expect(searchDeviceContacts(list, 'ravi').map((c) => c.id)).toEqual(['d2']);
    expect(searchDeviceContacts(list, '98450 80001').map((c) => c.id)).toEqual(['d1']);
    expect(searchDeviceContacts(list, '8000').map((c) => c.id)).toEqual(['d1', 'd2', 'd3']);
    expect(searchDeviceContacts(list, 'EXAMPLE.TEST').map((c) => c.id)).toEqual(['d1']);
    expect(searchDeviceContacts(list, 'nobody')).toEqual([]);
  });

  it('shows a number or an email under the name so two people of one name are told apart', () => {
    expect(deviceContactLine(list[0]!)).toBe('098450 80001 · asha@example.test');
    expect(deviceContactLine(list[2]!)).toBe('98450 80003');
    expect(deviceContactLine({ id: 'd4', name: 'Empty', phones: [], emails: [], address: '' })).toBe('');
  });

  it('hands the chosen contacts to the import preview in the order they are listed', () => {
    const picked = chosenDeviceContacts(list, new Set(['d3', 'd1']));
    expect(picked).toEqual([
      { name: ['Asha Rao'], tel: ['098450 80001'], email: ['asha@example.test'], address: [] },
      { name: [''], tel: ['98450 80003'], email: [], address: [] },
    ]);
    const index: MatchIndex = new Map([['+919845080001', { contactId: 'c-asha', name: 'Asha Rao' }]]);
    const preview = preparePicked(picked, SCHEMA, index);
    expect(preview.rows.map((r) => [r.row, r.values.fullName, r.match?.kind ?? null, r.problems])).toEqual([
      [1, 'Asha Rao', 'existing', []],
      [2, '', null, ['The name is missing']],
    ]);
  });

  it('keeps the address so the import carries it, like the Contact Picker', () => {
    const [picked] = chosenDeviceContacts(list, new Set(['d2']));
    const preview = preparePicked([picked!], SCHEMA, new Map());
    expect(preview.rows[0]?.values.address).toBe('12 MG Road, Pune');
  });
});

describe('the device contacts personal layer (§5.2)', () => {
  it('is empty in the PWA, where there is no address book', async () => {
    const layer = new DevicePersonalLayer(null);
    expect(await layer.load()).toBe(false);
    expect(layer.loaded).toBe(false);
    expect(layer.hint('98450 80001', 'IN')).toBe(null);
  });

  it('never asks for the permission itself: §5.1 asks for it at import only', async () => {
    const plugin = fakeDeviceContacts({ contacts: RECORDS });
    const layer = new DevicePersonalLayer(deviceAddressBook(plugin));
    expect(await layer.load()).toBe(false);
    expect(plugin.requests).toBe(0);
    expect(plugin.reads).toBe(0);
    expect(layer.hint('98450 80001', 'IN')).toBe(null);
  });

  it('names a number the phone knows, normalised the way the server does', async () => {
    const plugin = fakeDeviceContacts({ permission: 'granted', contacts: RECORDS });
    const layer = new DevicePersonalLayer(deviceAddressBook(plugin));
    expect(await layer.load()).toBe(true);
    expect(layer.hint('+91 98450 80001', 'IN')).toBe('Asha Rao');
    expect(layer.hint('098450 80001', null)).toBe(null);
    expect(layer.hint('98450 80002', 'IN')).toBe('Ravi Kumar');
    expect(layer.hint('98450 80009', 'IN')).toBe(null);
    expect(layer.hint('98450 80003', 'IN')).toBe(null);
    expect(layer.hint('', 'IN')).toBe(null);
  });

  it('reads the phone once and keeps nothing but names and numbers', async () => {
    const plugin = fakeDeviceContacts({ permission: 'granted', contacts: RECORDS });
    const layer = new DevicePersonalLayer(deviceAddressBook(plugin));
    expect(await layer.load()).toBe(true);
    expect(await layer.load()).toBe(true);
    expect(plugin.reads).toBe(1);
    const kept = JSON.stringify([...layer.entries]);
    expect(kept).toContain('Ravi Kumar');
    expect(kept).not.toContain('Example.test');
    expect(kept).not.toContain('MG Road');
  });

  it('stays quiet when the phone cannot be read', async () => {
    const plugin = fakeDeviceContacts({ permission: 'granted', contacts: RECORDS, broken: true });
    const layer = new DevicePersonalLayer(deviceAddressBook(plugin));
    expect(await layer.load()).toBe(false);
    expect(layer.hint('98450 80002', 'IN')).toBe(null);
  });
});

describe('where "Add from phone" comes from (§0.2, §5.1)', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const picker = { getProperties: () => Promise.resolve(['name', 'tel']), select: () => Promise.resolve([]) };
  const env = (userAgent: string, contacts?: typeof picker) => ({
    navigator: { userAgent, platform: 'Linux armv81', maxTouchPoints: 5, ...(contacts ? { contacts } : {}) },
  });

  beforeEach(() => {
    capacitor.native = false;
    capacitor.registered.length = 0;
  });

  it('is the Contact Picker in the PWA and unchanged on iPhone', async () => {
    const { phoneImportMode } = await import('@/device');
    expect(phoneImportMode(env(ANDROID, picker))).toBe('picker');
    expect(phoneImportMode(env(ANDROID))).toBe('unsupported');
    expect(phoneImportMode(env(IPHONE, picker))).toBe('ios');
    expect(capacitor.registered).toEqual([]);
  });

  it('has no address book to read in the PWA, so the personal layer stays off', async () => {
    const { appAddressBook, appPersonalLayer } = await import('@/device');
    expect(appAddressBook()).toBe(null);
    expect(await appPersonalLayer().load()).toBe(false);
    expect(capacitor.registered).toEqual([]);
  });

  it('is the phone’s own address book inside the Android app, whatever the web engine offers', async () => {
    capacitor.native = true;
    const { DEVICE_CONTACTS_PLUGIN, appAddressBook, phoneImportMode } = await import('@/device');
    expect(phoneImportMode(env(IPHONE, picker))).toBe('native');
    expect(phoneImportMode(env(ANDROID))).toBe('native');
    expect(appAddressBook()).not.toBe(null);
    expect(capacitor.registered).toEqual([DEVICE_CONTACTS_PLUGIN]);
  });
});

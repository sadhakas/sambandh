import { describe, expect, it, vi } from 'vitest';
import {
  contactPickerSupport,
  pickPhoneContacts,
  planImport,
  preparePicked,
  type ImportSchema,
  type MatchIndex,
  type PickedContact,
  type PickerEnv,
} from '@/bulk';

const SCHEMA: ImportSchema = { fields: [], levels: [], country: 'IN' };
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

function manager(picked: PickedContact[] | Error, props = ['name', 'email', 'tel', 'address', 'icon']) {
  return {
    getProperties: vi.fn(() => Promise.resolve(props)),
    select: vi.fn(() => (picked instanceof Error ? Promise.reject(picked) : Promise.resolve(picked))),
  };
}

function env(userAgent: string, contacts?: ReturnType<typeof manager>, extra: Partial<PickerEnv['navigator']> = {}): PickerEnv {
  return { navigator: { userAgent, platform: 'Linux armv81', maxTouchPoints: 5, ...(contacts ? { contacts } : {}), ...extra } };
}

describe('contact picker support (§0.2, §5.1)', () => {
  it('is available where the browser has the Contact Picker', () => {
    expect(contactPickerSupport(env(ANDROID, manager([])))).toBe('available');
  });

  it('is not offered on iPhone or iPad, even with the picker switched on, nor without the picker', () => {
    expect(contactPickerSupport(env(IPHONE, manager([])))).toBe('ios');
    expect(contactPickerSupport(env(IPHONE))).toBe('ios');
    expect(contactPickerSupport(env(IPAD_AS_MAC, manager([]), { platform: 'MacIntel', maxTouchPoints: 5 }))).toBe('ios');
    expect(contactPickerSupport(env(IPAD_AS_MAC, undefined, { platform: 'MacIntel', maxTouchPoints: 0 }))).toBe('unsupported');
    expect(contactPickerSupport(env(ANDROID))).toBe('unsupported');
  });

  it('is not offered in Brave or Samsung Internet, which have the API but never open the picker', () => {
    expect(contactPickerSupport(env(ANDROID, manager([]), { brave: { isBrave: () => Promise.resolve(true) } }))).toBe(
      'unsupported',
    );
    const samsung = ANDROID.replace('Chrome/129.0 Mobile', 'SamsungBrowser/27.0 Chrome/125.0 Mobile');
    expect(contactPickerSupport(env(samsung, manager([])))).toBe('unsupported');
  });
});

describe('picking', () => {
  it('asks for several contacts with the properties the picker offers, never the photo', async () => {
    const m = manager([{ name: ['Asha'] }], ['name', 'tel']);
    expect(await pickPhoneContacts(env(ANDROID, m))).toEqual([{ name: ['Asha'] }]);
    expect(m.select).toHaveBeenCalledWith(['name', 'tel'], { multiple: true });
    const all = manager([]);
    await pickPhoneContacts(env(ANDROID, all));
    expect(all.select).toHaveBeenCalledWith(['name', 'tel', 'email', 'address'], { multiple: true });
  });

  it('returns nothing when the picker is closed and fails plainly when it cannot open', async () => {
    expect(await pickPhoneContacts(env(ANDROID, manager([])))).toEqual([]);
    await expect(pickPhoneContacts(env(ANDROID, manager(new DOMException('busy', 'InvalidStateError'))))).rejects.toThrow(
      'Your phone’s contacts could not be opened. Try again, or use Chrome on Android or the Sambandh app.',
    );
    await expect(pickPhoneContacts(env(IPHONE, manager([])))).rejects.toThrow('This browser cannot open your phone’s contacts.');
  });
});

describe('picked contacts as import rows', () => {
  const index: MatchIndex = new Map([['+919845080001', { contactId: 'c-asha', name: 'Asha Rao' }]]);

  it('reads names, phones, emails and addresses with problems and likely duplicates, numbered in pick order', () => {
    const picked: PickedContact[] = [
      {
        name: ['  Ravi Kumar ', 'Ravi'],
        tel: ['98450 80002', '+91 98450 80002', '98450 80002', ' '],
        email: ['Ravi@Example.test', 'ravi@example.test'],
        address: [{ addressLine: ['12 MG Road', ''], city: 'Pune', region: 'MH', postalCode: '411001', country: 'IN' }],
      },
      { name: ['Asha Again'], tel: ['098450 80001'] },
      { name: [], tel: ['98450 80003'] },
      { name: ['Mira'], tel: ['12'], email: ['mira@'] },
      { name: ['Ravi Again'], email: ['RAVI@example.test'] },
      {},
    ];
    const preview = preparePicked(picked, SCHEMA, index);
    expect(preview.rows.map((r) => r.row)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(preview.rows[0]!.values).toEqual({
      fullName: 'Ravi Kumar',
      address: '12 MG Road, Pune, MH, 411001, IN',
      sourceRef: null,
      phones: ['98450 80002', '+91 98450 80002'],
      emails: ['Ravi@Example.test'],
      tags: [],
      levelId: null,
      fields: [],
    });
    expect(preview.rows[0]!.match).toBeNull();
    expect(preview.rows[1]!.match).toEqual({ kind: 'existing', contactId: 'c-asha', name: 'Asha Rao' });
    expect(preview.rows[2]!.problems).toEqual(['The name is missing']);
    expect(preview.rows[3]!.problems).toEqual(['“12” is not a phone number', '“mira@” is not an email address']);
    expect(preview.rows[4]!.match).toEqual({ kind: 'file', row: 1 });
    expect(preview.rows[5]!.problems).toEqual(['The name is missing']);
    expect(preview).toMatchObject({ ready: 3, withProblems: 3, matches: 2 });
  });

  it('plans the ready contacts with client ids and their pick numbers', () => {
    const preview = preparePicked([{ name: ['A'], tel: ['111'] }, {}, { name: ['B'] }], SCHEMA, new Map());
    const plan = planImport(preview.rows, 'pool-1', true);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]!.fileRows).toEqual([1, 3]);
    expect(plan.batches[0]!.rows.map((r) => r.full_name)).toEqual(['A', 'B']);
    expect(plan.batches[0]!.rows[0]!.phones).toEqual([{ id: expect.any(String), value: '111', label: '' }]);
  });
});

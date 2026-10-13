import type { DeviceContactsPlugin, DevicePermission, WirePermission } from './plugin';

/** One contact of the phone, tidied: the shape the screens and the personal layer read. */
export interface DeviceContact {
  id: string;
  /** Empty when the phone has no name for it; such a contact cannot be imported (§5.1). */
  name: string;
  phones: string[];
  emails: string[];
  address: string;
}

export interface DeviceAddressBook {
  /** What the system says now. Never prompts. */
  permission(): Promise<DevicePermission>;
  /** §5.1: the only place `READ_CONTACTS` is asked for, when the user starts an import. */
  request(): Promise<DevicePermission>;
  /** Every contact on the phone, in name order. Rejects when the permission is not granted. */
  read(): Promise<DeviceContact[]>;
}

const DENIED = 'Sambandh may not read the contacts on this phone.';
const BROKEN = 'The contacts on this phone could not be read.';

const state = (wire: WirePermission): DevicePermission => (wire === 'prompt-with-rationale' ? 'prompt' : wire);

const texts = (values: unknown): string[] => {
  if (!Array.isArray(values)) throw new Error(BROKEN);
  const out: string[] = [];
  for (const v of values) {
    if (typeof v !== 'string') throw new Error(BROKEN);
    const trimmed = v.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
};

/** Repeats differing only in case are one address (the phone often holds both). */
const emails = (values: unknown): string[] => {
  const seen = new Set<string>();
  return texts(values).filter((e) => {
    const key = e.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

function contact(record: unknown): DeviceContact {
  if (typeof record !== 'object' || record === null) throw new Error(BROKEN);
  const r = record as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id === '' || typeof r.name !== 'string') throw new Error(BROKEN);
  return {
    id: r.id,
    name: r.name.trim(),
    phones: texts(r.phones),
    emails: emails(r.emails),
    address: texts(r.addresses)[0] ?? '',
  };
}

/** Name order, the way the phone's own list reads; unnamed contacts first so they are seen. */
const byName = (a: DeviceContact, b: DeviceContact) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);

export function deviceAddressBook(plugin: DeviceContactsPlugin): DeviceAddressBook {
  const permission = async () => state((await plugin.checkPermission()).contacts);
  return {
    permission,
    request: async () => state((await plugin.requestPermission()).contacts),
    async read() {
      if ((await permission()) !== 'granted') throw new Error(DENIED);
      const answer: unknown = await plugin.read();
      const list = (answer as { contacts?: unknown } | null)?.contacts;
      if (!Array.isArray(list)) throw new Error(BROKEN);
      return list.map(contact).sort(byName);
    },
  };
}

import { prefixedKv, type KvStore } from '@/auth/kv';
import { accountKvPrefix } from '@/auth/registry';

/** What each contact row shows (§3.6), chosen per account and org on this device. */
export interface ListView {
  /** The initials circle at the start of the row. */
  photo: boolean;
  /** The about line, or the first phone when there is none. */
  about: boolean;
  level: boolean;
  lastContacted: boolean;
  /** The latest note's text. */
  lastNote: boolean;
  assignee: boolean;
  tags: boolean;
  /** Custom fields, in the order they were turned on. */
  fields: string[];
}

export const DEFAULT_LIST_VIEW: ListView = {
  photo: true,
  about: true,
  level: true,
  lastContacted: true,
  lastNote: false,
  assignee: false,
  tags: false,
  fields: [],
};

const key = (orgId: string) => `listView.${orgId}`;

export function readListView(store: KvStore, accountId: string, orgId: string): ListView {
  const raw = prefixedKv(store, accountKvPrefix(accountId)).getItem(key(orgId));
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object') return DEFAULT_LIST_VIEW;
    const o = v as Record<string, unknown>;
    const flag = (k: keyof Omit<ListView, 'fields'>) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_LIST_VIEW[k]);
    return {
      photo: flag('photo'),
      about: flag('about'),
      level: flag('level'),
      lastContacted: flag('lastContacted'),
      lastNote: flag('lastNote'),
      assignee: flag('assignee'),
      tags: flag('tags'),
      fields: Array.isArray(o.fields) ? o.fields.filter((x): x is string => typeof x === 'string') : [],
    };
  } catch {
    return DEFAULT_LIST_VIEW;
  }
}

export function writeListView(store: KvStore, accountId: string, orgId: string, view: ListView): void {
  prefixedKv(store, accountKvPrefix(accountId)).setItem(key(orgId), JSON.stringify(view));
}

/** Contact list filters (§3.6). All set filters must hold; the pool comes from the current scope. */
export interface ContactFilter {
  text: string;
  /** A level id, or `none` for contacts without a level. */
  level: string | null;
  tag: string | null;
  /** A boolean field that must be on (§4.4: booleans are flags). */
  flag: string | null;
  /** Has a value in any live field of this group (§3.6). */
  group: string | null;
  field: { id: string; value: string } | null;
  /** Only contacts assigned to this account (§3.6). */
  mine: boolean;
}

export const NO_LEVEL = 'none';

export const EMPTY_FILTER: ContactFilter = { text: '', level: null, tag: null, flag: null, group: null, field: null, mine: false };

type Key = 'q' | 'level' | 'tag' | 'flag' | 'group' | 'field' | 'value' | 'mine';

/** Filters live in the address so going back from a contact restores the list. */
export function filterFromParams(params: URLSearchParams): ContactFilter {
  const get = (k: Key) => params.get(k) || null;
  const fieldId = get('field');
  return {
    text: params.get('q') ?? '',
    level: get('level'),
    tag: get('tag'),
    flag: get('flag'),
    group: get('group'),
    field: fieldId ? { id: fieldId, value: params.get('value') ?? '' } : null,
    mine: params.get('mine') === '1',
  };
}

export function filterToParams(f: ContactFilter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.text) p.set('q', f.text);
  if (f.level) p.set('level', f.level);
  if (f.tag) p.set('tag', f.tag);
  if (f.flag) p.set('flag', f.flag);
  if (f.group) p.set('group', f.group);
  if (f.mine) p.set('mine', '1');
  if (f.field) {
    p.set('field', f.field.id);
    if (f.field.value) p.set('value', f.field.value);
  }
  return p;
}

/** Number of filters set besides the search text. */
export function activeFilterCount(f: ContactFilter): number {
  return [f.level, f.tag, f.flag, f.group, f.field].filter(Boolean).length;
}

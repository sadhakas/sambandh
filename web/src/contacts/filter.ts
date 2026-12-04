/**
 * Contact list filters (§3.6). Each filter holds a list: a contact matches a filter when it
 * matches any of its values, and must match every filter that is set. The pool comes from the
 * current scope.
 */
export interface ContactFilter {
  text: string;
  /** Level ids; `none` stands for contacts without a level. */
  level: string[];
  tag: string[];
  /** Boolean fields, any of which is on (§4.4: booleans are flags). */
  flag: string[];
  /** Groups: a value in any live field of any of them (§3.6). */
  group: string[];
  /**
   * One field and the values it may hold: option ids for a choice field, `true` or `false` for
   * a flag, or a single text, number or date. No values: it has any value.
   */
  field: { id: string; values: string[] } | null;
  /** Only contacts assigned to this account (§3.6). */
  mine: boolean;
}

export const NO_LEVEL = 'none';

export const EMPTY_FILTER: ContactFilter = { text: '', level: [], tag: [], flag: [], group: [], field: null, mine: false };

type ListKey = 'level' | 'tag' | 'flag' | 'group';

/** Filters live in the address (a list as a repeated parameter) so going back from a contact restores the list. */
export function filterFromParams(params: URLSearchParams): ContactFilter {
  const all = (k: ListKey | 'value') => [...new Set(params.getAll(k).filter(Boolean))];
  const fieldId = params.get('field');
  return {
    text: params.get('q') ?? '',
    level: all('level'),
    tag: all('tag'),
    flag: all('flag'),
    group: all('group'),
    field: fieldId ? { id: fieldId, values: all('value') } : null,
    mine: params.get('mine') === '1',
  };
}

export function filterToParams(f: ContactFilter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.text) p.set('q', f.text);
  for (const k of ['level', 'tag', 'flag', 'group'] as const) for (const v of f[k]) p.append(k, v);
  if (f.mine) p.set('mine', '1');
  if (f.field) {
    p.set('field', f.field.id);
    for (const v of f.field.values) p.append('value', v);
  }
  return p;
}

/** Number of filters set besides the search text and Mine. */
export function activeFilterCount(f: ContactFilter): number {
  return [f.level, f.tag, f.flag, f.group].filter((l) => l.length > 0).length + (f.field ? 1 : 0);
}

/** A list with `value` added, or taken out if it was there. */
export function toggled(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

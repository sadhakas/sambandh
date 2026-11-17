import { fieldDateText } from './format';

/** Names the event texts need, read from the local db. */
export interface EventNames {
  /** "you", an email, or a placeholder for a user id. */
  person(userId: string): string;
  option(id: string): string | undefined;
  field(id: string): { name: string; type: string } | undefined;
  pool(id: string): string | undefined;
  locale?: string;
}

type Data = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** A stored field value as text: option labels for selects, Yes/No, "empty" for none. */
function valueText(v: unknown, select: boolean, names: EventNames): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return 'empty';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  const label = (s: string) => (select ? (names.option(s) ?? '(removed option)') : s);
  if (Array.isArray(v)) return strings(v).map(label).join(', ');
  if (typeof v === 'string') return label(v);
  return JSON.stringify(v);
}

function levelText(d: Data): string {
  const from = str(d.from_name);
  const to = str(d.to_name);
  if (to && from) return `Level changed from ${from} to ${to}`;
  if (to) return `Level set to ${to}`;
  return from ? `Level cleared (was ${from})` : 'Level cleared';
}

function fieldText(d: Data, names: EventNames): string {
  const id = str(d.field_id);
  const field = id ? names.field(id) : undefined;
  const name = field?.name ?? str(d.field_name) ?? 'A field';
  const select = field?.type === 'select' || field?.type === 'multi_select';
  return `${name}: ${valueText(d.old, select, names)} → ${valueText(d.new, select, names)}`;
}

function tagsText(d: Data): string {
  const parts = [];
  const added = strings(d.added);
  const removed = strings(d.removed);
  if (added.length) parts.push(`added ${added.join(', ')}`);
  if (removed.length) parts.push(`removed ${removed.join(', ')}`);
  return parts.join('; ') || 'tags unchanged';
}

const titled = (d: Data) => `Reminder "${str(d.title) ?? ''}"`;

/**
 * An automatic event as one line (§6.1). The database wrote it; names at the time of the event
 * are kept in its data, current names win where the row is still on the device.
 */
export function describeEvent(type: string | null, d: Data, bulk: boolean, names: EventNames): string {
  switch (type) {
    case 'level_changed':
      return bulk ? `Bulk level change: ${levelText(d)}` : levelText(d);
    case 'field_edited':
      return bulk ? `Bulk change: ${fieldText(d, names)}` : fieldText(d, names);
    case 'tags_changed':
      return bulk ? `Bulk tag change: ${tagsText(d)}` : `Tags ${tagsText(d)}`;
    case 'pool_added':
    case 'pool_removed': {
      const id = str(d.pool_id);
      const name = (id && names.pool(id)) ?? str(d.pool_name) ?? 'a pool';
      return type === 'pool_added' ? `Added to pool ${name}` : `Removed from pool ${name}`;
    }
    case 'assignee_changed': {
      const to = str(d.to_id);
      return to ? `Assigned to ${names.person(to)}` : 'Unassigned';
    }
    case 'archived':
      return 'Archived';
    case 'restored':
      return 'Restored';
    case 'imported':
      return 'Imported via CSV';
    case 'reminder_created': {
      const due = str(d.due_date);
      const to = str(d.assignee_id);
      return [`${titled(d)} created`, due && `due ${fieldDateText(due, names.locale)}`, to && `assigned to ${names.person(to)}`]
        .filter(Boolean)
        .join(', ');
    }
    case 'reminder_assigned': {
      const to = str(d.to_id);
      return to ? `${titled(d)} assigned to ${names.person(to)}` : `${titled(d)} returned to its owner`;
    }
    case 'reminder_completed':
      return `${titled(d)} done`;
    default:
      return 'Updated';
  }
}

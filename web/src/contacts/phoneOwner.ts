import type { LocalDbOps } from '@/db/local';
import { normalisePhone } from '@/phone';

export interface PhoneOwner {
  id: string;
  fullName: string;
  archived: boolean;
}

/**
 * The contact of this org that already holds a phone number (§3.1), other than `exceptId`; null
 * when the number is free or cannot be read. Only contacts on this device are seen: the database
 * refuses a number held by a contact this account cannot read.
 */
export async function findPhoneOwner(
  db: LocalDbOps,
  orgId: string,
  value: string,
  exceptId: string | null,
): Promise<PhoneOwner | null> {
  const [org] = await db.query<{ default_country: string | null }>('SELECT default_country FROM orgs WHERE id = ?', [orgId]);
  const normalised = normalisePhone(value, org?.default_country ?? null);
  if (!normalised) return null;
  const [row] = await db.query<{ id: string; full_name: string; archived: number }>(
    `SELECT c.id, c.full_name, c.archived FROM contact_phones p JOIN contacts c ON c.id = p.contact_id
     WHERE p.org_id = ? AND p.normalised = ? AND p.contact_id <> ? LIMIT 1`,
    [orgId, normalised, exceptId ?? ''],
  );
  return row ? { id: row.id, fullName: row.full_name, archived: row.archived === 1 } : null;
}

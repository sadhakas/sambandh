import type { LocalDbOps } from '@/db/local';

type Person = {
  user_id: string;
  email: string;
  full_name: string | null;
};

/** Full name, or the email of someone who has not set one. */
export const personName = (p: { email: string; full_name: string | null }): string => p.full_name?.trim() || p.email;

/**
 * Names people of an org the way the database knows them: "You", a member's full name (their
 * email until they have set one, §1.13), "<name> (former member)", or "Unknown member" for an
 * id not on this device.
 */
export async function memberNames(db: LocalDbOps, orgId: string, userId: string): Promise<(id: string) => string> {
  const [members, former] = await Promise.all([
    db.query<Person>('SELECT user_id, email, full_name FROM org_members WHERE org_id = ?', [orgId]),
    db.query<Person>('SELECT user_id, email, full_name FROM former_members WHERE org_id = ?', [orgId]),
  ]);
  const names = new Map<string, string>();
  for (const f of former) names.set(f.user_id, `${personName(f)} (former member)`);
  for (const m of members) if (personName(m)) names.set(m.user_id, personName(m));
  return (id) => (id === userId ? 'You' : (names.get(id) ?? 'Unknown member'));
}

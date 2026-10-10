import type { LocalDbOps } from '@/db/local';

/**
 * Names people of an org the way the database knows them: "You", a member's email,
 * "<email> (former member)", or "Unknown member" for an id not on this device.
 */
export async function memberNames(db: LocalDbOps, orgId: string, userId: string): Promise<(id: string) => string> {
  const [members, former] = await Promise.all([
    db.query<{ user_id: string; email: string }>('SELECT user_id, email FROM org_members WHERE org_id = ?', [orgId]),
    db.query<{ user_id: string; email: string }>('SELECT user_id, email FROM former_members WHERE org_id = ?', [orgId]),
  ]);
  const names = new Map<string, string>();
  for (const f of former) names.set(f.user_id, `${f.email} (former member)`);
  for (const m of members) if (m.email) names.set(m.user_id, m.email);
  return (id) => (id === userId ? 'You' : (names.get(id) ?? 'Unknown member'));
}

import type { LocalDbOps } from '@/db/local';
import { COUNTRY_CALLING_CODES } from '@/matching';
import type { OrgRoleName } from './invites';
import { isOrgAdmin } from './pools';

export interface OrgProfile {
  id: string;
  name: string;
  /** ISO code phones without a country code are read in (§3.8); null = only full international numbers match. */
  country: string | null;
  role: OrgRoleName | null;
  /** Org owners and admins set the default country; the server checks it too. */
  manage: boolean;
}

export async function loadOrgProfile(db: LocalDbOps, orgId: string, userId: string): Promise<OrgProfile | null> {
  const [row] = await db.query<{ name: string; country: string | null; role: OrgRoleName | null }>(
    `SELECT o.name, o.default_country AS country, m.role FROM orgs o
     LEFT JOIN org_members m ON m.org_id = o.id AND m.user_id = ?
     WHERE o.id = ?`,
    [userId, orgId],
  );
  if (!row) return null;
  return { id: orgId, name: row.name, country: row.country, role: row.role, manage: isOrgAdmin(row.role) };
}

export interface CountryChoice {
  iso: string;
  label: string;
}

/** The countries the server can normalise phones for, by name in `locale`, e.g. "India (+91)". */
export function countryChoices(locale?: string): CountryChoice[] {
  const names = new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'region' });
  const collator = new Intl.Collator(locale);
  return Object.entries(COUNTRY_CALLING_CODES)
    .map(([iso, c]) => ({ iso, label: `${names.of(iso) ?? iso} (+${c.calling_code})` }))
    .sort((a, b) => collator.compare(a.label, b.label));
}

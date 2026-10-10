import type { OrgEntry, PoolEntry } from './orgs';

/** What the account may do in the chosen org and pool. UX only: the database decides (§7.1). */
export interface ScopeAccess {
  /** Editor or admin of the chosen pool, or of any pool under "All pools" (§2.2). */
  canCreateContact: boolean;
  /** Holds roles, but only viewer ones in this scope. */
  viewOnly: boolean;
  /** Org member without any pool role, or an org without pools. */
  noPools: boolean;
  /** Org owner or admin (§2.4, §2.5). */
  orgAdmin: boolean;
}

export function scopeAccess(org: OrgEntry | null, pool: PoolEntry | null): ScopeAccess {
  if (!org) return { canCreateContact: false, viewOnly: false, noPools: false, orgAdmin: false };
  const roles = pool ? [pool.role] : org.pools.map((p) => p.role);
  const canCreateContact = roles.some((r) => r !== 'viewer');
  return {
    canCreateContact,
    viewOnly: roles.length > 0 && !canCreateContact,
    noPools: org.pools.length === 0,
    orgAdmin: org.role === 'owner' || org.role === 'admin',
  };
}

export type Blank = { kind: 'loading'; title: string } | { kind: 'empty'; title: string; hint: string };

export interface DownloadState {
  /** A sync is running and none has finished in this session yet. */
  downloading: boolean;
  offline: boolean;
  everSynced: boolean;
}

/** The account has no org on this device (yet). */
export function noOrgBlank({ downloading, offline, everSynced }: DownloadState): Blank {
  if (downloading) return { kind: 'loading', title: 'Downloading your data…' };
  if (offline && !everSynced) return { kind: 'empty', title: 'You are offline', hint: 'Connect to the internet to download your data.' };
  return {
    kind: 'empty',
    title: 'No organisation yet',
    hint: 'You are signed in but not a member of any organisation. An invite arrives by email.',
  };
}

/** Why an org-scoped screen has nothing to show for this account, or null when the roles are not the reason. */
export function noPoolsBlank(access: ScopeAccess): Blank | null {
  if (!access.noPools) return null;
  return access.orgAdmin
    ? {
        kind: 'empty',
        title: 'This organisation has no pools yet',
        hint: 'Contacts live in pools. Once a pool exists, its contacts show here.',
      }
    : { kind: 'empty', title: 'You are not in any pool yet', hint: 'An org admin can add you to a pool. Its contacts then show here.' };
}

export interface ListContext {
  /** A search or filter is on. */
  narrowed: boolean;
  downloading: boolean;
  poolChosen: boolean;
}

/** The empty contact list (§3.6), worded for the account's roles. */
export function contactsBlank(access: ScopeAccess, { narrowed, downloading, poolChosen }: ListContext): Blank {
  if (narrowed) return { kind: 'empty', title: 'No contacts match', hint: 'Try other words or clear the filters.' };
  if (downloading) return { kind: 'loading', title: 'Downloading contacts…' };
  const noPools = noPoolsBlank(access);
  if (noPools) return noPools;
  const title = poolChosen ? 'No contacts in this pool yet' : 'No contacts yet';
  if (access.canCreateContact) return { kind: 'empty', title, hint: 'Add the first one with Add contact.' };
  return {
    kind: 'empty',
    title,
    hint: poolChosen ? 'You can view this pool. Its editors and admins add contacts.' : 'You can view these pools. Their editors and admins add contacts.',
  };
}

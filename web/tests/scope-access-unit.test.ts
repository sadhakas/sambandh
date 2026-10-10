import { describe, expect, it } from 'vitest';
import { contactsBlank, noOrgBlank, scopeAccess, type OrgEntry, type PoolEntry, type PoolRoleName } from '@/runtime';

const poolOf = (name: string, role: PoolRoleName, implicit = false): PoolEntry => ({
  id: name,
  name,
  color: null,
  role,
  implicit,
  label: implicit ? `${role} (org)` : role,
});

const orgOf = (role: string | null, pools: PoolEntry[]): OrgEntry => ({ id: 'o', name: 'Seva', role, pools });

describe('scopeAccess', () => {
  it('lets an editor or admin of any pool add contacts under All pools', () => {
    const org = orgOf('member', [poolOf('A', 'viewer'), poolOf('B', 'editor')]);
    expect(scopeAccess(org, null)).toEqual({ canCreateContact: true, viewOnly: false, noPools: false, orgAdmin: false });
  });

  it('follows the chosen pool: a viewer pool is view only even when another pool is editable', () => {
    const viewer = poolOf('A', 'viewer');
    const org = orgOf('member', [viewer, poolOf('B', 'editor')]);
    expect(scopeAccess(org, viewer)).toMatchObject({ canCreateContact: false, viewOnly: true });
  });

  it('marks a viewer of every pool as view only', () => {
    const org = orgOf('member', [poolOf('A', 'viewer'), poolOf('B', 'viewer')]);
    expect(scopeAccess(org, null)).toMatchObject({ canCreateContact: false, viewOnly: true, noPools: false });
  });

  it('gives org owners and admins the implicit admin role everywhere (§2.5)', () => {
    const pools = [poolOf('A', 'admin', true)];
    expect(scopeAccess(orgOf('admin', pools), pools[0]!)).toMatchObject({ canCreateContact: true, viewOnly: false, orgAdmin: true });
    expect(scopeAccess(orgOf('owner', pools), null).orgAdmin).toBe(true);
  });

  it('a member without a pool role can do nothing with contacts', () => {
    expect(scopeAccess(orgOf('member', []), null)).toEqual({ canCreateContact: false, viewOnly: false, noPools: true, orgAdmin: false });
  });

  it('no org means no access', () => {
    expect(scopeAccess(null, null)).toEqual({ canCreateContact: false, viewOnly: false, noPools: false, orgAdmin: false });
  });
});

describe('empty states', () => {
  const editor = scopeAccess(orgOf('member', [poolOf('A', 'editor')]), null);
  const viewer = scopeAccess(orgOf('member', [poolOf('A', 'viewer')]), null);

  it('says what to do when there is no organisation, and waits for the first download', () => {
    expect(noOrgBlank({ downloading: true, offline: false, everSynced: false })).toEqual({
      kind: 'loading',
      title: 'Downloading your data…',
    });
    expect(noOrgBlank({ downloading: false, offline: true, everSynced: false })).toEqual({
      kind: 'empty',
      title: 'You are offline',
      hint: 'Connect to the internet to download your data.',
    });
    expect(noOrgBlank({ downloading: false, offline: false, everSynced: true })).toMatchObject({
      kind: 'empty',
      title: 'No organisation yet',
    });
  });

  it('a narrowed search says nothing matches, whatever the role', () => {
    expect(contactsBlank(viewer, { narrowed: true, downloading: false, poolChosen: false })).toEqual({
      kind: 'empty',
      title: 'No contacts match',
      hint: 'Try other words or clear the filters.',
    });
  });

  it('shows the download in progress rather than an empty list', () => {
    expect(contactsBlank(editor, { narrowed: false, downloading: true, poolChosen: false })).toEqual({
      kind: 'loading',
      title: 'Downloading contacts…',
    });
  });

  it('points editors at Add contact and tells viewers who adds contacts', () => {
    expect(contactsBlank(editor, { narrowed: false, downloading: false, poolChosen: false })).toEqual({
      kind: 'empty',
      title: 'No contacts yet',
      hint: 'Add the first one with Add contact.',
    });
    expect(contactsBlank(viewer, { narrowed: false, downloading: false, poolChosen: true })).toEqual({
      kind: 'empty',
      title: 'No contacts in this pool yet',
      hint: 'You can view this pool. Its editors and admins add contacts.',
    });
  });

  it('explains a member without pools, and an org without pools to its admins', () => {
    const member = scopeAccess(orgOf('member', []), null);
    expect(contactsBlank(member, { narrowed: false, downloading: false, poolChosen: false })).toEqual({
      kind: 'empty',
      title: 'You are not in any pool yet',
      hint: 'An org admin can add you to a pool. Its contacts then show here.',
    });
    const admin = scopeAccess(orgOf('owner', []), null);
    expect(contactsBlank(admin, { narrowed: false, downloading: false, poolChosen: false })).toEqual({
      kind: 'empty',
      title: 'This organisation has no pools yet',
      hint: 'Contacts live in pools. Once a pool exists, its contacts show here.',
    });
  });
});

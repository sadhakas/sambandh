import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES, describeMatrix, fixtures } from './helpers/fixtures';

const orgAReaders = {
  globalAdmin: false,
  owner: true,
  orgAdmin: true,
  member: true,
  poolViewer: true,
  poolEditor: true,
  poolAdmin: true,
  otherOrg: false,
  invited: false,
  removed: false,
  anon: false,
} as const;

describe('fixture set', () => {
  it('has all 11 roles seeded with distinct identities', async () => {
    const fx = await fixtures();
    expect(FIXTURE_NAMES).toHaveLength(11);
    const ids = Object.values(fx.users).map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describeMatrix('pools: read org A pool A1', orgAReaders, async (c, fx) => {
  const { data } = await c.from('pools').select('id').eq('id', fx.poolA1);
  return (data ?? []).length === 1;
});

describeMatrix('pools: read org A pool A2 (no explicit members)', orgAReaders, async (c, fx) => {
  const { data } = await c.from('pools').select('id').eq('id', fx.poolA2);
  return (data ?? []).length === 1;
});

describeMatrix(
  'pools: read org B pool B1',
  { ...orgAReaders, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false, poolAdmin: false, otherOrg: true },
  async (c, fx) => {
    const { data } = await c.from('pools').select('id').eq('id', fx.poolB1);
    return (data ?? []).length === 1;
  },
);

describeMatrix('pools: insert directly into org A', { ...orgAReaders, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false, poolAdmin: false }, async (c, fx) => {
  const { error } = await c.from('pools').insert({ org_id: fx.orgA, name: 'direct' });
  return error === null;
});

describeMatrix(
  'pools: update A1 name directly (writes only via RPC)',
  { ...orgAReaders, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false, poolAdmin: false },
  async (c, fx) => {
    const { data } = await c.from('pools').update({ name: 'hacked' }).eq('id', fx.poolA1).select('id');
    return (data ?? []).length === 1;
  },
);

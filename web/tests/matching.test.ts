import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import type { LocalDb } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import { migrateLocalSchema } from '@/db/schema';
import {
  COUNTRY_CALLING_CODES,
  type CallingCode,
  MatchMarks,
  findMatches,
  normalisePhone,
  searchAllOrgs,
  supabaseMarks,
  unifiedContact,
} from '@/matching';
import { createContact, MutationError } from '@/mutations';
import { PullEngine, PushEngine, SyncRunner, supabaseTransport } from '@/sync';

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}

interface Org {
  id: string;
  pools: string[];
  owner: SupabaseClient;
}

/** An org with a default country, `pools` pools and `alice` holding `role` in each (seeded with the service role). */
async function org(name: string, country: string | null, alice: TestUser, role: string, pools = 1): Promise<Org> {
  const admin = adminClient();
  const ownerUser = await createUser('match-owner');
  const id = (must(await admin.from('orgs').insert({ name, default_country: country }).select('id').single()).data as {
    id: string;
  }).id;
  must(
    await admin.from('org_members').insert([
      { org_id: id, user_id: ownerUser.id, role: 'owner' },
      { org_id: id, user_id: alice.id, role: 'member' },
    ]),
  );
  const rows = must(
    await admin
      .from('pools')
      .insert(Array.from({ length: pools }, (_, i) => ({ org_id: id, name: `${name} P${i + 1}` })))
      .select('id, name'),
  ).data as { id: string; name: string }[];
  const ids = rows.sort((a, b) => a.name.localeCompare(b.name)).map((r) => r.id);
  const owner = await clientFor(ownerUser);
  for (const p of ids) must(await owner.rpc('set_pool_member', { p_pool_id: p, p_user_id: alice.id, p_role: role }));
  return { id, pools: ids, owner };
}

async function contact(o: Org, pool: string, name: string, phones: string[] = [], emails: string[] = []) {
  const id = randomUUID();
  must(
    await o.owner.rpc('create_contact', {
      p_id: id,
      p_pool_id: pool,
      p_full_name: name,
      p_phones: phones.map((value) => ({ id: randomUUID(), value })),
      p_emails: emails.map((value) => ({ id: randomUUID(), value })),
    }),
  );
  return id;
}

let dbSeq = 0;
async function device(client: SupabaseClient, userId: string) {
  const db: LocalDb = await memoryDriver().open(`matching-${++dbSeq}`);
  await migrateLocalSchema(db);
  const transport = supabaseTransport(client, { clientVersion: '0.0.0' });
  const pull = new PullEngine({ db, transport });
  const runner = new SyncRunner(new PushEngine({ db, transport, backoffMs: () => 0 }), pull);
  const marks = new MatchMarks({ db, transport: supabaseMarks(client), pull: () => pull.pullMarks() });
  return { db, pull, runner, marks, ctx: { db, userId } };
}

const matchIds = async (db: LocalDb, id: string) => ((await findMatches(db, [id])).get(id) ?? []).map((m) => m.id).sort();

describe('normalisation parity with the server', () => {
  it('uses the same country table the server reads', async () => {
    const alice = await createUser('match-parity');
    const client = await clientFor(alice);
    const rows = must(await client.from('country_calling_codes').select('iso, name, calling_code, trunk_prefix, min_length, max_length')).data as ({ iso: string } & CallingCode)[];
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.fromEntries(rows.map(({ iso, ...c }) => [iso, c]))).toEqual(COUNTRY_CALLING_CODES);
  });

  it('normalises every phone exactly as the server stored it', async () => {
    const alice = await createUser('match-parity');
    const values = [
      '098450 12345', '98450-12345', '+91 98450 12345', '0091 (98450) 12345', '07700 900123', '+44 7700 900123',
      '12345', '+0123456789', '919845012345', '+91 (0) 98450 12346', '+44 (0)20 7946 0958', '00 91 98450 12347', ' 0 22 1234 5678 ', '1234567890123456', 'call me',
    ];
    for (const country of ['IN', 'GB', 'US', null]) {
      const o = await org(`Parity ${country}`, country, alice, 'viewer');
      const c = await contact(o, o.pools[0]!, 'Parity', values);
      const rows = must(
        await o.owner.from('contact_phones').select('value, normalised').eq('contact_id', c),
      ).data as { value: string; normalised: string | null }[];
      // A number is kept once per contact (§3.1): later spellings of the same number are dropped.
      const seen = new Set<string>();
      const kept = values.filter((v) => {
        const n = normalisePhone(v, country);
        if (n === null) return true;
        if (seen.has(n)) return false;
        seen.add(n);
        return true;
      });
      expect(rows.map((r) => r.value).sort()).toEqual([...kept].sort());
      for (const r of rows) expect([country, r.value, normalisePhone(r.value, country)]).toEqual([country, r.value, r.normalised]);
    }
  });
});

describe('matching against the real backend', () => {
  it('unifies across pools and orgs, honours marks, and searches all orgs', async () => {
    const alice = await createUser('match-alice');
    const india = await org('India', 'IN', alice, 'editor', 2);
    const uk = await org('UK', 'GB', alice, 'viewer');
    const [i1, i2] = india.pools as [string, string];
    // Within an org a number belongs to one contact (§3.1), so same-org matches come from emails.
    const a1 = await contact(india, i1, 'Asha Rao', ['098450 12345'], ['Asha@Example.com']);
    const a2 = await contact(india, i2, 'Asha R', [], ['asha@example.com']);
    const b1 = await contact(uk, uk.pools[0]!, 'A. Rao', ['0091 98450 12345']);
    const b2 = await contact(uk, uk.pools[0]!, 'Asha', [], ['asha@example.com']);
    const b3 = await contact(uk, uk.pools[0]!, 'Unrelated', ['07700 900123']);

    const d = await device(await clientFor(alice), alice.id);
    await d.runner.run();

    expect(await matchIds(d.db, a1)).toEqual([a2, b1, b2].sort());
    expect(await matchIds(d.db, a2)).toEqual([a1, b2].sort());
    expect(await matchIds(d.db, b3)).toEqual([]);

    const u = (await unifiedContact(d.db, a1, { poolId: i1 }))!;
    expect(u.matches.map((m) => m.contact.id).sort()).toEqual([a2, b1, b2].sort());
    expect(u.matches.find((m) => m.contact.id === b1)!.contact).toMatchObject({
      orgId: uk.id,
      orgName: 'UK',
      pools: [{ id: uk.pools[0], name: 'UK P1' }],
    });
    expect(u.phones.map((p) => [p.value, p.from?.id ?? null])).toEqual([['098450 12345', null]]);

    // The same number typed for a second contact of the org is refused before anything is written.
    await expect(createContact(d.ctx, { poolId: i1, fullName: 'Typed', phones: [{ value: '98450 12345' }] })).rejects.toEqual(
      new MutationError('duplicate_phone'),
    );
    // A new number is normalised on the device exactly as the server then stores it.
    const typed = await createContact(d.ctx, { poolId: i1, fullName: 'Typed', phones: [{ value: '98450 12399' }] });
    const local = await d.db.query<{ normalised: string }>('SELECT normalised FROM contact_phones WHERE contact_id = ?', [typed]);
    expect(local[0]!.normalised).toBe('+919845012399');
    await d.runner.run();
    const [row] = await d.db.query<{ normalised: string; country_code: string; national_number: string }>(
      'SELECT normalised, country_code, national_number FROM contact_phones WHERE contact_id = ?',
      [typed],
    );
    expect(row).toEqual({ normalised: '+919845012399', country_code: '91', national_number: '9845012399' });

    const hits = await searchAllOrgs(d.db, { text: 'asha' });
    const shown = hits.flatMap((h) => [h.contact.id, ...h.matches.map((m) => m.id)]);
    expect(new Set(shown).size).toBe(shown.length);
    expect(hits.find((h) => h.contact.id === a2 || h.matches.some((m) => m.id === a2))!.matches.length).toBeGreaterThan(0);

    // Marks go through the server and come back through the marks stream.
    const apart = await d.marks.notSamePerson(a1, b1);
    expect(await matchIds(d.db, a1)).toEqual([a2, b2].sort());
    const ignore = await d.marks.ignoreValue('asha@example.com');
    expect(await matchIds(d.db, a1)).toEqual([]);
    expect(await matchIds(d.db, a2)).toEqual([]);
    expect((await d.marks.ignored()).map((m) => m.value)).toEqual(['asha@example.com']);

    // Marks are per account but shared by its devices.
    const other = await device(await clientFor(alice), alice.id);
    await other.runner.run();
    expect(await matchIds(other.db, a2)).toEqual([]);

    await d.marks.clear(ignore);
    await d.marks.clear(apart);
    expect(await matchIds(d.db, a1)).toEqual([a2, b1, b2].sort());
  });

  it('refuses marks on contacts the user cannot read, and they never match', async () => {
    const alice = await createUser('match-alice');
    const india = await org('India', 'IN', alice, 'viewer', 2);
    const [i1, i2] = india.pools as [string, string];
    must(
      await india.owner.rpc('remove_pool_member', { p_pool_id: i2, p_user_id: alice.id }),
    );
    const mine = await contact(india, i1, 'Visible', [], ['shared@example.com']);
    const hidden = await contact(india, i2, 'Hidden', [], ['shared@example.com']);
    const d = await device(await clientFor(alice), alice.id);
    await d.runner.run();
    expect(await matchIds(d.db, mine)).toEqual([]);
    await expect(d.marks.notSamePerson(mine, hidden)).rejects.toEqual(new MutationError('not_found'));
    // The server refuses it too when the local precheck is bypassed.
    await expect(
      supabaseMarks(await clientFor(alice)).set({ id: randomUUID(), kind: 'not_same_person', contact_a: mine, contact_b: hidden }),
    ).rejects.toEqual(new MutationError('not_found'));
  });

  it('keeps two accounts on one device apart', async () => {
    const alice = await createUser('match-alice');
    const bob = await createUser('match-bob');
    const a = await org('Alice Org', 'IN', alice, 'viewer');
    const b = await org('Bob Org', 'IN', bob, 'viewer');
    const ca = await contact(a, a.pools[0]!, 'Asha Alice', ['098450 12345']);
    const cb = await contact(b, b.pools[0]!, 'Asha Bob', ['098450 12345']);
    const da = await device(await clientFor(alice), alice.id);
    const db = await device(await clientFor(bob), bob.id);
    await da.runner.run();
    await db.runner.run();
    expect(await matchIds(da.db, ca)).toEqual([]);
    expect(await matchIds(db.db, cb)).toEqual([]);
    expect((await searchAllOrgs(da.db, { text: 'asha' })).map((h) => h.contact.id)).toEqual([ca]);
    expect((await searchAllOrgs(db.db, { text: 'asha' })).map((h) => h.contact.id)).toEqual([cb]);
    await expect(da.marks.notSamePerson(ca, cb)).rejects.toEqual(new MutationError('not_found'));
  });
});

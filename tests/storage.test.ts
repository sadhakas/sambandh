import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminClient } from './helpers/clients';
import { describeMatrix, fixtures, type FixtureName } from './helpers/fixtures';

const BUCKET = 'contact-photos';
const NOBODY: Record<FixtureName, boolean> = {
  globalAdmin: false, owner: false, orgAdmin: false, member: false, poolViewer: false, poolEditor: false,
  poolAdmin: false, otherOrg: false, invited: false, removed: false, anon: false,
};
const READERS: Record<FixtureName, boolean> = { ...NOBODY, owner: true, orgAdmin: true, poolViewer: true, poolEditor: true, poolAdmin: true };
const WRITERS: Record<FixtureName, boolean> = { ...READERS, poolViewer: false };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const opts = { contentType: 'image/png', upsert: false };

function must<T extends { error: { message: string } | null }>(r: T): T {
  if (r.error) throw new Error(r.error.message);
  return r;
}
async function seedContact(orgId: string, poolId: string, archived = false) {
  const id = randomUUID();
  const a = adminClient();
  must(await a.from('contacts').insert({ id, org_id: orgId, full_name: 'Photo Person' }));
  must(await a.from('contact_pools').insert({ contact_id: id, pool_id: poolId, org_id: orgId }));
  if (archived) must(await a.from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
  return id;
}
async function seedObject(orgId: string, contactId: string) {
  const path = `${orgId}/${contactId}/${randomUUID()}`;
  must(await adminClient().storage.from(BUCKET).upload(path, PNG, opts));
  return path;
}

describe('contact-photos bucket', () => {
  it('is private', async () => {
    const { data } = await adminClient().storage.getBucket(BUCKET);
    expect(data?.public).toBe(false);
  });

  describeMatrix('uploads a photo to a pool contact', WRITERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1);
    const r = await c.storage.from(BUCKET).upload(`${fx.orgA}/${id}/${randomUUID()}`, PNG, opts);
    return r.error === null;
  });

  describeMatrix('reads a photo', READERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1);
    const path = await seedObject(fx.orgA, id);
    const r = await c.storage.from(BUCKET).download(path);
    return r.error === null;
  });

  describeMatrix('lists photos of a contact', READERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1);
    await seedObject(fx.orgA, id);
    const r = await c.storage.from(BUCKET).list(`${fx.orgA}/${id}`);
    return r.error === null && (r.data?.length ?? 0) > 0;
  });

  describeMatrix('creates a signed url', READERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1);
    const path = await seedObject(fx.orgA, id);
    const r = await c.storage.from(BUCKET).createSignedUrl(path, 60);
    return r.error === null;
  });

  describeMatrix('replaces (upserts) a photo', WRITERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1);
    const path = await seedObject(fx.orgA, id);
    const r = await c.storage.from(BUCKET).upload(path, new Uint8Array([...PNG, 1]), { ...opts, upsert: true });
    return r.error === null;
  });

  describeMatrix('deletes a photo', WRITERS, async (c, fx) => {
    const id = await seedContact(fx.orgA, fx.poolA1);
    const path = await seedObject(fx.orgA, id);
    const r = await c.storage.from(BUCKET).remove([path]);
    const { data } = await adminClient().storage.from(BUCKET).list(`${fx.orgA}/${id}`);
    return r.error === null && (data?.length ?? 1) === 0;
  });

  describe('contact in a pool the caller has no role in', () => {
    describeMatrix('upload denied outside the pool (pool A2, no explicit roles)', {
      ...NOBODY, owner: true, orgAdmin: true,
    }, async (c, fx) => {
      const id = await seedContact(fx.orgA, fx.poolA2);
      const r = await c.storage.from(BUCKET).upload(`${fx.orgA}/${id}/${randomUUID()}`, PNG, opts);
      return r.error === null;
    });
    describeMatrix('read denied outside the pool (pool A2)', {
      ...NOBODY, owner: true, orgAdmin: true,
    }, async (c, fx) => {
      const id = await seedContact(fx.orgA, fx.poolA2);
      const path = await seedObject(fx.orgA, id);
      return (await c.storage.from(BUCKET).download(path)).error === null;
    });
  });

  describe('cross-org', () => {
    describeMatrix('org B owner only reads org B photos', { ...NOBODY, otherOrg: true }, async (c, fx) => {
      const id = await seedContact(fx.orgB, fx.poolB1);
      const path = await seedObject(fx.orgB, id);
      return (await c.storage.from(BUCKET).download(path)).error === null;
    });
    describeMatrix('org B owner only uploads to org B contacts', { ...NOBODY, otherOrg: true }, async (c, fx) => {
      const id = await seedContact(fx.orgB, fx.poolB1);
      return (await c.storage.from(BUCKET).upload(`${fx.orgB}/${id}/${randomUUID()}`, PNG, opts)).error === null;
    });

    it('rejects a path that names the wrong org for the contact, even for an editor', async () => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1);
      const r = await fx.clients.poolEditor.storage.from(BUCKET).upload(`${fx.orgB}/${id}/${randomUUID()}`, PNG, opts);
      expect(r.error).not.toBeNull();
    });
    it('rejects an org B owner writing under an org A contact path', async () => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1);
      const r = await fx.clients.otherOrg.storage.from(BUCKET).upload(`${fx.orgB}/${id}/${randomUUID()}`, PNG, opts);
      expect(r.error).not.toBeNull();
    });
  });

  describe('path shape', () => {
    it.each([
      ['too few segments', (o: string, c: string) => `${o}/${c}`],
      ['too many segments', (o: string, c: string) => `${o}/${c}/${randomUUID()}/x`],
      ['non-uuid file name', (o: string, c: string) => `${o}/${c}/photo.png`],
      ['non-uuid contact', (o: string) => `${o}/not-a-uuid/${randomUUID()}`],
      ['unknown contact', (o: string) => `${o}/${randomUUID()}/${randomUUID()}`],
    ])('rejects %s', async (_n, mk) => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1);
      const r = await fx.clients.owner.storage.from(BUCKET).upload(mk(fx.orgA, id), PNG, opts);
      expect(r.error).not.toBeNull();
    });
    it('rejects a non-image mime type', async () => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1);
      const r = await fx.clients.owner.storage.from(BUCKET).upload(`${fx.orgA}/${id}/${randomUUID()}`, PNG, { contentType: 'text/html' });
      expect(r.error).not.toBeNull();
    });
  });

  describe('archived contact', () => {
    describeMatrix('reads stay allowed', READERS, async (c, fx) => {
      const id = await seedContact(fx.orgA, fx.poolA1, false);
      const path = await seedObject(fx.orgA, id);
      must(await adminClient().from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
      return (await c.storage.from(BUCKET).download(path)).error === null;
    });
    describeMatrix('writes are denied for everyone', NOBODY, async (c, fx) => {
      const id = await seedContact(fx.orgA, fx.poolA1, true);
      return (await c.storage.from(BUCKET).upload(`${fx.orgA}/${id}/${randomUUID()}`, PNG, opts)).error === null;
    });
  });

  describe('set_contact_photo', () => {
    describeMatrix('sets the photo path', WRITERS, async (c, fx) => {
      const id = await seedContact(fx.orgA, fx.poolA1);
      const path = await seedObject(fx.orgA, id);
      const r = await c.rpc('set_contact_photo', { p_contact_id: id, p_path: path });
      const stored = must(await adminClient().from('contacts').select('photo_path').eq('id', id).single()).data;
      return r.error === null && stored?.photo_path === path;
    });

    it('rejects a path of another contact, a missing object and non-null garbage', async () => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1);
      const other = await seedContact(fx.orgA, fx.poolA1);
      const otherPath = await seedObject(fx.orgA, other);
      for (const p of [otherPath, `${fx.orgA}/${id}/${randomUUID()}`, 'whatever']) {
        const r = await fx.clients.poolEditor.rpc('set_contact_photo', { p_contact_id: id, p_path: p });
        expect(r.error?.message).toContain('invalid_photo_path');
      }
    });

    it('clears the path with null and is refused on archived contacts', async () => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1);
      const path = await seedObject(fx.orgA, id);
      expect((await fx.clients.poolEditor.rpc('set_contact_photo', { p_contact_id: id, p_path: path })).error).toBeNull();
      expect((await fx.clients.poolEditor.rpc('set_contact_photo', { p_contact_id: id, p_path: null })).error).toBeNull();
      must(await adminClient().from('contacts').update({ archived: true, archived_at: new Date().toISOString() }).eq('id', id));
      const r = await fx.clients.poolEditor.rpc('set_contact_photo', { p_contact_id: id, p_path: path });
      expect(r.error?.message).toContain('contact_archived');
    });
  });

  describe('purge', () => {
    it('queues the photo object for blob removal and denies readers at once', async () => {
      const fx = await fixtures();
      const id = await seedContact(fx.orgA, fx.poolA1, true);
      const path = await seedObject(fx.orgA, id);
      must(await adminClient().from('contacts').update({ photo_path: path }).eq('id', id));
      const r = await fx.clients.owner.rpc('purge_contact', { p_contact_id: id });
      expect(r.error).toBeNull();
      expect((await fx.clients.owner.storage.from(BUCKET).download(path)).error).not.toBeNull();
      // the drain cron may already have removed the object and its row
      const q = must(await adminClient().from('storage_purge_queue').select('name').eq('name', path)).data;
      const { data } = await adminClient().storage.from(BUCKET).list(`${fx.orgA}/${id}`);
      expect(q?.length === 1 || data?.length === 0).toBe(true);
    });
    describeMatrix('storage_purge_queue has no client access', NOBODY, async (c) => {
      const r = await c.from('storage_purge_queue').select('name');
      return r.error === null && (r.data?.length ?? 0) > 0;
    });
  });
});

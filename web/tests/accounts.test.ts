import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { adminClient, clientFor, createUser, type TestUser } from '../../tests/helpers/clients';
import { extractCode, extractLink, waitForMessage } from '../../tests/helpers/mailpit';
import { userVersion } from '@/db/local';
import { memoryDriver } from '@/db/local/memory';
import {
  AccountManager,
  AuthFlowError,
  INVITE_NOTICE,
  accountDbName,
  authClientFactory,
  memoryKv,
  type Account,
  type KvStore,
} from '@/auth';
import type { LocalDbDriver } from '@/db/local';
import { sessionPrefix } from '@/auth/registry';

const createClient = authClientFactory({
  url: process.env.SUPABASE_URL,
  anonKey: process.env.SUPABASE_ANON_KEY,
  autoRefresh: false,
});

let store: KvStore;
let driver: LocalDbDriver;
let manager: AccountManager;
let alice: TestUser;
let bob: TestUser;

function newManager(): AccountManager {
  return new AccountManager({ store, driver, createClient });
}

async function signIn(user: TestUser): Promise<Account> {
  return manager.beginSignIn().password(user.email, user.password);
}

async function putKv(id: string, value: string): Promise<void> {
  const db = await manager.db(id);
  await db.run('INSERT INTO kv (key, value) VALUES (?, ?)', ['owner', value]);
}

async function getKv(id: string): Promise<string | undefined> {
  const db = await manager.db(id);
  const rows = await db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', ['owner']);
  return rows[0]?.value;
}

async function sessionKeys(id: string): Promise<string[]> {
  return store.keys().filter((k) => k.startsWith(sessionPrefix(id)));
}

/** Link from the newest mail to `email` sent at or after `since`. */
async function mailedLink(email: string, since: number): Promise<string> {
  return extractLink(await waitForMessage(email, since));
}

/** A fresh 6-digit code for `email` from the admin API, without a mail round trip. */
async function issuedCode(email: string, type: 'magiclink' | 'recovery'): Promise<string> {
  const { data, error } = await adminClient().auth.admin.generateLink({ type, email });
  if (error) throw new Error(error.message);
  return data.properties.email_otp;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  alice = await createUser('acct-alice');
  bob = await createUser('acct-bob');
});

beforeEach(() => {
  store = memoryKv();
  driver = memoryDriver();
  manager = newManager();
});

afterEach(async () => {
  await manager.close();
});

describe('accounts: separate data per account (§1.9)', () => {
  it('two accounts hold separate sessions, databases and storage', async () => {
    const a = await signIn(alice);
    const b = await signIn(bob);
    expect(manager.accounts().map((x) => x.email)).toEqual([alice.email.toLowerCase(), bob.email.toLowerCase()]);
    expect(manager.active()?.id).toBe(b.id);
    expect(accountDbName(a.id)).not.toBe(accountDbName(b.id));

    await putKv(a.id, 'alice');
    await putKv(b.id, 'bob');
    expect(await getKv(a.id)).toBe('alice');
    expect(await getKv(b.id)).toBe('bob');

    expect((await manager.client(a.id).auth.getUser()).data.user?.email).toBe(alice.email.toLowerCase());
    expect((await manager.client(b.id).auth.getUser()).data.user?.email).toBe(bob.email.toLowerCase());
    expect(await sessionKeys(a.id)).not.toEqual([]);
    expect(await sessionKeys(b.id)).not.toEqual([]);

    manager.switchTo(a.id);
    expect(manager.active()?.id).toBe(a.id);
  });

  it('sign-out purges only that account and only this device', async () => {
    const elsewhere = await clientFor(alice);
    const a = await signIn(alice);
    const b = await signIn(bob);
    await putKv(a.id, 'alice');
    await putKv(b.id, 'bob');
    manager.switchTo(a.id);
    const changes: number[] = [];
    manager.subscribe(() => changes.push(manager.accounts().length));

    await manager.signOut(a.id);

    expect(manager.accounts().map((x) => x.id)).toEqual([b.id]);
    expect(manager.active()?.id).toBe(b.id);
    expect(changes).toContain(1);
    expect(await sessionKeys(a.id)).toEqual([]);
    expect(() => manager.client(a.id)).toThrow();
    const reopened = await driver.open(accountDbName(a.id));
    expect(await userVersion(reopened)).toBe(0);
    expect(await reopened.query("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
    await reopened.close();

    expect(await getKv(b.id)).toBe('bob');
    expect((await manager.client(b.id).auth.getUser()).error).toBeNull();
    expect((await elsewhere.auth.getUser()).error).toBeNull();
  });

  it('a revoked session purges only that account', async () => {
    const a = await signIn(alice);
    const b = await signIn(bob);
    await putKv(a.id, 'alice');
    await putKv(b.id, 'bob');
    const token = (await manager.client(a.id).auth.getSession()).data.session?.access_token ?? '';
    const { error } = await adminClient().auth.admin.signOut(token, 'global');
    expect(error).toBeNull();

    expect(await manager.verify(a.id)).toBe('revoked');
    expect(await manager.verify(b.id)).toBe('ok');
    expect(manager.accounts().map((x) => x.id)).toEqual([b.id]);
    expect(await sessionKeys(a.id)).toEqual([]);
    const reopened = await driver.open(accountDbName(a.id));
    expect(await userVersion(reopened)).toBe(0);
    await reopened.close();
    expect(await getKv(b.id)).toBe('bob');
  });

  it('a deleted user purges that account', async () => {
    const carol = await createUser('acct-carol');
    const c = await signIn(carol);
    const b = await signIn(bob);
    await putKv(c.id, 'carol');
    await adminClient().auth.admin.deleteUser(carol.id);

    expect(await manager.verify(c.id)).toBe('revoked');
    expect(manager.accounts().map((x) => x.id)).toEqual([b.id]);
  });

  it('an unreachable server never purges', async () => {
    const a = await signIn(alice);
    await putKv(a.id, 'alice');
    await manager.close();
    const offline = new AccountManager({
      store,
      driver,
      createClient: authClientFactory({ url: 'http://127.0.0.1:9', anonKey: 'x', autoRefresh: false }),
    });
    try {
      expect(await offline.verify(a.id)).toBe('unreachable');
      expect(offline.accounts().map((x) => x.id)).toEqual([a.id]);
      expect(await (await offline.db(a.id)).query("SELECT value FROM kv WHERE key = 'owner'")).toEqual([
        { value: 'alice' },
      ]);
    } finally {
      await offline.close();
    }
  });

  it('accounts, active account, sessions and data survive a restart', async () => {
    const a = await signIn(alice);
    const b = await signIn(bob);
    manager.switchTo(a.id);
    await putKv(a.id, 'alice');
    await manager.close();

    manager = newManager();
    expect(manager.accounts().map((x) => x.id)).toEqual([a.id, b.id]);
    expect(manager.active()?.id).toBe(a.id);
    expect(await getKv(a.id)).toBe('alice');
    expect((await manager.client(b.id).auth.getUser()).data.user?.id).toBe(b.id);
  });

  it('signing in again to the same account replaces its session, not a second entry', async () => {
    const first = await signIn(alice);
    await putKv(first.id, 'alice');
    const again = await signIn(alice);
    expect(again.id).toBe(first.id);
    expect(manager.accounts()).toHaveLength(1);
    expect(await getKv(first.id)).toBe('alice');
    expect((await manager.client(first.id).auth.getUser()).error).toBeNull();
  });
});

describe('sign-in methods (§1.1, §1.11)', () => {
  it('requests always answer with the generic invite notice', async () => {
    const stranger = `stranger-${crypto.randomUUID()}@example.test`;
    const flow = manager.beginSignIn();
    for (const email of [stranger, alice.email]) {
      expect(await flow.requestEmail(email)).toBe(INVITE_NOTICE);
      expect(await flow.signUp(email, `pw-${crypto.randomUUID()}`)).toBe(INVITE_NOTICE);
      expect(await flow.requestReset(email)).toBe(INVITE_NOTICE);
      await pause(1100);
    }
    expect(manager.accounts()).toEqual([]);
  });

  it('signs in with the emailed 6-digit code', async () => {
    const dave = await createUser('acct-dave');
    const code = await issuedCode(dave.email, 'magiclink');
    const account = await manager.beginSignIn().verifyCode(dave.email, code);
    expect(account.id).toBe(dave.id);
    expect(manager.active()?.id).toBe(dave.id);
    expect((await manager.client(dave.id).auth.getUser()).data.user?.id).toBe(dave.id);
  });

  it('signs in with the emailed magic link', async () => {
    const erin = await createUser('acct-erin');
    const since = Date.now();
    await manager.beginSignIn().requestEmail(erin.email);
    const link = await mailedLink(erin.email, since);
    // Straight to the website's callback, which Android App Links can hand to the app.
    expect(new URL(link).pathname).toBe('/auth/callback');
    const account = await manager.beginSignIn().completeLink(link);
    expect(account.id).toBe(erin.id);
    expect((await manager.client(erin.id).auth.getUser()).data.user?.id).toBe(erin.id);
  });

  it('signs in with the code from the same email', async () => {
    const gil = await createUser('acct-gil');
    const since = Date.now();
    await manager.beginSignIn().requestEmail(gil.email);
    const code = extractCode(await waitForMessage(gil.email, since));
    const account = await manager.beginSignIn().verifyCode(gil.email, code);
    expect(account.id).toBe(gil.id);
  });

  it('resets the password with the emailed link', async () => {
    const fay = await createUser('acct-fay');
    const since = Date.now();
    await manager.beginSignIn().requestReset(fay.email);
    const link = await mailedLink(fay.email, since);
    expect(new URL(link).searchParams.get('type')).toBe('recovery');
    const account = await manager.beginSignIn().completeLink(link);
    expect(account.id).toBe(fay.id);
    const next = `pw-${crypto.randomUUID()}`;
    await manager.setPassword(account.id, next);
    await manager.signOut(account.id);
    const again = await manager.beginSignIn().password(fay.email, next);
    expect(again.id).toBe(fay.id);
  });

  it('resets the password with a reset code', async () => {
    const gus = await createUser('acct-gus');
    const account = await manager.beginSignIn().verifyResetCode(gus.email, await issuedCode(gus.email, 'recovery'));
    const next = `pw-${crypto.randomUUID()}`;
    await manager.setPassword(account.id, next);
    await expect(manager.beginSignIn().password(gus.email, gus.password)).rejects.toBeInstanceOf(AuthFlowError);
    expect((await manager.beginSignIn().password(gus.email, next)).id).toBe(gus.id);
  });

  it('completes a token_hash link', async () => {
    const hal = await createUser('acct-hal');
    const { data } = await adminClient().auth.admin.generateLink({ type: 'magiclink', email: hal.email });
    const link = `http://127.0.0.1:3000/auth/callback?token_hash=${data.properties?.hashed_token}&type=magiclink`;
    expect((await manager.beginSignIn().completeLink(link)).id).toBe(hal.id);
  });

  it('rejects bad codes, passwords and links with generic errors', async () => {
    const flow = manager.beginSignIn();
    await expect(flow.verifyCode(alice.email, '000000')).rejects.toMatchObject({ code: 'invalid_code' });
    await expect(flow.verifyCode(alice.email, 'abc')).rejects.toMatchObject({ code: 'invalid_code' });
    await expect(flow.password(alice.email, 'wrong-password')).rejects.toBeInstanceOf(AuthFlowError);
    await expect(flow.password(`nobody-${crypto.randomUUID()}@example.test`, 'x')).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    await expect(flow.completeLink('https://example.test/#error=access_denied')).rejects.toMatchObject({
      code: 'invalid_link',
    });
    await expect(flow.completeLink('not a url')).rejects.toMatchObject({ code: 'invalid_link' });
    expect(manager.accounts()).toEqual([]);
  });
});

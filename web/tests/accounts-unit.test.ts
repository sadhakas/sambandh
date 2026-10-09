import { describe, expect, it } from 'vitest';
import { assertDbName } from '@/db/local/types';
import { accountDbName, memoryKv, prefixedKv } from '@/auth';
import { readRegistry, sessionPrefix, writeRegistry } from '@/auth/registry';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';

describe('account registry', () => {
  it('derives a valid, distinct local db name per account', () => {
    expect(() => assertDbName(accountDbName(A))).not.toThrow();
    expect(accountDbName(A)).not.toBe(accountDbName(B));
  });

  it('round-trips accounts and the active one', () => {
    const store = memoryKv();
    writeRegistry(store, { accounts: [{ id: A, email: 'a@x.test' }, { id: B, email: 'b@x.test' }], activeId: B });
    expect(readRegistry(store)).toEqual({
      accounts: [{ id: A, email: 'a@x.test' }, { id: B, email: 'b@x.test' }],
      activeId: B,
    });
  });

  it('survives missing, corrupt and dangling state', () => {
    const store = memoryKv();
    expect(readRegistry(store)).toEqual({ accounts: [], activeId: null });
    store.setItem('sambandh.accounts', '{not json');
    expect(readRegistry(store)).toEqual({ accounts: [], activeId: null });
    store.setItem('sambandh.accounts', JSON.stringify({ accounts: [{ id: A, email: 'a@x.test' }, { id: 3 }], activeId: B }));
    expect(readRegistry(store)).toEqual({ accounts: [{ id: A, email: 'a@x.test' }], activeId: A });
  });
});

describe('prefixed kv', () => {
  it('clears only its own prefix', () => {
    const store = memoryKv();
    const a = prefixedKv(store, sessionPrefix(A));
    const b = prefixedKv(store, sessionPrefix(B));
    a.setItem('auth', 'session-a');
    b.setItem('auth', 'session-b');
    store.setItem('sambandh.accounts', '{}');
    expect(a.keys()).toEqual(['auth']);
    a.clear();
    expect(a.getItem('auth')).toBeNull();
    expect(b.getItem('auth')).toBe('session-b');
    expect(store.getItem('sambandh.accounts')).toBe('{}');
  });
});

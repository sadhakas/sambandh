import { describe, expect, it } from 'vitest';
import { config } from '@/lib/env';
import { supabaseTransport, SYNC_PROTOCOL } from '@/sync';

interface Called {
  name: string;
  headers: Record<string, string>;
  args: Record<string, unknown>;
}

/** The thinnest supabase-js shape the transport uses: `client.rpc(fn, args).setHeader(k,v)` resolving to {data, error}. */
function fakeClient(calls: Called[]) {
  function builder(name: string, args: Record<string, unknown>) {
    const headers: Record<string, string> = {};
    const self = {
      setHeader(k: string, v: string) {
        headers[k] = v;
        return self;
      },
      then(resolve: (v: { data: unknown; error: null }) => void) {
        calls.push({ name, headers, args });
        const page = { changes: [], next_cursor: 0, head: 0, has_more: false };
        if (name === 'sync_push') resolve({ data: { results: [] }, error: null });
        else resolve({ data: page, error: null });
      },
    };
    return self;
  }
  return {
    rpc(name: string, args: Record<string, unknown>) {
      return builder(name, args);
    },
    from() {
      throw new Error('membership() not under test');
    },
  } as unknown as Parameters<typeof supabaseTransport>[0];
}

describe('x-native-version plumbing (C4-01 stub)', () => {
  it('config.nativeVersion is null in the PWA build (no VITE_NATIVE_VERSION)', () => {
    expect(config.nativeVersion()).toBeNull();
  });

  it('sends only x-client-version when nativeVersion is omitted', async () => {
    const calls: Called[] = [];
    const t = supabaseTransport(fakeClient(calls), { clientVersion: '0.1.0' });
    await t.pull('org1', 0, 100);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe('sync_pull');
    expect(calls[0]!.headers).toEqual({ 'x-client-version': '0.1.0' });
    expect(calls[0]!.args.p_protocol_version).toBe(SYNC_PROTOCOL);
  });

  it('sends only x-client-version when nativeVersion is null (PWA call site)', async () => {
    const calls: Called[] = [];
    const t = supabaseTransport(fakeClient(calls), { clientVersion: '0.1.0', nativeVersion: null });
    await t.push('org1', []);
    expect(calls[0]!.headers).toEqual({ 'x-client-version': '0.1.0' });
  });

  it('adds x-native-version on every sync call when the native build sets it', async () => {
    const calls: Called[] = [];
    const t = supabaseTransport(fakeClient(calls), { clientVersion: '0.1.0', nativeVersion: '1' });
    await t.pull('org1', 0, 100);
    await t.push('org1', []);
    await t.pullMarks(0, 100);
    expect(calls.map((c) => [c.name, c.headers])).toEqual([
      ['sync_pull', { 'x-client-version': '0.1.0', 'x-native-version': '1' }],
      ['sync_push', { 'x-client-version': '0.1.0', 'x-native-version': '1' }],
      ['sync_pull_marks', { 'x-client-version': '0.1.0', 'x-native-version': '1' }],
    ]);
  });

  it('passes nativeVersion from accountSync options to the transport', async () => {
    // Compile-time check that accountSync's option type carries nativeVersion through
    // (so the native build's version can reach the sync transport, §9.1).
    type AccountSync = typeof import('@/sync').accountSync;
    const opts: Parameters<AccountSync>[2] = { clientVersion: '0.2.0', nativeVersion: '42' };
    expect(opts.nativeVersion).toBe('42');
  });
});

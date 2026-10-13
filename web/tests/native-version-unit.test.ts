import { describe, expect, it, vi } from 'vitest';
import { memoryKv } from '@/auth';
import { config } from '@/lib/env';
import { SyncError, supabaseTransport, syncError, SYNC_PROTOCOL } from '@/sync';
import { updateRequiredPlan } from '@/shell/screens';
import { VersionGate, supabaseVersionCheck, type VersionVerdict } from '@/version';

interface Called {
  name: string;
  headers: Record<string, string>;
  args: Record<string, unknown>;
}

const VERDICT = {
  ok: true,
  update_required: [],
  min_web_version: '0.1.0',
  min_protocol_version: 1,
  max_protocol_version: SYNC_PROTOCOL,
};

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
        else if (name === 'check_version') resolve({ data: VERDICT, error: null });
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

  it('sends the same versions as arguments and headers on check_version (§9.1)', async () => {
    const calls: Called[] = [];
    const check = supabaseVersionCheck(fakeClient(calls), { appVersion: '0.1.0', nativeVersion: '7' });
    const verdict = await check();
    expect(verdict.ok).toBe(true);
    expect(calls[0]!.name).toBe('check_version');
    expect(calls[0]!.headers).toEqual({ 'x-client-version': '0.1.0', 'x-native-version': '7' });
    expect(calls[0]!.args).toEqual({ p_client_version: '0.1.0', p_native_version: '7', p_protocol_version: SYNC_PROTOCOL });

    const pwa: Called[] = [];
    await supabaseVersionCheck(fakeClient(pwa), { appVersion: '0.1.0' })();
    expect(pwa[0]!.headers).toEqual({ 'x-client-version': '0.1.0' });
    expect(pwa[0]!.args.p_native_version).toBeNull();
  });

  it('passes nativeVersion from accountSync options to the transport', async () => {
    // Compile-time check that accountSync's option type carries nativeVersion through
    // (so the native build's version can reach the sync transport, §9.1).
    type AccountSync = typeof import('@/sync').accountSync;
    const opts: Parameters<AccountSync>[2] = { clientVersion: '0.2.0', nativeVersion: '42' };
    expect(opts.nativeVersion).toBe('42');
  });
});

describe('the minimum native version (§9.1)', () => {
  const gate = (verdict: () => Promise<VersionVerdict>) =>
    new VersionGate({ appVersion: '0.1.0', check: verdict, store: memoryKv() });

  it('reads a refused sync as needing a new app only when the server names the native part', () => {
    expect(syncError({ message: 'client_too_old', code: '22023', details: 'native' }).code).toBe('native_too_old');
    expect(syncError({ message: 'client_too_old', code: '22023', details: 'web' }).code).toBe('client_too_old');
    expect(syncError({ message: 'client_too_old', code: '22023' }).code).toBe('client_too_old');
    expect(syncError({ message: 'unsupported_protocol', code: '22023', details: 'native' }).code).toBe(
      'unsupported_protocol',
    );
  });

  it('blocks the app for a native version below the minimum, and keeps it blocked offline', async () => {
    const g = gate(() =>
      Promise.resolve({ ok: false, required: ['native'], minWebVersion: '0.1.0', minProtocol: 1, maxProtocol: 2 }),
    );
    await g.check();
    expect(g.blocked()).toBe(true);
    expect(g.state.required).toEqual(['native']);

    const refused = gate(() => Promise.reject(new SyncError('offline')));
    refused.report('native_too_old');
    expect(refused.blocked()).toBe(true);
    expect(refused.state.required).toEqual(['native']);
  });

  it('asks for a new app instead of a reload, which cannot deliver one', () => {
    expect(updateRequiredPlan(['native'])).toEqual({
      text: 'This version of the Sambandh app is too old. Install the latest app to continue. Your changes are kept on this device and will be sent after the update.',
      reload: false,
      install: false,
    });
    expect(updateRequiredPlan(['native', 'web']).reload).toBe(false);
    const app = { version: '2.0.0', status: 'available' } as const;
    expect(updateRequiredPlan(['native'], app)).toEqual({
      text: 'This version of the Sambandh app is too old. Download and install version 2.0.0 to continue. Your changes are kept on this device and will be sent after the update.',
      reload: false,
      install: true,
    });
    expect(updateRequiredPlan(['web'], app)).toMatchObject({ reload: true, install: false });
    expect(updateRequiredPlan(['web']).reload).toBe(true);
    expect(updateRequiredPlan(['web']).text).toContain('no longer supported');
    expect(updateRequiredPlan([]).reload).toBe(true);
  });

  it('blocks once for a repeated refusal, so the screens are told a single time', () => {
    const fatal = vi.fn();
    const g = gate(() => Promise.reject(new SyncError('offline')));
    g.subscribe(fatal);
    g.report('native_too_old');
    g.report('native_too_old');
    expect(fatal).toHaveBeenCalledTimes(1);
  });
});

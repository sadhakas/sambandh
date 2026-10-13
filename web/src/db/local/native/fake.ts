import { Engine, loadSqlite } from '../engine';
import { LocalDbError, type Row, type SqlValue } from '../types';
import type { NativeSqlitePlugin, WireRequest, WireResponse, WireRow, WireValue } from './plugin';
import { decodeValue, encodeValue } from './wire';

export interface FakeNativeSqlite extends NativeSqlitePlugin {
  /** Every request as the plugin received it, after the JSON crossing. */
  readonly requests: WireRequest[];
  /** Handles the plugin currently holds open. */
  handles(): string[];
}

/**
 * In-process stand-in for the Android plugin: the same wire contract over SQLite-WASM, so the
 * shared `LocalDb` contract suite can run against the Android adapter without a device. It is
 * strict about the crossing (JSON only) and reports SQLite result codes the way Capacitor does.
 * Encryption itself is native and belongs to `docs/ANDROID-DEVICE-CHECKS.md`; the fake only
 * reports a cipher version so the adapter's "never store this unencrypted" guard is testable.
 */
export function fakeNativeSqlite(options: { cipherVersion?: string } = {}): FakeNativeSqlite {
  const engines = new Map<string, Engine>();
  const open = new Map<string, string>();
  const requests: WireRequest[] = [];
  let next = 0;

  function engineFor(handle: string): Engine {
    const name = open.get(handle);
    const engine = name === undefined ? undefined : engines.get(name);
    if (!engine) throw new Error(`No open database for handle ${handle}`);
    return engine;
  }

  return {
    requests,
    handles: () => [...open.keys()],
    async open({ name }) {
      let engine = engines.get(name);
      if (!engine) {
        const sqlite = await loadSqlite();
        engine = new Engine(new sqlite.oo1.DB(':memory:', 'c'));
        engines.set(name, engine);
      }
      const handle = `${name}#${next++}`;
      open.set(handle, name);
      return { handle, cipherVersion: options.cipherVersion ?? '4.19.1' };
    },
    async execute({ handle, request }) {
      const req = crossed(request);
      requests.push(req);
      const engine = engineFor(handle);
      try {
        return run(engine, req);
      } catch (e) {
        throw rejection(e);
      }
    },
    async close({ handle }) {
      // The connection goes; the data stays, as a file on the device would.
      open.delete(handle);
    },
    async destroy({ name }) {
      for (const [handle, of] of open) if (of === name) open.delete(handle);
      engines.get(name)?.close();
      engines.delete(name);
    },
  };
}

function run(engine: Engine, req: WireRequest): WireResponse {
  switch (req.op) {
    case 'exec':
      for (const sql of req.statements) engine.handle({ op: 'exec', sql });
      return {};
    case 'run':
      return engine.handle({ op: 'run', sql: req.sql, params: bind(req.params) }) as { changes: number };
    case 'query': {
      const rows = engine.handle({ op: 'query', sql: req.sql, params: bind(req.params) }) as Row[];
      return { rows: rows.map(encodeRow) };
    }
    case 'batch':
      engine.handle({
        op: 'batch',
        statements: req.statements.map((s) => ({ sql: s.sql, params: bind(s.params) })),
      });
      return {};
  }
}

function bind(params: readonly WireValue[]): SqlValue[] | undefined {
  return params.length ? params.map(decodeValue) : undefined;
}

function encodeRow(row: Row): WireRow {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, encodeValue(v)]));
}

/** Anything that would not survive Capacitor's JSON bridge is a bug in the adapter. */
function crossed(request: WireRequest): WireRequest {
  const text = JSON.stringify(request, (_key, value: unknown) => {
    if (value instanceof Uint8Array) throw new Error('raw bytes cannot cross the bridge');
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${value} cannot cross the bridge`);
    if (typeof value === 'bigint' || typeof value === 'function') throw new Error(`${typeof value} cannot cross the bridge`);
    return value;
  });
  return JSON.parse(text) as WireRequest;
}

function rejection(e: unknown): Error {
  const error = new Error(e instanceof Error ? e.message : String(e));
  const code = e instanceof LocalDbError ? e.code : undefined;
  return code === undefined ? error : Object.assign(error, { code: String(code) });
}

import type { Request, Response } from '../engine';
import { serialize, type Connection } from '../serialized';
import { assertDbName, LocalDbError, type LocalDb, type LocalDbDriver } from '../types';
import type { NativeSqlitePlugin, WireRequest, WireResponse } from './plugin';
import { decodeRows, encodeStatement, positional, splitStatements } from './wire';

/**
 * Android driver: the same `LocalDb` the PWA uses, served by an encrypted SQLCipher database
 * per account through the `SambandhSqlite` plugin. Every call is serialised client-side, so
 * the native side only ever sees one request at a time per handle.
 */
export function nativeDriver(plugin: NativeSqlitePlugin): LocalDbDriver {
  const handles = new Map<string, LocalDb>();

  return {
    kind: 'native',
    async open(name) {
      assertDbName(name);
      if (handles.has(name)) throw new LocalDbError(`Local db ${name} is already open`);
      const opened = await call(() => plugin.open({ name }));
      if (!opened.cipherVersion) {
        await call(() => plugin.close({ handle: opened.handle })).catch(() => undefined);
        throw new LocalDbError(`Local db ${name} was opened without encryption`);
      }
      const conn: Connection = {
        request: async (req) =>
          fromWire(req, await call(() => plugin.execute({ handle: opened.handle, request: toWire(req) }))),
        close: () => call(() => plugin.close({ handle: opened.handle })),
      };
      const db = serialize(name, conn, () => handles.delete(name));
      handles.set(name, db);
      return db;
    },
    async destroy(name) {
      assertDbName(name);
      await handles.get(name)?.close();
      await call(() => plugin.destroy({ name }));
    },
  };
}

function toWire(req: Request): WireRequest {
  switch (req.op) {
    case 'exec':
      return { op: 'exec', statements: splitStatements(req.sql) };
    case 'run':
    case 'query':
      return { op: req.op, ...positional(req.sql, req.params) };
    case 'batch':
      return { op: 'batch', statements: req.statements.map(encodeStatement) };
  }
}

function fromWire(req: Request, res: WireResponse): Response {
  switch (req.op) {
    case 'run':
      return { changes: res.changes ?? 0 };
    case 'query':
      return decodeRows(res.rows ?? []);
    default:
      return undefined;
  }
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw asLocalDbError(e);
  }
}

/** Capacitor rejects with an Error carrying the plugin's code as a string. */
function asLocalDbError(e: unknown): LocalDbError {
  if (e instanceof LocalDbError) return e;
  const code = typeof e === 'object' && e && 'code' in e ? Number((e as { code: unknown }).code) : NaN;
  const message = e instanceof Error ? e.message : String(e);
  return new LocalDbError(message, Number.isFinite(code) ? code : undefined);
}

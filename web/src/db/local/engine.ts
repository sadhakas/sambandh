import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { LocalDbError, type Params, type Row, type Statement } from './types';

export type Request =
  | { op: 'exec'; sql: string }
  | { op: 'run'; sql: string; params?: Params }
  | { op: 'query'; sql: string; params?: Params }
  | { op: 'batch'; statements: readonly Statement[] };

export type Response = void | { changes: number } | Row[];

let sqlite: Promise<Sqlite3Static> | undefined;

export function loadSqlite(): Promise<Sqlite3Static> {
  sqlite ??= import('@sqlite.org/sqlite-wasm').then((m) => m.default());
  return sqlite;
}

function bind(params: Params | undefined) {
  return params as Parameters<Database['selectObjects']>[1];
}

function toError(e: unknown): LocalDbError {
  if (e instanceof LocalDbError) return e;
  const code = typeof e === 'object' && e && 'resultCode' in e ? Number(e.resultCode) : undefined;
  return new LocalDbError(e instanceof Error ? e.message : String(e), code);
}

/** Synchronous request handler over one SQLite connection; runs in the worker or in-process. */
export class Engine {
  constructor(private readonly db: Database) {
    db.exec('PRAGMA foreign_keys = ON');
  }

  handle(req: Request): Response {
    try {
      return this.dispatch(req);
    } catch (e) {
      throw toError(e);
    }
  }

  close(): void {
    this.db.close();
  }

  private dispatch(req: Request): Response {
    switch (req.op) {
      case 'exec':
        this.db.exec(req.sql);
        return;
      case 'run':
        this.db.exec({ sql: req.sql, bind: bind(req.params) });
        return { changes: this.db.changes() };
      case 'query':
        return this.db.selectObjects(req.sql, bind(req.params)) as Row[];
      case 'batch':
        this.db.exec('SAVEPOINT batch');
        try {
          for (const s of req.statements) this.db.exec({ sql: s.sql, bind: bind(s.params) });
          this.db.exec('RELEASE batch');
        } catch (e) {
          this.db.exec('ROLLBACK TO batch; RELEASE batch');
          throw e;
        }
        return;
    }
  }
}

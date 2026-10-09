import { Engine, loadSqlite } from './engine';
import { serialize } from './serialized';
import { assertDbName, LocalDbError, type LocalDb, type LocalDbDriver } from './types';

/**
 * In-process SQLite (used by Vitest). Each name keeps its in-memory database for the
 * driver's lifetime so close and reopen behave like persisted storage.
 */
export function memoryDriver(): LocalDbDriver {
  const engines = new Map<string, Engine>();
  const handles = new Map<string, LocalDb>();

  return {
    kind: 'memory',
    async open(name) {
      assertDbName(name);
      if (handles.has(name)) throw new LocalDbError(`Local db ${name} is already open`);
      let engine = engines.get(name);
      if (!engine) {
        const sqlite = await loadSqlite();
        engine = new Engine(new sqlite.oo1.DB(':memory:', 'c'));
        engines.set(name, engine);
      }
      const e = engine;
      const db = serialize(
        name,
        { request: async (req) => e.handle(req), close: async () => undefined },
        () => handles.delete(name),
      );
      handles.set(name, db);
      return db;
    },
    async destroy(name) {
      assertDbName(name);
      await handles.get(name)?.close();
      engines.get(name)?.close();
      engines.delete(name);
    },
  };
}

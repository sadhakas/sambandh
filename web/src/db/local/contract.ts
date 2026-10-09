import { migrate, userVersion, type Migration } from './migrate';
import { LocalDbError, type LocalDb, type LocalDbDriver } from './types';

/**
 * Driver-agnostic LocalDb suite. Vitest runs it against the memory driver; the dev
 * harness (/dev/localdb) runs it in a real browser against OPFS (Playwright).
 */
export type ContractCase = { name: string; run: (driver: LocalDbDriver, prefix: string) => Promise<void> };

function fail(message: string): never {
  throw new Error(message);
}

function eq(actual: unknown, expected: unknown, label: string): void {
  const a = JSON.stringify(actual, blobs);
  const e = JSON.stringify(expected, blobs);
  if (a !== e) fail(`${label}: expected ${e}, got ${a}`);
}

function blobs(_key: string, value: unknown): unknown {
  return value instanceof Uint8Array ? { blob: Array.from(value) } : value;
}

async function rejects(p: Promise<unknown>, pattern: RegExp, label: string): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (!pattern.test(message)) fail(`${label}: error "${message}" does not match ${pattern}`);
    return e;
  }
  return fail(`${label}: expected rejection`);
}

async function withDb(driver: LocalDbDriver, name: string, fn: (db: LocalDb) => Promise<void>): Promise<void> {
  await driver.destroy(name);
  const db = await driver.open(name);
  try {
    await fn(db);
  } finally {
    await driver.destroy(name);
  }
}

const people = 'CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT NOT NULL, age INTEGER)';

const schema: Migration[] = [
  { version: 1, sql: 'CREATE TABLE a (id INTEGER PRIMARY KEY)' },
  { version: 2, sql: 'ALTER TABLE a ADD COLUMN label TEXT; CREATE INDEX a_label ON a (label)' },
];

export const localDbContract: ContractCase[] = [
  {
    name: 'exec, run and query round-trip every value type',
    run: (driver, p) =>
      withDb(driver, `${p}types`, async (db) => {
        await db.exec('CREATE TABLE v (i INTEGER, r REAL, t TEXT, n TEXT, b BLOB)');
        const res = await db.run('INSERT INTO v VALUES (?, ?, ?, ?, ?)', [42, 1.5, 'नमस्ते', null, new Uint8Array([1, 2, 255])]);
        eq(res.changes, 1, 'changes');
        eq(await db.query('SELECT * FROM v'), [{ i: 42, r: 1.5, t: 'नमस्ते', n: null, b: new Uint8Array([1, 2, 255]) }], 'row');
      }),
  },
  {
    name: 'named parameters bind',
    run: (driver, p) =>
      withDb(driver, `${p}named`, async (db) => {
        await db.exec(people);
        await db.run('INSERT INTO people VALUES (:id, :name, :age)', { ':id': 'x', ':name': 'Asha', ':age': 30 });
        eq(await db.query('SELECT name FROM people WHERE id = ?', ['x']), [{ name: 'Asha' }], 'row');
      }),
  },
  {
    name: 'errors carry the SQLite result code',
    run: (driver, p) =>
      withDb(driver, `${p}errors`, async (db) => {
        await db.exec(people);
        await db.run('INSERT INTO people VALUES (?, ?, ?)', ['x', 'A', 1]);
        const e = await rejects(db.run('INSERT INTO people VALUES (?, ?, ?)', ['x', 'B', 2]), /UNIQUE/, 'duplicate');
        if (!(e instanceof LocalDbError)) fail('expected LocalDbError');
        eq(e.code !== undefined && (e.code & 0xff) === 19, true, 'SQLITE_CONSTRAINT');
        await rejects(db.query('SELECT * FROM missing'), /no such table/, 'missing table');
      }),
  },
  {
    name: 'foreign keys are enforced',
    run: (driver, p) =>
      withDb(driver, `${p}fk`, async (db) => {
        await db.exec('CREATE TABLE parent (id TEXT PRIMARY KEY); CREATE TABLE child (pid TEXT REFERENCES parent (id))');
        await rejects(db.run('INSERT INTO child VALUES (?)', ['nope']), /FOREIGN KEY/, 'fk');
      }),
  },
  {
    name: 'transaction commits and returns its value',
    run: (driver, p) =>
      withDb(driver, `${p}txok`, async (db) => {
        await db.exec(people);
        const out = await db.transaction(async (tx) => {
          await tx.run('INSERT INTO people VALUES (?, ?, ?)', ['a', 'A', 1]);
          await tx.run('INSERT INTO people VALUES (?, ?, ?)', ['b', 'B', 2]);
          return (await tx.query<{ n: number }>('SELECT count(*) AS n FROM people'))[0]?.n;
        });
        eq(out, 2, 'value');
        eq(await db.query('SELECT id FROM people ORDER BY id'), [{ id: 'a' }, { id: 'b' }], 'rows');
      }),
  },
  {
    name: 'transaction rolls back when fn throws and rethrows',
    run: (driver, p) =>
      withDb(driver, `${p}txfail`, async (db) => {
        await db.exec(people);
        await rejects(
          db.transaction(async (tx) => {
            await tx.run('INSERT INTO people VALUES (?, ?, ?)', ['a', 'A', 1]);
            throw new Error('boom');
          }),
          /boom/,
          'rethrow',
        );
        eq(await db.query('SELECT * FROM people'), [], 'rolled back');
        await db.run('INSERT INTO people VALUES (?, ?, ?)', ['b', 'B', 2]);
        eq(await db.query('SELECT id FROM people'), [{ id: 'b' }], 'usable after rollback');
      }),
  },
  {
    name: 'calls outside a transaction wait for it and see committed state',
    run: (driver, p) =>
      withDb(driver, `${p}txiso`, async (db) => {
        await db.exec(people);
        let release: () => void = () => undefined;
        const gate = new Promise<void>((r) => (release = r));
        const tx = db.transaction(async (t) => {
          await t.run('INSERT INTO people VALUES (?, ?, ?)', ['a', 'A', 1]);
          await gate;
          await t.run('INSERT INTO people VALUES (?, ?, ?)', ['b', 'B', 2]);
        });
        const outside = db.query('SELECT count(*) AS n FROM people');
        release();
        await tx;
        eq(await outside, [{ n: 2 }], 'outside read');
      }),
  },
  {
    name: 'tx handle is unusable after the transaction ends',
    run: (driver, p) =>
      withDb(driver, `${p}txstale`, async (db) => {
        let leaked: Parameters<Parameters<LocalDb['transaction']>[0]>[0] | undefined;
        await db.transaction(async (tx) => {
          leaked = tx;
        });
        if (!leaked) fail('no tx');
        await rejects(leaked.query('SELECT 1'), /finished/, 'stale tx');
      }),
  },
  {
    name: 'batch is atomic and nests inside a transaction',
    run: (driver, p) =>
      withDb(driver, `${p}batch`, async (db) => {
        await db.exec(people);
        await rejects(
          db.batch([
            { sql: 'INSERT INTO people VALUES (?, ?, ?)', params: ['a', 'A', 1] },
            { sql: 'INSERT INTO people VALUES (?, ?, ?)', params: ['a', 'dup', 2] },
          ]),
          /UNIQUE/,
          'batch failure',
        );
        eq(await db.query('SELECT * FROM people'), [], 'batch rolled back');
        await db.transaction(async (tx) => {
          await tx.batch([{ sql: 'INSERT INTO people VALUES (?, ?, ?)', params: ['a', 'A', 1] }]);
          await tx.batch([{ sql: 'INSERT INTO people VALUES (?, ?, ?)', params: ['b', 'B', 2] }]);
        });
        eq(await db.query('SELECT id FROM people ORDER BY id'), [{ id: 'a' }, { id: 'b' }], 'nested');
      }),
  },
  {
    name: 'accounts are isolated, persist across reopen, and destroy only their own data',
    run: async (driver, p) => {
      const a = `${p}acct-a`;
      const b = `${p}acct-b`;
      await driver.destroy(a);
      await driver.destroy(b);
      try {
        const dbA = await driver.open(a);
        const dbB = await driver.open(b);
        await dbA.exec(people);
        await dbB.exec(people);
        await dbA.run('INSERT INTO people VALUES (?, ?, ?)', ['1', 'only in A', 1]);
        eq(await dbB.query('SELECT * FROM people'), [], 'B does not see A');
        await rejects(driver.open(a), /already open/, 'double open');
        await dbA.close();
        await rejects(dbA.query('SELECT 1'), /closed/, 'closed handle');

        const again = await driver.open(a);
        eq(await again.query('SELECT name FROM people'), [{ name: 'only in A' }], 'persisted');
        await again.close();

        await dbB.run('INSERT INTO people VALUES (?, ?, ?)', ['2', 'only in B', 2]);
        await driver.destroy(b);
        await rejects(dbB.query('SELECT 1'), /closed/, 'destroy closes open handle');
        const freshB = await driver.open(b);
        eq(await freshB.query("SELECT name FROM sqlite_master WHERE name = 'people'"), [], 'B wiped');
        await freshB.close();

        const stillA = await driver.open(a);
        eq(await stillA.query('SELECT name FROM people'), [{ name: 'only in A' }], 'A untouched');
        await stillA.close();
      } finally {
        await driver.destroy(a);
        await driver.destroy(b);
      }
    },
  },
  {
    name: 'invalid names are rejected',
    run: async (driver) => {
      await rejects(driver.open('../escape'), /Invalid local db name/, 'path');
      await rejects(driver.open(''), /Invalid local db name/, 'empty');
    },
  },
  {
    name: 'migrations apply in order, set user_version and are idempotent',
    run: (driver, p) =>
      withDb(driver, `${p}mig`, async (db) => {
        eq(await userVersion(db), 0, 'fresh');
        eq(await migrate(db, schema.slice(0, 1)), 1, 'to v1');
        await db.run('INSERT INTO a (id) VALUES (1)');
        eq(await migrate(db, schema), 2, 'to v2');
        eq(await migrate(db, schema), 2, 'again');
        eq(await userVersion(db), 2, 'version');
        eq(await db.query('SELECT id, label FROM a'), [{ id: 1, label: null }], 'data kept');
      }),
  },
  {
    name: 'a failing migration rolls back to the previous version',
    run: (driver, p) =>
      withDb(driver, `${p}migfail`, async (db) => {
        const broken: Migration[] = [...schema, { version: 3, sql: 'CREATE TABLE b (x); INSERT INTO nope VALUES (1)' }];
        await rejects(migrate(db, broken), /no such table/, 'fails');
        eq(await userVersion(db), 2, 'stays at v2');
        eq(await db.query("SELECT name FROM sqlite_master WHERE name = 'b'"), [], 'partial step undone');
      }),
  },
  {
    name: 'migrations refuse a newer db and out-of-order lists',
    run: (driver, p) =>
      withDb(driver, `${p}migguard`, async (db) => {
        await migrate(db, schema);
        await rejects(migrate(db, schema.slice(0, 1)), /newer than this app/, 'downgrade');
        await rejects(migrate(db, [{ version: 2, sql: '' }]), /1\.\.n/, 'gap');
      }),
  },
  {
    name: 'FTS5 supports prefix search, ranking and non-Latin scripts',
    run: (driver, p) =>
      withDb(driver, `${p}fts`, async (db) => {
        await db.exec("CREATE VIRTUAL TABLE s USING fts5(id UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2')");
        await db.batch([
          { sql: 'INSERT INTO s VALUES (?, ?)', params: ['1', 'Ravi Kumar Bengaluru'] },
          { sql: 'INSERT INTO s VALUES (?, ?)', params: ['2', 'रवि शर्मा दिल्ली'] },
          { sql: 'INSERT INTO s VALUES (?, ?)', params: ['3', 'José Ravi Ravi'] },
        ]);
        eq(await db.query("SELECT id FROM s WHERE s MATCH 'rav*' ORDER BY rank"), [{ id: '3' }, { id: '1' }], 'prefix and rank');
        eq(await db.query('SELECT id FROM s WHERE s MATCH ?', ['रवि']), [{ id: '2' }], 'Devanagari');
        eq(await db.query('SELECT id FROM s WHERE s MATCH ?', ['jose']), [{ id: '3' }], 'diacritics folded');
      }),
  },
];

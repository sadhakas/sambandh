import { describe, expect, it } from 'vitest';
import { LocalDbError } from '@/db/local';
import { localDbContract } from '@/db/local/contract';
import { nativeDriver } from '@/db/local/native';
import { fakeNativeSqlite } from '@/db/local/native/fake';
import { decodeRows, decodeValue, encodeValue, positional, splitStatements } from '@/db/local/native/wire';
import { LOCAL_MIGRATIONS, migrateLocalSchema, searchContacts, upsertStatement, localTable } from '@/db/schema';

describe('LocalDb contract (Android adapter over the fake plugin bridge)', () => {
  const driver = nativeDriver(fakeNativeSqlite());
  for (const c of localDbContract) it(c.name, () => c.run(driver, 'nat-'));
});

describe('named parameters are rewritten for the native binding API', () => {
  it('turns names into ? in statement order', () => {
    const { sql, params } = positional('SELECT * FROM t WHERE a = :a AND b = @b AND c = $c', {
      ':a': 1,
      '@b': 'x',
      $c: null,
    });
    expect(sql).toBe('SELECT * FROM t WHERE a = ? AND b = ? AND c = ?');
    expect(params).toEqual([1, 'x', null]);
  });

  it('repeats the value of a name used more than once', () => {
    const { sql, params } = positional('WHERE (:org IS NULL OR org_id = :org) AND n = :n', { ':org': 'o1', ':n': 2 });
    expect(sql).toBe('WHERE (? IS NULL OR org_id = ?) AND n = ?');
    expect(params).toEqual(['o1', 'o1', 2]);
  });

  it('accepts keys written without the prefix', () => {
    expect(positional('SELECT :a', { a: 7 }).params).toEqual([7]);
  });

  it('leaves names inside strings, quoted identifiers and comments alone', () => {
    const sql = `SELECT ':a' AS t, "x:b" AS q, [y:c] AS r, \`z:d\` AS s -- :e
      /* :f */ FROM t WHERE g = :g`;
    const out = positional(sql, { ':g': 1 });
    expect(out.params).toEqual([1]);
    expect(out.sql).toContain(`':a'`);
    expect(out.sql).toContain('"x:b"');
    expect(out.sql).toContain('[y:c]');
    expect(out.sql).toContain('-- :e');
    expect(out.sql).toContain('/* :f */');
    expect(out.sql.endsWith('g = ?')).toBe(true);
  });

  it('handles doubled quotes inside a literal', () => {
    const out = positional(`SELECT 'it''s :a' AS t WHERE b = :b`, { ':b': 3 });
    expect(out.sql).toBe(`SELECT 'it''s :a' AS t WHERE b = ?`);
    expect(out.params).toEqual([3]);
  });

  it('refuses a name with no value', () => {
    expect(() => positional('SELECT :missing', { ':other': 1 })).toThrow(/No value for parameter :missing/);
  });

  it('refuses ? mixed with named parameters', () => {
    expect(() => positional('SELECT :a, ?', { ':a': 1 })).toThrow(/cannot be mixed/);
  });

  it('passes positional parameters through untouched', () => {
    expect(positional('SELECT ?, ?', [1, 'a'])).toEqual({ sql: 'SELECT ?, ?', params: [1, 'a'] });
    expect(positional('SELECT 1', undefined)).toEqual({ sql: 'SELECT 1', params: [] });
  });
});

describe('values crossing the bridge', () => {
  it('encodes blobs as base64 and decodes them back to bytes', () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    const wire = encodeValue(bytes);
    expect(wire).toEqual({ blob: 'AAF/gP8=' });
    expect(decodeValue(wire)).toEqual(bytes);
  });

  it('leaves text, numbers and null as they are', () => {
    expect([encodeValue('नमस्ते'), encodeValue(1.5), encodeValue(null)]).toEqual(['नमस्ते', 1.5, null]);
    expect(decodeRows([{ a: 'x', b: 2, c: null, d: { blob: 'AQI=' } }])).toEqual([
      { a: 'x', b: 2, c: null, d: new Uint8Array([1, 2]) },
    ]);
  });

  it('sends only JSON over the bridge', async () => {
    const plugin = fakeNativeSqlite();
    const driver = nativeDriver(plugin);
    const db = await driver.open('wire-json');
    try {
      await db.exec('CREATE TABLE t (id TEXT, photo BLOB)');
      await db.run('INSERT INTO t VALUES (:id, :photo)', { ':id': 'a', ':photo': new Uint8Array([7, 8]) });
      const last = plugin.requests.at(-1);
      expect(last).toEqual({ op: 'run', sql: 'INSERT INTO t VALUES (?, ?)', params: ['a', { blob: 'Bwg=' }] });
      expect(await db.query('SELECT photo FROM t')).toEqual([{ photo: new Uint8Array([7, 8]) }]);
    } finally {
      await driver.destroy('wire-json');
    }
  });
});

describe('the native driver and its plugin', () => {
  it('reports its kind', () => {
    expect(nativeDriver(fakeNativeSqlite()).kind).toBe('native');
  });

  it('refuses a database the plugin did not encrypt', async () => {
    const plugin = fakeNativeSqlite({ cipherVersion: '' });
    const driver = nativeDriver(plugin);
    await expect(driver.open('plain')).rejects.toThrow(/without encryption/);
    expect(plugin.handles()).toEqual([]);
    await expect(driver.open('plain')).rejects.toThrow(LocalDbError);
  });

  it('holds one plugin handle per open account and releases it on close and destroy', async () => {
    const plugin = fakeNativeSqlite();
    const driver = nativeDriver(plugin);
    const a = await driver.open('handles-a');
    const b = await driver.open('handles-b');
    expect(plugin.handles()).toHaveLength(2);
    await a.close();
    expect(plugin.handles()).toHaveLength(1);
    await driver.destroy('handles-b');
    expect(plugin.handles()).toEqual([]);
    await expect(b.query('SELECT 1')).rejects.toThrow(/closed/);
    await driver.destroy('handles-a');
  });

  it('turns a rejected bridge call into a LocalDbError with its result code', async () => {
    const driver = nativeDriver(fakeNativeSqlite());
    const db = await driver.open('bridge-errors');
    try {
      await db.exec('CREATE TABLE t (id TEXT PRIMARY KEY)');
      await db.run('INSERT INTO t VALUES (?)', ['a']);
      const error = await db.run('INSERT INTO t VALUES (?)', ['a']).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LocalDbError);
      expect((error as LocalDbError).message).toMatch(/UNIQUE/);
      expect(((error as LocalDbError).code ?? 0) & 0xff).toBe(19);
    } finally {
      await driver.destroy('bridge-errors');
    }
  });

  it('refuses an invalid account name before reaching the plugin', async () => {
    const plugin = fakeNativeSqlite();
    const driver = nativeDriver(plugin);
    await expect(driver.open('../escape')).rejects.toThrow(/Invalid local db name/);
    await expect(driver.destroy('../escape')).rejects.toThrow(/Invalid local db name/);
    expect(plugin.requests).toEqual([]);
  });
});

describe('scripts are split for the native execSQL (one statement per call)', () => {
  it('splits on top-level semicolons and drops empty tails', () => {
    expect(splitStatements('CREATE TABLE a (id);\n  INSERT INTO a VALUES (1);\n  -- done\n')).toEqual([
      'CREATE TABLE a (id);',
      'INSERT INTO a VALUES (1);',
    ]);
  });

  it('keeps a trigger body whole', () => {
    const trigger = `CREATE TRIGGER t AFTER INSERT ON a BEGIN
  DELETE FROM b WHERE id = new.id;
  INSERT INTO b VALUES (new.id);
END;`;
    expect(splitStatements(`${trigger}\nSELECT 1;`)).toEqual([trigger, 'SELECT 1;']);
  });

  it('ignores semicolons inside literals, identifiers and comments', () => {
    expect(splitStatements(`INSERT INTO a VALUES ('x;y'); -- a;b\n/* c;d */ SELECT "e;f";`)).toEqual([
      `INSERT INTO a VALUES ('x;y');`,
      '-- a;b\n/* c;d */ SELECT "e;f";',
    ]);
  });

  it('does not treat a leading BEGIN or a CASE expression as an unclosed block', () => {
    expect(splitStatements('BEGIN IMMEDIATE')).toEqual(['BEGIN IMMEDIATE']);
    expect(splitStatements('SELECT CASE WHEN a THEN 1 ELSE 2 END; SELECT 2;')).toEqual([
      'SELECT CASE WHEN a THEN 1 ELSE 2 END;',
      'SELECT 2;',
    ]);
  });

  it('splits every local schema migration into statements that end in a semicolon', () => {
    for (const m of LOCAL_MIGRATIONS) {
      const statements = splitStatements(m.sql);
      expect(statements.length, `v${m.version}`).toBeGreaterThan(0);
      for (const s of statements) expect(s.endsWith(';'), `v${m.version}: ${s.slice(0, 40)}`).toBe(true);
    }
  });
});

describe('the real local schema on the Android adapter', () => {
  it('migrates, indexes and searches through the native bridge', async () => {
    const plugin = fakeNativeSqlite();
    const driver = nativeDriver(plugin);
    const db = await driver.open('schema-native');
    try {
      expect(await migrateLocalSchema(db)).toBe(LOCAL_MIGRATIONS.length);
      const contacts = localTable('contacts');
      if (!contacts) throw new Error('no contacts table');
      const now = '2026-10-13T10:00:00+00:00';
      const row = {
        id: 'c1',
        org_id: 'o1',
        full_name: 'Ravi Kumar',
        address: '',
        photo_path: null,
        level_id: null,
        source: 'manual',
        source_ref: null,
        archived: false,
        archived_at: null,
        created_by: null,
        created_at: now,
        updated_at: now,
      };
      const put = upsertStatement(contacts, row);
      await db.run(put.sql, put.params);
      expect(await searchContacts(db, { text: 'rav', orgId: 'o1' })).toEqual([
        { id: 'c1', org_id: 'o1', full_name: 'Ravi Kumar' },
      ]);
      // The trigger bodies survived the split: the FTS index was written by them.
      expect(await db.query('SELECT count(*) AS n FROM contact_search')).toEqual([{ n: 1 }]);
    } finally {
      await driver.destroy('schema-native');
    }
  });
});

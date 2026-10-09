import { LocalDbError, type LocalDb } from './types';

export type Migration = { version: number; sql: string };

/**
 * Applies pending migrations in order, each in its own transaction together with
 * `PRAGMA user_version`, so a failed step leaves the db at the previous version.
 */
export async function migrate(db: LocalDb, migrations: readonly Migration[]): Promise<number> {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new LocalDbError(`Migration versions must be 1..n in order; got ${m.version} at ${i}`);
  });
  const latest = migrations.length;
  const current = await userVersion(db);
  if (current > latest) {
    throw new LocalDbError(`Local db is at version ${current}, newer than this app (${latest})`);
  }
  for (const m of migrations.slice(current)) {
    await db.transaction(async (tx) => {
      await tx.exec(m.sql);
      await tx.exec(`PRAGMA user_version = ${m.version}`);
    });
  }
  return latest;
}

export async function userVersion(db: LocalDb): Promise<number> {
  const [row] = await db.query<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

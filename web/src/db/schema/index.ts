import { migrate, type LocalDb, type Migration } from '@/db/local';
import { v001 } from './v001';
import { v002 } from './v002';
import { v003 } from './v003';
import { v004 } from './v004';
import { v005 } from './v005';
import { v006 } from './v006';

export const LOCAL_MIGRATIONS: readonly Migration[] = [v001, v002, v003, v004, v005, v006];

/** Brings an account's local db to the current schema version. */
export function migrateLocalSchema(db: LocalDb): Promise<number> {
  return migrate(db, LOCAL_MIGRATIONS);
}

export { LOCAL_ONLY_TABLES, LOCAL_TABLES, localTable, type LocalTable, type Source } from './entities';
export { deleteStatement, localUpsertStatement, toLocalRow, upsertStatement, type ServerRow } from './rows';
export { matchQuery, phoneQuery, searchContacts, searchHits, type SearchHit, type SearchOptions } from './search';

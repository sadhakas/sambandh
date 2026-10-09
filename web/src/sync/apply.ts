import type { LocalDbOps, Statement } from '@/db/local';
import { deleteStatement, localTable, upsertStatement, type Source } from '@/db/schema';
import type { Change } from './protocol';
import { rebase } from './outbox';
import { purgeContacts, type DiscardedMutation } from './purge';

export interface Applied {
  /** Contacts purged by `access_revoked` in this page. */
  revoked: string[];
  discarded: DiscardedMutation[];
  /** The account is no longer a member of the pulled org. */
  orgRevoked: boolean;
}

/** Stream entity names that differ from their local table. */
const ALIASES: Readonly<Record<string, string>> = { match_mark: 'match_marks' };

/**
 * Applies one page of changes, in order, inside the caller's transaction. Entities this
 * build does not know are skipped so a newer server cannot break pull. Rows with queued
 * local edits are rebased: the delivered row becomes their base and the edits are re-applied.
 */
export async function applyChanges(tx: LocalDbOps, source: Source, changes: readonly Change[]): Promise<Applied> {
  const out: Applied = { revoked: [], discarded: [], orgRevoked: false };
  let pending: Statement[] = [];
  const written: { table: string; key: string[] }[] = [];
  const flush = async () => {
    if (pending.length) await tx.batch(pending);
    pending = [];
  };

  for (const c of changes) {
    if (c.op === 'access_revoked') {
      if (source !== 'sync') continue;
      if (c.entity === 'org') {
        out.orgRevoked = true;
        continue;
      }
      if (c.entity !== 'contact' || !c.key[0]) continue;
      await flush();
      out.discarded.push(...(await purgeContacts(tx, [c.key[0]])));
      out.revoked.push(c.key[0]);
      continue;
    }
    const t = localTable(ALIASES[c.entity] ?? c.entity);
    if (!t || t.source !== source) continue;
    if (c.op === 'upsert' && c.data) pending.push(upsertStatement(t, c.data));
    else pending.push(deleteStatement(t, c.key));
    if (source === 'sync') written.push({ table: t.table, key: c.key });
  }
  await flush();
  await rebase(tx, written);
  return out;
}

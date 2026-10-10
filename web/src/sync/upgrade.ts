import type { LocalDb } from '@/db/local';
import { SYNC_PROTOCOL } from './protocol';

export interface QueuedCall {
  type: string;
  args: Record<string, unknown>;
}

/** Rewrites a mutation queued for protocol `from` into its protocol `from + 1` form. */
export interface OutboxUpgrade {
  from: number;
  upgrade(m: QueuedCall): QueuedCall;
}

/** One entry per sync protocol bump; a bump that changes no mutation shape still needs an identity step. */
export const OUTBOX_UPGRADES: readonly OutboxUpgrade[] = [];

/**
 * Brings queued mutations written by an older build to `protocol`, one step at a time, in one
 * transaction (§9.2). Ids, order and local effects are kept. A missing step throws and leaves
 * the queue untouched: queued edits are never discarded. Returns how many rows changed.
 */
export async function upgradeOutbox(
  db: LocalDb,
  protocol: number = SYNC_PROTOCOL,
  upgrades: readonly OutboxUpgrade[] = OUTBOX_UPGRADES,
): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx.query<{ id: string; type: string; args: string; protocol: number }>(
      'SELECT id, type, args, protocol FROM outbox WHERE protocol < ? ORDER BY ord',
      [protocol],
    );
    for (const row of rows) {
      let call: QueuedCall = { type: row.type, args: JSON.parse(row.args) as Record<string, unknown> };
      for (let p = row.protocol; p < protocol; p++) {
        const step = upgrades.find((u) => u.from === p);
        if (!step) throw new Error(`no outbox upgrade from protocol ${p}`);
        call = step.upgrade(call);
      }
      await tx.run('UPDATE outbox SET type = ?, args = ?, protocol = ? WHERE id = ?', [
        call.type,
        JSON.stringify(call.args),
        protocol,
        row.id,
      ]);
    }
    return rows.length;
  });
}

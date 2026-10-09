import type { LocalDb, LocalDbOps } from '@/db/local';
import { enqueue, type NewMutation } from '@/sync';

export interface MutationContext {
  db: LocalDb;
  /** The signed-in account; used for UX prechecks only, never written into rows (§6.1). */
  userId: string;
  now?: () => Date;
  /** IANA zone sent with every new reminder (§6.5); defaults to the device zone. */
  timeZone?: () => string;
  /** Called after mutations were queued, e.g. to schedule a push. */
  onQueued?: () => void;
}

export const nowOf = (ctx: MutationContext): Date => ctx.now?.() ?? new Date();

export const deviceTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Runs a user action in one local transaction: prechecks read local state, then the
 * returned mutations are written locally and queued (§3.4). Nothing touches the network.
 */
export async function mutate<T>(
  ctx: MutationContext,
  build: (tx: LocalDbOps) => Promise<{ result: T; mutations: NewMutation[] }>,
): Promise<T> {
  const result = await ctx.db.transaction(async (tx) => {
    const { result, mutations } = await build(tx);
    for (const m of mutations) await enqueue(tx, m, nowOf(ctx));
    return { result, queued: mutations.length };
  });
  if (result.queued > 0) ctx.onQueued?.();
  return result.result;
}

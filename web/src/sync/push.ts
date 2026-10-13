import type { LocalDb } from '@/db/local';
import { SyncError } from './errors';
import { deferMutations, queued, queuedOrgs, settle, type RejectedMutation } from './outbox';
import { SYNC_PROTOCOL } from './protocol';
import { coalesced } from './serial';
import type { PushTransport } from './transport';
import { OUTBOX_UPGRADES, upgradeOutbox, type OutboxUpgrade } from './upgrade';

export type PushEvent =
  /** Queued edits the server refused; their local effect is already undone (§8.4 notice). */
  | { type: 'rejected'; mutations: RejectedMutation[] }
  /** A batch could not be sent; the org is retried after `retryAt`. */
  | { type: 'deferred'; org: string; error: string; retryAt: string };

export interface PushSummary {
  applied: number;
  rejected: number;
  /** Orgs left with queued mutations because of a failure or a pending backoff. */
  deferred: string[];
}

export interface PushEngineOptions {
  db: LocalDb;
  transport: PushTransport;
  /** Mutations per `sync_push` call (server caps at 500). */
  batchSize?: number;
  now?: () => Date;
  /** Delay before attempt `n + 1` after `n` failed attempts. */
  backoffMs?: (attempts: number) => number;
  /** Protocol the transport speaks; older queued mutations are upgraded to it first (§9.2). */
  protocol?: number;
  upgrades?: readonly OutboxUpgrade[];
}

/** Failures that need a new app version: nothing is retried and the queue is kept (§9.2). */
const FATAL: readonly string[] = ['client_too_old', 'native_too_old', 'unsupported_protocol'];

export const defaultBackoffMs = (attempts: number) => Math.min(2_000 * 2 ** (attempts - 1), 5 * 60_000);

/**
 * Sends queued mutations per org in queue order (§3.4, §8.3). Each batch is a prefix of the
 * org's queue; results are settled in one transaction. Retries reuse mutation ids, so a batch
 * whose response was lost is replayed by the server rather than applied twice.
 *
 * Push and pull must not run concurrently on one db: run both through `SyncRunner`.
 */
export class PushEngine {
  private readonly listeners = new Set<(e: PushEvent) => void>();

  /** Pushes everything that is due. A call during a run is coalesced into one follow-up run. */
  readonly push: () => Promise<PushSummary> = coalesced(() => this.run());

  constructor(private readonly opts: PushEngineOptions) {}

  subscribe(listener: (e: PushEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: PushEvent): void {
    for (const l of this.listeners) l(e);
  }

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  private async run(): Promise<PushSummary> {
    const summary: PushSummary = { applied: 0, rejected: 0, deferred: [] };
    await upgradeOutbox(this.opts.db, this.opts.protocol ?? SYNC_PROTOCOL, this.opts.upgrades ?? OUTBOX_UPGRADES);
    for (const org of await queuedOrgs(this.opts.db)) {
      if (!(await this.pushOrg(org, summary))) summary.deferred.push(org);
    }
    return summary;
  }

  /** Returns false if the org still has queued mutations it could not send now. */
  private async pushOrg(org: string, summary: PushSummary): Promise<boolean> {
    const db = this.opts.db;
    for (;;) {
      const batch = await queued(db, org, this.opts.batchSize ?? 100);
      const head = batch[0];
      if (!head) return true;
      if (head.next_attempt_at && head.next_attempt_at > this.now().toISOString()) return false;

      let results;
      try {
        results = await this.opts.transport.push(
          org,
          batch.map((m) => ({ id: m.id, type: m.type, args: m.args })),
        );
      } catch (e) {
        if (e instanceof SyncError && FATAL.includes(e.code)) throw e;
        const error = e instanceof SyncError ? e.code : 'server';
        const retryAt = new Date(this.now().getTime() + (this.opts.backoffMs ?? defaultBackoffMs)(head.attempts + 1));
        await db.transaction((tx) => deferMutations(tx, batch.map((m) => m.id), error, retryAt));
        this.emit({ type: 'deferred', org, error, retryAt: retryAt.toISOString() });
        return false;
      }

      const byId = new Map(results.flatMap((r) => (r.id ? [[r.id, r] as const] : [])));
      const answered = batch.filter((m) => byId.has(m.id));
      const rejected = await db.transaction(async (tx) => {
        const out: RejectedMutation[] = [];
        for (const m of answered) {
          const r = byId.get(m.id)!;
          const rej = await settle(tx, { id: m.id, status: r.status, reason: r.reason, replayed: r.replayed });
          if (rej) out.push(rej);
        }
        return out;
      });
      summary.applied += answered.length - rejected.length;
      summary.rejected += rejected.length;
      if (rejected.length) this.emit({ type: 'rejected', mutations: rejected });
      // A result missing for a queued mutation means a broken response: keep the rest for later.
      if (answered.length < batch.length) return false;
    }
  }
}

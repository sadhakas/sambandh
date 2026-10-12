import type { LocalDb } from '@/db/local';
import { upsertStatement, localTable, type LocalTable, type ServerRow } from '@/db/schema';
import { applyChanges, type Applied } from './apply';
import { MARKS_STREAM, orgStream, readCursor, writeCursor } from './cursor';
import { SyncError } from './errors';
import { wipeOrg, type DiscardedMutation } from './purge';
import { coalesced } from './serial';
import type { PullPage } from './protocol';
import type { OrgMembership, SyncTransport } from './transport';

export type PullEvent =
  /** For each page once it is committed; `start` is where this pull began, so progress = (cursor - start) / (head - start). */
  | { type: 'progress'; stream: string; start: number; cursor: number; head: number }
  /** Queued edits dropped because their data left the account's view; the user must be told (§8.4). */
  | { type: 'discarded'; reason: 'access_revoked'; mutations: DiscardedMutation[] }
  | { type: 'org_removed'; org: string };

export interface SyncSummary {
  /** Orgs pulled, in membership order. */
  orgs: string[];
  /** Orgs wiped because the account left them. */
  removed: string[];
  /** Orgs pulled again from cursor 0 because access was gained (§8.4, T19). */
  refetched: string[];
}

export interface PullEngineOptions {
  db: LocalDb;
  transport: SyncTransport;
  /** Change-log rows per `sync_pull` page (server caps at 1000). */
  pageSize?: number;
}

function table(name: string): LocalTable {
  const t = localTable(name);
  if (!t) throw new Error(`No local table ${name}`);
  return t;
}

const list = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * Changes committed in one transaction during a pull. The browser's OPFS storage pays for every
 * database page a transaction touches, so a first sync commits consecutive pages together:
 * 10,000 contacts apply in ~22 s instead of ~60 s (C3-09, `src/dev/syncBench.ts`).
 */
export const APPLY_CHANGES = 2_000;

const revokesOrg = (page: PullPage) => page.changes.some((c) => c.op === 'access_revoked' && c.entity === 'org');

/**
 * Pulls every org of one account into its local db (§8.1, §8.4): membership refresh, per-org
 * paged pulls with pages and their cursor committed together, access loss purges, a fresh
 * pull from cursor 0 when access was gained, and the per-user match-mark stream.
 */
export class PullEngine {
  private readonly listeners = new Set<(e: PullEvent) => void>();
  /** Runs a full pull. A call during a run is coalesced into one follow-up run. */
  readonly sync: () => Promise<SyncSummary> = coalesced(() => this.run());

  constructor(private readonly opts: PullEngineOptions) {}

  subscribe(listener: (e: PullEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private get db(): LocalDb {
    return this.opts.db;
  }

  private emit(e: PullEvent): void {
    for (const l of this.listeners) l(e);
  }

  private async run(): Promise<SyncSummary> {
    const membership = await this.opts.transport.membership();
    const current = new Set(membership.map((m) => m.org.id));
    const summary: SyncSummary = { orgs: [], removed: [], refetched: [] };

    const known = await this.db.query<{ id: string }>(
      "SELECT id FROM orgs UNION SELECT substr(stream, 5) FROM sync_cursor WHERE stream LIKE 'org:%'",
    );
    for (const { id } of known) {
      if (current.has(id)) continue;
      // Membership changes arrive as explicit events: confirm with the org's own stream.
      const gone = await this.pullOrg(id).catch(async (e: unknown) => {
        if (!(e instanceof SyncError) || e.code !== 'forbidden') throw e;
        await this.removeOrg(id);
        return 'removed' as const;
      });
      if (gone === 'removed') summary.removed.push(id);
    }

    const gained = new Set<string>();
    for (const m of membership) if (await this.refreshMembership(m)) gained.add(m.org.id);

    for (const m of membership) {
      const org = m.org.id;
      const removed = (await this.pullOrg(org)) === 'removed';
      (removed ? summary.removed : summary.orgs).push(org);
      if (gained.has(org)) summary.refetched.push(org);
    }

    await this.pullMarks();
    return summary;
  }

  /**
   * Pulls one org to its head. Returns 'removed' if the account left it (the org is wiped).
   * Consecutive pages are committed together up to APPLY_CHANGES, and the next page is fetched
   * while a batch is applied.
   */
  async pullOrg(org: string): Promise<'ok' | 'removed'> {
    const stream = orgStream(org);
    const start = await readCursor(this.db, stream);
    const fetch = (cursor: number) => {
      const page = this.opts.transport.pull(org, cursor, this.pageSize);
      // Awaited below unless the pull stops first (error, org removed); never left unhandled.
      page.catch(() => undefined);
      return page;
    };
    let next: Promise<PullPage> | null = fetch(start);
    while (next) {
      const pages: PullPage[] = [];
      let size = 0;
      let failure: { error: unknown } | null = null;
      while (next && size < APPLY_CHANGES) {
        try {
          const page: PullPage = await next;
          pages.push(page);
          size += page.changes.length;
          next = page.has_more && !revokesOrg(page) ? fetch(page.next_cursor) : null;
        } catch (error) {
          if (!pages.length) throw error;
          // Keep what arrived before the failure.
          failure = { error };
          next = null;
        }
      }
      if ((await this.commitPages(org, stream, start, pages)) === 'removed') return 'removed';
      if (failure) throw failure.error;
    }
    return 'ok';
  }

  /** Commits pages together; if that fails, one by one, so the pages before a bad one are kept. */
  private async commitPages(org: string, stream: string, start: number, pages: readonly PullPage[]): Promise<'ok' | 'removed'> {
    let applied: Applied | null = null;
    try {
      applied = await this.commit(org, stream, pages);
    } catch (e) {
      if (pages.length === 1) throw e;
    }
    if (applied) return this.committed(org, stream, start, pages, applied);
    for (const page of pages) {
      if (this.committed(org, stream, start, [page], await this.commit(org, stream, [page])) === 'removed') return 'removed';
    }
    return 'ok';
  }

  /** Applies pages and the cursor after the last one in one transaction, or nothing. */
  private commit(org: string, stream: string, pages: readonly PullPage[]): Promise<Applied> {
    const last = pages[pages.length - 1]!;
    return this.db.transaction(async (tx) => {
      const result = await applyChanges(tx, 'sync', pages.flatMap((p) => p.changes));
      if (result.orgRevoked) result.discarded.push(...(await wipeOrg(tx, org)));
      else await writeCursor(tx, stream, last.next_cursor);
      return result;
    });
  }

  private committed(org: string, stream: string, start: number, pages: readonly PullPage[], applied: Applied): 'ok' | 'removed' {
    this.report(applied);
    if (applied.orgRevoked) {
      this.emit({ type: 'org_removed', org });
      return 'removed';
    }
    for (const page of pages) this.emit({ type: 'progress', stream, start, cursor: page.next_cursor, head: page.head });
    return 'ok';
  }

  /** Pulls this account's match marks (one stream across orgs). */
  async pullMarks(): Promise<void> {
    const start = await readCursor(this.db, MARKS_STREAM);
    for (let cursor = start; ; ) {
      const page = await this.opts.transport.pullMarks(cursor, this.pageSize);
      await this.db.transaction(async (tx) => {
        await applyChanges(tx, 'marks', page.changes);
        await writeCursor(tx, MARKS_STREAM, page.next_cursor);
      });
      cursor = page.next_cursor;
      this.emit({ type: 'progress', stream: MARKS_STREAM, start, cursor, head: page.head });
      if (!page.has_more) return;
    }
  }

  private get pageSize(): number {
    return this.opts.pageSize ?? 500;
  }

  private report(applied: Applied): void {
    if (applied.discarded.length) {
      this.emit({ type: 'discarded', reason: 'access_revoked', mutations: applied.discarded });
    }
  }

  private async removeOrg(org: string): Promise<void> {
    const discarded = await this.db.transaction((tx) => wipeOrg(tx, org));
    this.report({ revoked: [], discarded, orgRevoked: true });
    this.emit({ type: 'org_removed', org });
  }

  /**
   * Replaces the org's read-sourced rows. When the account gained a role on a pool it already
   * knew, resets the org cursor: the change log does not backfill, so the org is pulled from 0.
   */
  private refreshMembership(m: OrgMembership): Promise<boolean> {
    const org = m.org.id;
    return this.db.transaction(async (tx) => {
      const before = new Set(
        (await tx.query<{ pool_id: string }>('SELECT pool_id FROM my_pool_roles WHERE org_id = ?', [org])).map(
          (r) => r.pool_id,
        ),
      );
      const known = new Set(
        (await tx.query<{ id: string }>('SELECT id FROM pools WHERE org_id = ?', [org])).map((r) => r.id),
      );
      const roles = m.pools.filter((p) => p.role !== null);
      const gained = roles.some((p) => !before.has(p.pool_id) && known.has(p.pool_id));
      const poolIds = [...new Set([...known, ...m.pools.map((p) => p.pool_id)])];
      const rows = (name: string, data: readonly ServerRow[]) => data.map((r) => upsertStatement(table(name), r));

      await tx.batch([
        upsertStatement(table('orgs'), m.org),
        { sql: 'DELETE FROM org_members WHERE org_id = ?', params: [org] },
        { sql: 'DELETE FROM former_members WHERE org_id = ?', params: [org] },
        { sql: `DELETE FROM pool_members WHERE pool_id IN (${list(poolIds.length)})`, params: poolIds },
        { sql: 'DELETE FROM my_pool_roles WHERE org_id = ?', params: [org] },
        ...rows('org_members', m.members),
        ...rows('former_members', m.former),
        ...rows('pool_members', m.poolMembers),
        ...roles.map((p) => ({
          sql: 'INSERT INTO my_pool_roles (pool_id, org_id, role, implicit) VALUES (?, ?, ?, ?)',
          params: [p.pool_id, org, p.role, p.implicit ? 1 : 0],
        })),
      ]);
      // Reset in the same transaction, so a crash before the pull cannot lose the gain.
      if (gained) await writeCursor(tx, orgStream(org), 0);
      return gained;
    });
  }
}

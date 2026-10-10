import type { SupabaseClient } from '@supabase/supabase-js';
import type { LocalDbOps } from '@/db/local';
import { readableContact } from '@/mutations/access';
import { fail, MutationError, type MutationErrorCode } from '@/mutations/errors';
import { SyncError, syncError } from '@/sync/errors';
import { normaliseEmail, normalisePhone } from './normalise';

export type MarkRequest =
  | { id: string; kind: 'not_same_person'; contact_a: string; contact_b: string }
  | { id: string; kind: 'ignore_value'; value: string };

/** Server calls for marks. They are not pushable (T27): set and clear are online RPCs. */
export interface MarkTransport {
  /** Returns the stored mark's id (an existing mark's id for a repeated pair or value). */
  set(mark: MarkRequest): Promise<string>;
  clear(id: string): Promise<void>;
}

export type MatchMark = {
  id: string;
  kind: 'not_same_person' | 'ignore_value';
  contact_a: string | null;
  contact_b: string | null;
  value: string | null;
  created_at: string;
};

const REFUSALS: readonly MutationErrorCode[] = ['not_found', 'forbidden', 'invalid_value', 'invalid_mark'];

export function supabaseMarks(client: SupabaseClient): MarkTransport {
  async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    let res: Awaited<ReturnType<typeof client.rpc>>;
    try {
      res = await client.rpc(fn, args);
    } catch {
      throw new SyncError('offline');
    }
    if (res.error) {
      const refusal = REFUSALS.find((r) => r === res.error?.message);
      throw refusal ? new MutationError(refusal) : syncError(res.error);
    }
    return res.data;
  }
  return {
    async set(m) {
      const id = await rpc('set_match_mark', {
        p_id: m.id,
        p_kind: m.kind,
        p_contact_a: m.kind === 'not_same_person' ? m.contact_a : null,
        p_contact_b: m.kind === 'not_same_person' ? m.contact_b : null,
        p_value: m.kind === 'ignore_value' ? m.value : null,
      });
      if (typeof id !== 'string') throw new SyncError('server');
      return id;
    },
    async clear(id) {
      await rpc('clear_match_mark', { p_id: id });
    },
  };
}

export interface MatchMarksOptions {
  db: LocalDbOps;
  transport: MarkTransport;
  /** Pulls the marks stream (`PullEngine.pullMarks`), so a change shows locally at once. */
  pull: () => Promise<void>;
}

/** Per-account "not the same person" and "ignore for matching" marks (§3.8). */
export class MatchMarks {
  constructor(private readonly opts: MatchMarksOptions) {}

  /** Both contacts must be held by this account (UX precheck; the server checks read access). */
  async notSamePerson(contactA: string, contactB: string): Promise<string> {
    if (contactA === contactB) fail('invalid_mark');
    await readableContact(this.opts.db, contactA);
    await readableContact(this.opts.db, contactB);
    return this.set({ id: crypto.randomUUID(), kind: 'not_same_person', contact_a: contactA, contact_b: contactB });
  }

  /** A shared phone (international form) or inbox that should never link contacts. */
  async ignoreValue(value: string): Promise<string> {
    const normalised = value.includes('@') ? normaliseEmail(value) : normalisePhone(value, null);
    if (normalised === null) fail('invalid_value');
    return this.set({ id: crypto.randomUUID(), kind: 'ignore_value', value: normalised });
  }

  async clear(id: string): Promise<void> {
    await this.opts.transport.clear(id);
    await this.refresh();
  }

  forContact(contactId: string): Promise<MatchMark[]> {
    return this.opts.db.query<MatchMark>(
      "SELECT * FROM match_marks WHERE kind = 'not_same_person' AND ? IN (contact_a, contact_b) ORDER BY id",
      [contactId],
    );
  }

  ignored(): Promise<MatchMark[]> {
    return this.opts.db.query<MatchMark>("SELECT * FROM match_marks WHERE kind = 'ignore_value' ORDER BY value");
  }

  private async set(mark: MarkRequest): Promise<string> {
    const id = await this.opts.transport.set(mark);
    await this.refresh();
    return id;
  }

  // The server already holds the change; if this pull fails the next sync delivers it.
  private async refresh(): Promise<void> {
    await this.opts.pull().catch(() => undefined);
  }
}

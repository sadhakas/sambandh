import { createContact, MutationError, type MutationContext } from '@/mutations';
import type { NoticeInput } from '@/runtime/notices';
import { capturePool, type CaptureScope } from './pool';
import type { QuickCapture, QuickCapturePlugin } from './plugin';

export interface QuickCapturesOptions {
  plugin: QuickCapturePlugin;
  notices: { push(input: NoticeInput): unknown };
  /** Opens an in-app path. */
  open: (path: string) => void;
}

export interface CaptureTarget {
  accountId: string;
  ctx: MutationContext;
  scope: CaptureScope;
}

/**
 * Turns what the home screen widget took down into contacts (§3.4): each capture of the open
 * account becomes a local contact plus an outbox entry, exactly as the entry form saves one,
 * and only then leaves the phone's queue. A capture that cannot be added stays queued.
 */
export class QuickCaptures {
  private chain: Promise<void> = Promise.resolve();
  private draft: QuickCapture | null = null;

  constructor(private readonly opts: QuickCapturesOptions) {}

  /** The accounts on this device changed: the widget follows, and a removed account's captures go (§1.9). */
  setAccounts(active: string | null, all: readonly string[]): void {
    // An app from before the widget has no such plugin; there is nothing to tell it.
    void this.opts.plugin.setAccounts({ active, all: [...all] }).catch(() => undefined);
  }

  /** Adds the account's waiting captures; runs are queued, never side by side. */
  drain(target: CaptureTarget): Promise<void> {
    const next = this.chain.then(() => this.run(target));
    this.chain = next.catch(() => undefined);
    return this.chain;
  }

  /** The capture handed to the entry form by "Review"; the form shows it once. */
  get handoff(): QuickCapture | null {
    return this.draft;
  }

  clearHandoff(): void {
    this.draft = null;
  }

  private async run({ accountId, ctx, scope }: CaptureTarget): Promise<void> {
    const { plugin, notices, open } = this.opts;
    const captures = (await plugin.pending()).captures.filter((c) => c.accountId === accountId);
    if (captures.length === 0) return;
    const done: string[] = [];
    const added: QuickCapture[] = [];
    let waiting = 0;
    for (const capture of captures) {
      // Added by a run that was cut short before the phone's queue heard of it.
      if ((await ctx.db.query('SELECT 1 FROM contacts WHERE id = ?', [capture.id])).length > 0) {
        done.push(capture.id);
        continue;
      }
      const poolId = await capturePool(ctx.db, scope);
      if (!poolId) {
        waiting++;
        continue;
      }
      try {
        await createContact(ctx, {
          id: capture.id,
          poolId,
          fullName: capture.name,
          about: capture.about,
          phones: capture.phone.trim() ? [{ value: capture.phone }] : [],
        });
        done.push(capture.id);
        added.push(capture);
      } catch (e) {
        if (e instanceof MutationError && e.code === 'duplicate_phone') this.offerReview(capture);
        else waiting++;
      }
    }
    if (done.length > 0) await plugin.remove({ ids: done });
    const first = added[0];
    if (added.length === 1 && first) {
      notices.push({
        kind: 'info',
        text: `${first.name} added from quick capture`,
        action: { label: 'Open', run: () => open(`/contacts/${first.id}`) },
      });
    } else if (added.length > 1) {
      notices.push({ kind: 'info', text: `${added.length} contacts added from quick capture` });
    }
    if (waiting > 0) {
      notices.push({
        kind: 'warning',
        text:
          waiting === 1
            ? 'A quick capture is waiting: open an organisation where you can add contacts.'
            : `${waiting} quick captures are waiting: open an organisation where you can add contacts.`,
      });
    }
  }

  /** The number is another contact's: nothing is added; the entry form takes over if asked. */
  private offerReview(capture: QuickCapture): void {
    const { plugin, notices, open } = this.opts;
    notices.push({
      kind: 'warning',
      text: `Quick capture “${capture.name}” was not added: another contact already has ${capture.phone.trim()}.`,
      action: {
        label: 'Review',
        run: () => {
          this.draft = capture;
          void plugin.remove({ ids: [capture.id] }).catch(() => undefined);
          open('/contacts/new');
        },
      },
    });
  }
}

import type { SyncSummary, PullEngine } from './engine';
import type { PushEngine, PushSummary } from './push';
import { coalesced } from './serial';

export interface SyncRunSummary {
  push: PushSummary;
  pull: SyncSummary;
}

/**
 * The single entry point for syncing one account: push the queue, then pull. Serialising
 * both keeps a pull from refreshing a row's base while its pushed edit is being settled.
 */
export class SyncRunner {
  readonly run: () => Promise<SyncRunSummary> = coalesced(async () => {
    const push = await this.pusher.push();
    const pull = await this.puller.sync();
    return { push, pull };
  });

  constructor(
    private readonly pusher: PushEngine,
    private readonly puller: PullEngine,
  ) {}
}

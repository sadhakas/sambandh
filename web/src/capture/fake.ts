import type { QuickCapture, QuickCapturePlugin } from './plugin';

export interface FakeQuickCapture extends QuickCapturePlugin {
  /** The widget's sheet saved one. */
  save(capture: QuickCapture): void;
  readonly queue: readonly QuickCapture[];
  readonly active: string | null;
}

/** The native capture queue without a phone. */
export function fakeQuickCapture(): FakeQuickCapture {
  let queue: QuickCapture[] = [];
  let active: string | null = null;
  return {
    setAccounts(options) {
      active = options.active;
      queue = queue.filter((c) => options.all.includes(c.accountId));
      return Promise.resolve();
    },
    pending() {
      return Promise.resolve({ captures: queue.map((c) => ({ ...c })) });
    },
    remove({ ids }) {
      queue = queue.filter((c) => !ids.includes(c.id));
      return Promise.resolve();
    },
    save(capture) {
      queue.push(capture);
    },
    get queue() {
      return queue;
    },
    get active() {
      return active;
    },
  };
}

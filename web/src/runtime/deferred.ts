/**
 * Actions that cannot be undone on the server run a few seconds late, so "Undo" can cancel them:
 * the screen hides the thing at once, and the action commits when the time is up, when the page
 * is hidden or closed, or when `flush` is called.
 */
export class DeferredActions {
  private readonly pending = new Map<string, { timer: ReturnType<typeof setTimeout>; commit: () => void }>();
  private readonly listeners = new Set<() => void>();
  private snapshot: ReadonlySet<string> = new Set();

  /** Keys waiting to commit; a stable object between changes. */
  get keys(): ReadonlySet<string> {
    return this.snapshot;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  schedule(key: string, commit: () => void, ms: number): void {
    this.flush(key);
    this.pending.set(key, { commit, timer: setTimeout(() => this.flush(key), ms) });
    this.changed();
  }

  /** Undo: drops the action without running it. True when it was still waiting. */
  cancel(key: string): boolean {
    const p = this.pending.get(key);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pending.delete(key);
    this.changed();
    return true;
  }

  /** Runs one waiting action now, or all of them. */
  flush(key?: string): void {
    const keys = key === undefined ? [...this.pending.keys()] : [key];
    let any = false;
    for (const k of keys) {
      const p = this.pending.get(k);
      if (!p) continue;
      clearTimeout(p.timer);
      this.pending.delete(k);
      any = true;
      p.commit();
    }
    if (any) this.changed();
  }

  private changed(): void {
    this.snapshot = new Set(this.pending.keys());
    for (const l of this.listeners) l();
  }
}

export const deferred = new DeferredActions();

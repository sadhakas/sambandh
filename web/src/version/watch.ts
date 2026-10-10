import type { VersionGate } from './gate';
import type { ServiceWorkerUpdates } from './sw';

/** The parts of `document` used to notice the app coming to the foreground. */
export interface ForegroundTarget {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface WatchVersionOptions {
  gate: VersionGate;
  sw: ServiceWorkerUpdates;
  target: ForegroundTarget;
}

/**
 * Checks the minimum version and looks for a new build at start and on every foreground
 * (§0.3, §9.1). Once an update is required it also looks for the new build at once, so the
 * forced-update screen can offer the reload. Returns a stop function.
 */
export function watchVersion({ gate, sw, target }: WatchVersionOptions): () => void {
  const checkAll = () => {
    void gate.check();
    void sw.check();
  };
  const onVisibility = () => {
    if (target.visibilityState === 'visible') checkAll();
  };
  let blocked = gate.blocked();
  const unsubscribe = gate.subscribe(() => {
    if (gate.blocked() && !blocked) void sw.check();
    blocked = gate.blocked();
  });
  target.addEventListener('visibilitychange', onVisibility);
  checkAll();
  return () => {
    unsubscribe();
    target.removeEventListener('visibilitychange', onVisibility);
  };
}

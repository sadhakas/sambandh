/** Releases a held lock. */
export type Release = () => void;

/**
 * One tab per account: the OPFS pool holds exclusive file handles, so a second tab cannot
 * open the same account's database.
 */
export interface TabLock {
  /** The lock if free now, else null. */
  tryAcquire(name: string): Promise<Release | null>;
  /** Waits for the lock; rejects with an AbortError when `signal` aborts first. */
  acquire(name: string, signal: AbortSignal): Promise<Release>;
}

function hold(resolve: (release: Release) => void): Promise<void> {
  return new Promise<void>((release) => resolve(release));
}

/** Web Locks; without them (old browsers) every lock is granted. */
export function webTabLock(locks: LockManager | undefined = globalThis.navigator?.locks): TabLock {
  if (!locks) return noTabLock;
  return {
    tryAcquire: (name) =>
      new Promise((resolve, reject) => {
        locks
          .request(name, { ifAvailable: true }, (lock) => (lock ? hold(resolve) : resolve(null)))
          .catch(reject);
      }),
    acquire: (name, signal) =>
      new Promise((resolve, reject) => {
        locks.request(name, { signal }, () => hold(resolve)).catch(reject);
      }),
  };
}

export const noTabLock: TabLock = {
  tryAcquire: () => Promise.resolve(() => undefined),
  acquire: () => Promise.resolve(() => undefined),
};

export const accountLockName = (accountId: string) => `sambandh-account-${accountId}`;

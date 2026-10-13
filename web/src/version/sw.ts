import type { BuildUpdates } from './updates';

/** The parts of a service worker registration used here. */
export interface SwRegistration {
  update(): Promise<unknown>;
}

export interface SwHandlers {
  /** A new build is installed and waiting. */
  onNeedRefresh(): void;
  onRegistered(registration: SwRegistration | undefined): void;
}

/** Registers the service worker; the returned function activates a waiting build (reload = true reloads). */
export type SwRegistrar = (handlers: SwHandlers) => (reload?: boolean) => Promise<void>;

export interface SwState {
  /** A new build is ready; `apply` reloads into it (§0.3 "Update available, reload"). */
  available: boolean;
}

/** Tracks PWA updates delivered by the service worker. */
export class ServiceWorkerUpdates implements BuildUpdates {
  private readonly listeners = new Set<(s: SwState) => void>();
  private current: SwState = { available: false };
  private registration: SwRegistration | undefined;
  private readonly activate: (reload?: boolean) => Promise<void>;

  constructor(register: SwRegistrar) {
    this.activate = register({
      onNeedRefresh: () => this.set({ available: true }),
      onRegistered: (r) => (this.registration = r),
    });
  }

  get state(): SwState {
    return this.current;
  }

  subscribe(listener: (s: SwState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Asks the server for a newer build; failures (offline) are ignored. */
  async check(): Promise<void> {
    try {
      await this.registration?.update();
    } catch {
      // Checked again on the next foreground.
    }
  }

  /** Switches to the waiting build and reloads; local data and the outbox stay in the local db. */
  apply(): Promise<void> {
    return this.activate(true);
  }

  private set(next: SwState): void {
    this.current = next;
    for (const l of this.listeners) l(next);
  }
}

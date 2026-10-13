import type { ForegroundTarget } from '@/version';
import type { AppStateListener, AppStatePlugin } from './plugin';

/**
 * One foreground signal for the Android app: the page's own visibility and Capacitor's app
 * state together, so the dialer opening over the app, the recents switcher and the screen going
 * off all read as "not in the foreground" (§6.3, §8.5, §9.1). Listeners hear only real changes,
 * so a resume that both sources report once stays one event.
 */
export class AppForeground implements ForegroundTarget {
  private readonly listeners = new Set<() => void>();
  private active = true;
  private shown: DocumentVisibilityState;
  private handle: Promise<AppStateListener> | null = null;
  private readonly onPage = () => this.update(this.page.visibilityState, this.active);
  private readonly onApp = ({ isActive }: { isActive: boolean }) => this.update(this.page.visibilityState, isActive);

  constructor(
    private readonly page: ForegroundTarget,
    private readonly app: AppStatePlugin,
  ) {
    this.shown = page.visibilityState;
  }

  get visibilityState(): DocumentVisibilityState {
    return this.shown === 'visible' && this.active ? 'visible' : 'hidden';
  }

  /** Starts listening to both sources; returns a stop function. */
  start(): () => void {
    this.page.addEventListener('visibilitychange', this.onPage);
    this.handle = this.app.addListener('appStateChange', this.onApp);
    const handle = this.handle;
    return () => {
      this.page.removeEventListener('visibilitychange', this.onPage);
      this.handle = null;
      void handle.then((h) => h.remove()).catch(() => undefined);
    };
  }

  addEventListener(_type: 'visibilitychange', listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'visibilitychange', listener: () => void): void {
    this.listeners.delete(listener);
  }

  private update(shown: DocumentVisibilityState, active: boolean): void {
    const before = this.visibilityState;
    this.shown = shown;
    this.active = active;
    if (this.visibilityState !== before) for (const l of [...this.listeners]) l();
  }
}

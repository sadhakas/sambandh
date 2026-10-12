import { isIos, isStandalone, type PlatformEnv } from './platform';

/** Chrome's install prompt event, not in the DOM typings. */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * How this device can install the app: already installed, the browser's own prompt
 * (Android Chrome, desktop Chromium), Share then Add to Home Screen (iPhone and iPad), or the
 * browser menu (everything else, and Chrome before it offers the prompt).
 */
export type InstallState = 'installed' | 'prompt' | 'ios' | 'manual';

export interface InstallTarget {
  addEventListener(type: string, listener: (e: Event) => void): void;
  removeEventListener(type: string, listener: (e: Event) => void): void;
}

export class InstallPrompt {
  private deferred: BeforeInstallPromptEvent | null = null;
  private installed = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly env: PlatformEnv,
    private readonly target: InstallTarget,
  ) {}

  get state(): InstallState {
    if (this.installed || isStandalone(this.env)) return 'installed';
    if (this.deferred) return 'prompt';
    return isIos(this.env) ? 'ios' : 'manual';
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Keeps Chrome's prompt for the Install button instead of its own mini bar. Start early: it fires once per load. */
  start(): () => void {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      this.deferred = e as BeforeInstallPromptEvent;
      this.emit();
    };
    const onInstalled = () => {
      this.deferred = null;
      this.installed = true;
      this.emit();
    };
    this.target.addEventListener('beforeinstallprompt', onPrompt);
    this.target.addEventListener('appinstalled', onInstalled);
    return () => {
      this.target.removeEventListener('beforeinstallprompt', onPrompt);
      this.target.removeEventListener('appinstalled', onInstalled);
    };
  }

  /** Shows the browser's install dialog; it can be used only once. */
  async install(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const event = this.deferred;
    if (!event) return 'unavailable';
    this.deferred = null;
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      if (outcome === 'accepted') this.installed = true;
      return outcome;
    } catch {
      return 'unavailable';
    } finally {
      this.emit();
    }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

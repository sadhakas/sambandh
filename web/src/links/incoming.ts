import type { AppUrlPlugin } from './plugin';
import { appLinkPath } from './route';

/** Capacitor can deliver the link the app started with twice: as the launch URL and as an event. */
const SAME_LINK_MS = 2000;

/**
 * Opens the website links Android hands to the app on the matching in-app screen: the link the
 * app was started with, then each one that arrives while it runs.
 */
export class IncomingLinks {
  constructor(
    private readonly plugin: AppUrlPlugin,
    private readonly origin: string | null,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Starts listening; `open` gets the in-app path. Returns a stop function. */
  start(open: (path: string) => void): () => void {
    let stopped = false;
    let last: { url: string; at: number } | null = null;
    const handle = (url: string | undefined) => {
      if (stopped || !url) return;
      if (last && last.url === url && this.now() - last.at < SAME_LINK_MS) return;
      const path = appLinkPath(url, this.origin);
      if (!path) return;
      last = { url, at: this.now() };
      open(path);
    };
    const listener = this.plugin.addListener('appUrlOpen', (event) => handle(event.url));
    void this.plugin.getLaunchUrl().then(
      (launch) => handle(launch?.url),
      () => undefined,
    );
    return () => {
      stopped = true;
      void listener.then(
        (l) => l.remove(),
        () => undefined,
      );
    };
  }
}

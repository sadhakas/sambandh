import type { BackButtonPlugin } from './plugin';

/**
 * Android's back gesture in the app: back through the app's own screens, and out of the app from
 * the first one. Without a listener, Capacitor does the first but nothing on the first screen, so
 * the gesture never left the app.
 */
export class BackButton {
  constructor(private readonly plugin: BackButtonPlugin) {}

  /** Starts handling the gesture; returns a stop function. */
  start(history: { back(): void }): () => void {
    const listener = this.plugin.addListener('backButton', ({ canGoBack }) => {
      if (canGoBack) history.back();
      else void this.plugin.minimizeApp().catch(() => undefined);
    });
    return () =>
      void listener.then(
        (l) => l.remove(),
        () => undefined,
      );
  }
}

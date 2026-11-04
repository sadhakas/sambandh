/** A listener the Capacitor bridge hands back; removing it is asynchronous. */
export interface AppUrlListener {
  remove(): Promise<void>;
}

/**
 * The part of Capacitor's `App` plugin that delivers the website links Android hands to the app
 * (App Links): the one the app was started with, and each one that arrives while it runs.
 */
export interface AppUrlPlugin {
  getLaunchUrl(): Promise<{ url: string } | undefined>;
  addListener(event: 'appUrlOpen', listener: (event: { url: string }) => void): Promise<AppUrlListener>;
}

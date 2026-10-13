/** A listener the Capacitor bridge hands back; removing it is asynchronous. */
export interface AppStateListener {
  remove(): Promise<void>;
}

/**
 * The part of Capacitor's `App` plugin the shell needs: whether the app is in the foreground.
 * An Android WebView does not reliably fire `visibilitychange` when the activity is paused
 * (the dialer opening over it, §6.3), so the app state is the signal that counts there.
 */
export interface AppStatePlugin {
  addListener(
    event: 'appStateChange',
    listener: (state: { isActive: boolean }) => void,
  ): Promise<AppStateListener>;
}

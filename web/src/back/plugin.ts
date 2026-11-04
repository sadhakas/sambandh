/** A listener the Capacitor bridge hands back; removing it is asynchronous. */
export interface BackButtonListener {
  remove(): Promise<void>;
}

/**
 * The part of Capacitor's `App` plugin that handles Android's back gesture and back button. Once
 * a `backButton` listener exists, the plugin leaves the whole decision to it.
 */
export interface BackButtonPlugin {
  addListener(event: 'backButton', listener: (event: { canGoBack: boolean }) => void): Promise<BackButtonListener>;
  /** Moves the app to the background, as Android does with an app whose first screen is left. */
  minimizeApp(): Promise<void>;
}

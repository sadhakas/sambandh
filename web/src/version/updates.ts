/** Where a newer APK's download stands (§0.3 "download and install update"); Android only. */
export type AppDownloadStatus = 'available' | 'downloading' | 'not_allowed' | 'offline' | 'failed';

export interface AppDownload {
  /** The release's web version, shown to the user. */
  version: string;
  status: AppDownloadStatus;
  /** The APK's address from the signed release, for the browser when the app cannot fetch it. */
  url?: string;
}

export interface UpdatesState {
  /** A new web build is ready; `apply` switches to it (§0.3 "Update available, reload"). */
  available: boolean;
  /** A newer APK is published; absent in the PWA. */
  app?: AppDownload | null;
}

/**
 * How this build finds and applies a newer one: the service worker in the PWA, signed
 * over-the-air bundles and the APK in the Android app. Local data and queued edits live in the
 * local db, outside any build, so applying an update never touches them (§9.2).
 */
export interface BuildUpdates {
  readonly state: UpdatesState;
  subscribe(listener: (s: UpdatesState) => void): () => void;
  /** Looks for a newer build; failures (offline) are ignored and retried on the next foreground. */
  check(): Promise<void>;
  /** Switches to the build that is ready. */
  apply(): Promise<void>;
  /** Downloads the newer APK and hands it to the installer. */
  installApp?(): Promise<void>;
  /** The running build started; a build on trial is kept rather than rolled back. */
  confirm?(): Promise<void>;
}

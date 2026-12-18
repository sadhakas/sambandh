/** What the home screen widget's sheet took down: a name, and a phone and an about line if given. */
export interface QuickCapture {
  /** Generated on the phone when it was saved; becomes the contact's id, so adding it twice cannot happen. */
  id: string;
  /** The account that was active on the phone when it was saved (§1.9). */
  accountId: string;
  name: string;
  phone: string;
  about: string;
}

/**
 * The native side of quick capture (`app.sambandh.capture`): the widget's sheet saves what was
 * typed on the phone, sealed, without starting the web app; the web app takes it from there the
 * next time it runs. Only JSON crosses the bridge.
 */
export interface QuickCapturePlugin {
  /** Who the widget captures for (null: nobody, it asks to open the app) and whose captures are kept at all. */
  setAccounts(options: { active: string | null; all: string[] }): Promise<void>;
  pending(): Promise<{ captures: QuickCapture[] }>;
  remove(options: { ids: string[] }): Promise<void>;
}

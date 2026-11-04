/** The website paths the Android app answers (AndroidManifest.xml): emailed sign-in links and invites. */
export const APP_LINK_PATHS = ['/auth/callback', '/invite'] as const;

/**
 * Where an incoming link takes the app: its path, query and fragment, when it is a link to this
 * deployment's website on one of the paths above; null for anything else.
 */
export function appLinkPath(link: string, origin: string | null): string | null {
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const path = APP_LINK_PATHS.find((p) => p === url.pathname);
  return path ? `${path}${url.search}${url.hash}` : null;
}

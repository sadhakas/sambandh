import { config } from './env';
import { isNativeApp } from './native';

/**
 * The origin for links that leave this device (invite links, the return address in sign-in mail).
 * The PWA is served from its own origin. The Android app runs at `https://localhost`, which opens
 * nothing on anyone else's device, so it uses the website's address set at build time; null when
 * the build has none (a debug build without `VITE_PUBLIC_URL`).
 */
export function publicOrigin(opts: { native: boolean; configured: string | null; current: string }): string | null {
  if (!opts.native) return opts.current;
  if (!opts.configured) return null;
  try {
    const url = new URL(opts.configured);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** `publicOrigin` for this build and page. */
export function appPublicOrigin(): string | null {
  return publicOrigin({ native: isNativeApp(), configured: config.publicUrl(), current: location.origin });
}

import { isNativeApp } from '@/lib/native';
import { appPublicOrigin } from '@/lib/origin';
import { capacitorAppUrls } from './capacitor';
import { IncomingLinks } from './incoming';

/** Website links opened in the app: the Android app receives them; the PWA is the website itself. */
export function appIncomingLinks(native = isNativeApp()): IncomingLinks | null {
  return native ? new IncomingLinks(capacitorAppUrls(), appPublicOrigin()) : null;
}

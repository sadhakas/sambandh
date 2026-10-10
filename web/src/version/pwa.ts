import { registerSW } from 'virtual:pwa-register';
import type { SwRegistrar } from './sw';

/** The vite-plugin-pwa registration (browser build only; tests use a fake registrar). */
export const pwaRegistrar: SwRegistrar = (h) =>
  registerSW({
    immediate: true,
    onNeedRefresh: h.onNeedRefresh,
    onRegisteredSW: (_url, registration) => h.onRegistered(registration),
  });

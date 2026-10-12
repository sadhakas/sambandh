/** The web app manifest (§0.2: installable on Android and iOS). */
import type { ManifestOptions } from 'vite-plugin-pwa';

export const THEME_COLOR = '#0f766e';

export const manifest: Partial<ManifestOptions> = {
  id: '/',
  name: 'Sambandh',
  short_name: 'Sambandh',
  description: 'Contacts, notes and reminders for your organisation, offline first.',
  lang: 'en',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'any',
  theme_color: THEME_COLOR,
  background_color: '#ffffff',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
};

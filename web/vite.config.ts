import { readFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vite';
import { manifest } from './src/pwa/manifest.ts';

// The sandbox exposes SUPABASE_*; the client only ever sees VITE_* names.
const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';
const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? '';
// Public half of the Web Push key pair; the private half belongs to the server-side sender.
const pushKey = process.env.VITE_VAPID_PUBLIC_KEY ?? process.env.VAPID_PUBLIC_KEY ?? '';
// The build version sent as x-client-version and to check_version (§9.1).
const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };
// The Android app's own version, sent as x-native-version from the native build only (§9.1).
// The native build sets VITE_NATIVE_VERSION (loop/android build or the native mode); the PWA leaves it blank.
const nativeVersion = process.env.VITE_NATIVE_VERSION ?? '';
// The Android app's over-the-air updates (§0.3): the release key's public half and where
// latest.json is published. Set by the release workflow; a build without them takes no updates.
const bundlePublicKey = process.env.VITE_BUNDLE_PUBLIC_KEY ?? '';
const updateUrl = process.env.VITE_UPDATE_URL ?? '';
// The website's address, for links the Android app hands out; the app's own origin is https://localhost.
const publicUrl = process.env.VITE_PUBLIC_URL ?? '';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      manifest,
      includeAssets: ['icons/apple-touch-icon.png'],
      injectManifest: {
        // The typeface's Latin file goes offline with the app; other scripts load when a name needs them.
        globPatterns: ['**/*.{js,css,html,wasm}', '**/anek-latin-latin-wdth-*.woff2'],
        // The SQLite build is the largest file and the app cannot open offline without it.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
  // sqlite-wasm resolves its .wasm relative to its own module; pre-bundling breaks that.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(url),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(anonKey),
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(version),
    'import.meta.env.VITE_VAPID_PUBLIC_KEY': JSON.stringify(pushKey),
    'import.meta.env.VITE_NATIVE_VERSION': JSON.stringify(nativeVersion),
    'import.meta.env.VITE_BUNDLE_PUBLIC_KEY': JSON.stringify(bundlePublicKey),
    'import.meta.env.VITE_UPDATE_URL': JSON.stringify(updateUrl),
    'import.meta.env.VITE_PUBLIC_URL': JSON.stringify(publicUrl),
  },
});

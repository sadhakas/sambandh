import { readFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vite';

// The sandbox exposes SUPABASE_*; the client only ever sees VITE_* names.
const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';
const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? '';
// The build version sent as x-client-version and to check_version (§9.1).
const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      manifest: { name: 'Sambandh', short_name: 'Sambandh', display: 'standalone', start_url: '/' },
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
  },
});

import { defineConfig } from '@playwright/test';

/** Public half of a throwaway Web Push key pair (no private half kept); the browser's push service is stubbed. */
export const E2E_PUSH_KEY = 'BFYzxFvqCPAwOPD0AMMumip1VbCJiQbnltB0Knr1Y8G-suxpD9Dm8ZEzgLoCIsyPhBqaRU9mx7SbuTbMR_3V-4E';
const env = { VITE_VAPID_PUBLIC_KEY: E2E_PUSH_KEY };

export default defineConfig({
  testDir: 'e2e',
  projects: [
    { name: 'app', testIgnore: /(pwa|pwa-audit|perf|opfs-bench)\.spec\.ts/, use: { baseURL: 'http://localhost:5173' } },
    // The service worker exists only in a production build; the headless shell cannot show notifications.
    { name: 'pwa', testMatch: /pwa(-audit)?\.spec\.ts/, use: { baseURL: 'http://localhost:4173', channel: 'chromium' } },
    // Timing budgets run one at a time after the other projects: sharing the machine with parallel
    // workers doubled the measured times.
    { name: 'bench', testMatch: /opfs-bench\.spec\.ts/, dependencies: ['app', 'pwa'], use: { baseURL: 'http://localhost:5173' } },
    // Budgets at 10,000 contacts are measured on the production build, as users get it.
    { name: 'perf', testMatch: /perf\.spec\.ts/, dependencies: ['bench'], use: { baseURL: 'http://localhost:4173' } },
  ],
  webServer: [
    { command: 'npm run dev -- --port 5173', url: 'http://localhost:5173', reuseExistingServer: true, env },
    {
      command: 'npx vite build --outDir dist-e2e --emptyOutDir && npx vite preview --outDir dist-e2e --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
      timeout: 120_000,
      env,
    },
  ],
});

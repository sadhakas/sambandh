import { defineConfig } from '@playwright/test';

/** Public half of a throwaway Web Push key pair (no private half kept); the browser's push service is stubbed. */
export const E2E_PUSH_KEY = 'BFYzxFvqCPAwOPD0AMMumip1VbCJiQbnltB0Knr1Y8G-suxpD9Dm8ZEzgLoCIsyPhBqaRU9mx7SbuTbMR_3V-4E';
const env = { VITE_VAPID_PUBLIC_KEY: E2E_PUSH_KEY };

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://localhost:5173' },
  webServer: { command: 'npm run dev -- --port 5173', url: 'http://localhost:5173', reuseExistingServer: true, env },
});

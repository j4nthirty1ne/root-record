import { defineConfig } from '@playwright/test';

/** Full demo rehearsal against the running stack (pnpm start:all). */
export default defineConfig({
  testDir: '.',
  timeout: 15 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.WEB_URL ?? 'http://127.0.0.1:5173',
    viewport: { width: 1920, height: 1080 },
    actionTimeout: 15_000,
  },
});

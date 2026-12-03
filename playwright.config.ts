import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { baseURL: 'http://127.0.0.1:5174', headless: true, actionTimeout: 5000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: [
    {
      command: 'npm run dev:multiplayer',
      url: 'http://127.0.0.1:8788/health',
      reuseExistingServer: false,
      env: { MULTIPLAYER_PORT: '8788', MULTIPLAYER_ROUND_COUNT: '2', MULTIPLAYER_ROUND_MS: '6000', MULTIPLAYER_RESULT_MS: '1000' },
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      env: { VITE_MULTIPLAYER_WS_URL: 'ws://127.0.0.1:8788' },
    },
  ],
})

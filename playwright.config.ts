import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  timeout: 45_000,
  use: {
    baseURL: 'http://localhost:3100',
    // Uses the Edge that comes with Windows. Elsewhere, set BROWSER_CHANNEL=chrome.
    channel: process.env.BROWSER_CHANNEL ?? 'msedge',
    trace: 'retain-on-failure',
  },
  webServer: { command: 'npm run build && node tests/server.mjs', url: 'http://localhost:3100/api/health', reuseExistingServer: false },
})

import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests',
  timeout: 90_000,
  expect: { timeout: 7_000 },
  use: {
    // A plain http address that is not localhost, like a phone on your own Wi-Fi would open.
    baseURL: 'http://collabtask.test:3100',
    launchOptions: { args: ['--host-resolver-rules=MAP collabtask.test 127.0.0.1'] },
    // Uses the Edge that comes with Windows. Elsewhere, set BROWSER_CHANNEL=chrome.
    channel: process.env.BROWSER_CHANNEL ?? 'msedge',
    trace: 'retain-on-failure',
    actionTimeout: 10_000,
  },
  webServer: { command: 'npm run build && node tests/server.mjs', url: 'http://localhost:3100/api/health', reuseExistingServer: false },
})

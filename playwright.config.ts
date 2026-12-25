import { defineConfig, devices } from '@playwright/test';

// Uses the locally installed Google Chrome (channel: 'chrome'), so no browser
// download is needed. The dev server is started automatically on port 8788.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://127.0.0.1:8788',
    channel: 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' }, grepInvert: /@live/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome' }, grepInvert: /@live/ },
    { name: 'live', use: { ...devices['Desktop Chrome'], channel: 'chrome' }, grep: /@live/ },
  ],
  webServer: {
    command: 'node src/server/node.ts',
    url: 'http://127.0.0.1:8788/api/health',
    env: { PORT: '8788', HOST: '127.0.0.1' },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

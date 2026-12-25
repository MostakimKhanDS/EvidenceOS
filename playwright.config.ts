import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Playwright's own browsers (Firefox) live inside the project, never on the C: drive.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= fileURLToPath(new URL('./.playwright-browsers', import.meta.url));

// Uses the locally installed Google Chrome (channel: 'chrome'), so no browser
// download is needed. Two dev servers are started automatically:
//   8788: challenge off (most UI tests)
//   8790: Turnstile challenge REQUIRED, using Cloudflare's PUBLISHED test keys
//         (public dummy values that only accept dummy tokens; not secrets).
const CHALLENGE_ENV = {
  PORT: '8790',
  HOST: '127.0.0.1',
  EVIDENCEOS_CHALLENGE: 'required',
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  EVIDENCEOS_PASS_SECRET: 'local-e2e-pass-secret-not-used-in-production-000',
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: 'http://127.0.0.1:8788' }, grepInvert: /@live|@challenge/, testIgnore: /static\.spec|a11y\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome', baseURL: 'http://127.0.0.1:8788' }, grepInvert: /@live|@challenge/, testIgnore: /static\.spec|a11y\.spec/ },
    { name: 'challenge', use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: 'http://127.0.0.1:8790' }, grep: /@challenge/, testIgnore: /static\.spec|a11y\.spec/ },
    { name: 'live', use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: 'http://127.0.0.1:8788' }, grep: /@live/, testIgnore: /static\.spec|a11y\.spec/ },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], baseURL: 'http://127.0.0.1:8788' }, grepInvert: /@live|@challenge/, testIgnore: /static\.spec|a11y\.spec/ },
    { name: 'a11y', use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: 'http://127.0.0.1:8788' }, testMatch: /a11y\.spec/ },
    // Static build served under a sub-path, like a GitHub Pages project site.
    { name: 'static', use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: 'http://127.0.0.1:8792/EvidenceOS/' }, testMatch: /static\.spec/ },
    { name: 'static-firefox', use: { ...devices['Desktop Firefox'], baseURL: 'http://127.0.0.1:8792/EvidenceOS/' }, testMatch: /static\.spec/ },
  ],
  webServer: [
    {
      command: 'node scripts/build-site.ts && node scripts/serve-site.ts',
      url: 'http://127.0.0.1:8792/EvidenceOS/',
      env: { PORT: '8792', HOST: '127.0.0.1', BASE_PATH: '/EvidenceOS/' },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'node src/server/node.ts',
      url: 'http://127.0.0.1:8788/api/health',
      env: { PORT: '8788', HOST: '127.0.0.1' },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'node src/server/node.ts',
      url: 'http://127.0.0.1:8790/api/health',
      env: CHALLENGE_ENV,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});

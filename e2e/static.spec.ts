// Static build (GitHub Pages): the browser itself queries the research APIs.
// Upstream APIs are mocked at the network layer with the same fixtures the unit tests use,
// so these tests also prove that the type-stripped modules run in a real browser under
// the CSP <meta> tag, and that no request goes anywhere except the allowed hosts.
import { expect, test, type Page } from '@playwright/test';
import { crossrefResponse, europePmcResponse, openAlexResponse, semanticScholarResponse, wikipediaResponse } from '../tests/fixtures.ts';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';
const UPSTREAM: Record<string, unknown> = {
  'api.openalex.org': openAlexResponse,
  'www.ebi.ac.uk': europePmcResponse,
  'api.semanticscholar.org': semanticScholarResponse,
  'en.wikipedia.org': wikipediaResponse,
  'api.crossref.org': crossrefResponse,
};

/** Mocks the public APIs; records every outbound request host. */
async function mockUpstream(page: Page, status: Partial<Record<string, number>> = {}) {
  const hosts: string[] = [];
  await page.route(/^https:\/\//, async (route) => {
    const url = new URL(route.request().url());
    hosts.push(url.hostname);
    const body = UPSTREAM[url.hostname];
    if (body === undefined) return route.abort();
    const code = status[url.hostname] ?? 200;
    await route.fulfill({
      status: code,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: code === 200 ? JSON.stringify(body) : '{}',
    });
  });
  return hosts;
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

test('static build runs a full check in the browser, with no server and no CSP violations', async ({ page }) => {
  const errors = watchErrors(page);
  const hosts = await mockUpstream(page);
  await page.goto('./');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'static');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#status')).toContainText('relevant record');
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  await expect(page.locator('#evidence')).toContainText('Vitamin D supplementation to prevent acute respiratory tract infections');
  // The browser called only the allowed research APIs.
  expect(new Set(hosts)).toEqual(new Set(['api.openalex.org', 'www.ebi.ac.uk', 'api.semanticscholar.org', 'en.wikipedia.org', 'api.crossref.org']));
  // The Crossref retraction check ran and its correction notice is shown on the record (CSP allows it).
  await expect(page.locator('#sources')).toContainText('Crossref retraction check:');
  await expect(page.locator('#evidence .badge', { hasText: 'Corrected' }).first()).toBeVisible();
  // Fact-check search needs a server key: shown as skipped with the reason.
  await expect(page.locator('#sources')).toContainText('needs a server-side API key');
  // Permalink works.
  expect(new URL(page.url()).searchParams.get('claim')).toBe(CLAIM);
  expect(errors).toEqual([]);
});

test('static build: a failing source is reported, the rest still show', async ({ page }) => {
  await mockUpstream(page, { 'api.semanticscholar.org': 429 });
  await page.goto(`./?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  await expect(page.locator('#sources')).toContainText(/Semantic Scholar: (failed|error|unavailable|rate)/i);
});

test('static build: when every research database fails, a clear message is shown', async ({ page }) => {
  await mockUpstream(page, { 'api.openalex.org': 429, 'www.ebi.ac.uk': 503, 'api.semanticscholar.org': 429 });
  await page.goto('./');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#status')).toContainText('None of the research databases answered');
});

test('static build: pages use relative links and load under a sub-path', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./about.html');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Check a claim' }).first().click();
  await expect(page.locator('#check-form')).toBeVisible();
  expect(new URL(page.url()).pathname.startsWith('/EvidenceOS/')).toBe(true);
  expect(errors).toEqual([]);
});

test('static build refuses to run inside another site\'s frame (no frame-ancestors on static hosts)', async ({ page, baseURL }) => {
  await page.setContent(`<iframe src="${baseURL}" width="800" height="600"></iframe>`);
  const frame = page.frameLocator('iframe');
  await expect(frame.getByText('does not run inside other websites')).toBeVisible();
  await expect(frame.locator('#check-form')).toHaveCount(0);
});

test('static build: each source reports its own progress while the check runs', async ({ page }) => {
  await mockUpstream(page, { 'api.semanticscholar.org': 429 });
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('https://api.openalex.org/**', async (route) => { await held; await route.fallback(); });
  await page.goto(`./?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('[data-source="europepmc"]')).toHaveClass(/done/);
  await expect(page.locator('[data-source="semanticscholar"]')).toContainText('no answer');
  await expect(page.locator('[data-source="openalex"]')).toContainText('waiting');
  release();
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  await expect(page.locator('#progress')).toBeEmpty();
});

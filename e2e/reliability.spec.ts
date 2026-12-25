// Reliability and accessibility edge cases: history navigation, long and Unicode claims, empty and partial
// results, keyboard focus after a check. Runs in desktop Chrome, mobile emulation and Firefox.
import { expect, test, type Page } from '@playwright/test';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { fakeFetch } from '../tests/fixtures.ts';

const A = 'Vitamin D supplements reduce respiratory infections';
const B = 'Coffee drinking reduces the risk of liver cancer';

async function mock(page: Page, mutate?: (body: any) => void) {
  await page.route('**/api/check?*', async (route) => {
    const claim = new URL(route.request().url()).searchParams.get('claim') ?? '';
    const app = createApp({ config: loadConfig({ FACTCHECK_API_KEY: 'k' }), fetchImpl: fakeFetch() });
    const body = await (await app.handle(new Request(`http://localhost/api/check?claim=${encodeURIComponent(claim)}`), 'e2e')).json();
    mutate?.(body);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

function noOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
}

test('back and forward between permalinks show the matching claim and results', async ({ page }) => {
  await mock(page);
  await page.goto(`/?claim=${encodeURIComponent(A)}`);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  await page.goto(`/?claim=${encodeURIComponent(B)}`);
  await expect(page.getByLabel('Claim to check')).toHaveValue(B);
  await page.goBack();
  await expect(page.getByLabel('Claim to check')).toHaveValue(A);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  await page.goForward();
  await expect(page.getByLabel('Claim to check')).toHaveValue(B);
  await expect(page.locator('#status')).toContainText('Found 0'); // the fixtures hold no coffee records
  await expect(page.locator('#evidence')).toContainText('No relevant records found.');
});

test('a maximum-length Unicode claim (CJK, RTL, emoji, combining marks) is kept as text and does not overflow', async ({ page }) => {
  await mock(page);
  const unicode = 'Vitamin D 維生素D reduces فيتامين infections 🧪 café naïve ';
  const long = (unicode.repeat(20)).slice(0, 500).trim();
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(long);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#results')).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get('claim')).toBe(long);
  expect(await noOverflow(page)).toBe(true);
});

test('an over-long permalink claim is cut to the 500-character limit, visibly, before checking', async ({ page }) => {
  await mock(page);
  const long = 'vitamin infections '.repeat(40);
  await page.goto(`/?claim=${encodeURIComponent(long)}`);
  await expect(page.locator('#status')).toContainText('Found');
  const shown = await page.getByLabel('Claim to check').inputValue();
  expect(shown.length).toBeLessThanOrEqual(500);
  expect(long.startsWith(shown.trim())).toBe(true);
  expect((new URL(page.url()).searchParams.get('claim') ?? '').length).toBeLessThanOrEqual(500);
});

test('empty result: the page says no relevant records were found', async ({ page }) => {
  await mock(page, (b) => { b.result.evidence = []; });
  await page.goto(`/?claim=${encodeURIComponent(A)}`);
  await expect(page.locator('#evidence')).toContainText('No relevant records found.');
  await expect(page.locator('#status')).toContainText('Found 0');
});

test('partial result: a failed source is named as unavailable while the others still show', async ({ page }) => {
  await mock(page, (b) => {
    const s = b.result.sources.find((x: any) => x.source === 'semanticscholar');
    Object.assign(s, { ok: false, skipped: false, error: 'Rate limited by source', count: 0 });
  });
  await page.goto(`/?claim=${encodeURIComponent(A)}`);
  await expect(page.locator('#sources')).toContainText('Semantic Scholar: unavailable (Rate limited by source)');
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
});

test('keyboard only: type, submit with Enter on the button, focus lands on the results overview', async ({ page }) => {
  await mock(page);
  await page.goto('/');
  await page.getByLabel('Claim to check').focus();
  await page.keyboard.type(A);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Check evidence' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#overview')).toBeFocused();
});

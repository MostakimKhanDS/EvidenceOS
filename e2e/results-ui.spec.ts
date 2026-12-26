// Results view: finding filter, toolbar, loading and empty states.
import { expect, test, type Page } from '@playwright/test';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { fakeFetch } from '../tests/fixtures.ts';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';

async function mock(page: Page, opts: { mutate?: (body: any) => void; delay?: number } = {}) {
  await page.route('**/api/check?*', async (route) => {
    const app = createApp({ config: loadConfig({ FACTCHECK_API_KEY: 'k' }), fetchImpl: fakeFetch() });
    const body = await (await app.handle(new Request(`http://localhost/api/check?claim=${encodeURIComponent(CLAIM)}`), 'e2e')).json();
    opts.mutate?.(body);
    if (opts.delay) await new Promise((r) => setTimeout(r, opts.delay));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

test('records can be filtered by finding; counts add up, state is announced and focus is kept', async ({ page }) => {
  await mock(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  const all = await page.locator('#evidence .ev').count();
  const counts = await page.locator('.filters button').evaluateAll((bs) => bs.map((b) => Number(/\((\d+)\)$/.exec(b.textContent ?? '')?.[1])));
  expect(counts[0]).toBe(all);
  expect(counts[1] + counts[2] + counts[3]).toBe(all);
  const agree = page.getByRole('button', { name: /^Appears to agree/ });
  await agree.click();
  await expect(agree).toHaveAttribute('aria-pressed', 'true');
  await expect(agree).toBeFocused();
  await expect(page.locator('#evidence .ev')).toHaveCount(counts[1]);
  await expect(page.locator('#status')).toContainText(`Showing ${counts[1]} of ${all}`);
  await page.getByRole('button', { name: /^All \(/ }).click();
  await expect(page.locator('#evidence .ev')).toHaveCount(all);
});

test('while searching, placeholders show and old results are gone', async ({ page }) => {
  await mock(page, { delay: 600 });
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('.skeleton').first()).toBeVisible();
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.locator('#results')).toBeVisible();
  await expect(page.locator('.skeleton')).toHaveCount(0);
});

test('an empty result suggests what to try and does not call the claim false', async ({ page }) => {
  await mock(page, { mutate: (b) => { b.result.evidence = []; } });
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('#evidence')).toContainText('This does not mean the claim is false');
});

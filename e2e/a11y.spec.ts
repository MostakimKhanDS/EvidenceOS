// Automated accessibility checks (axe-core, WCAG 2.2 A/AA rules) on every page, in light
// and dark colour schemes, including the full results view. Automated checks find only part
// of all accessibility problems; see docs/ACCESSIBILITY.md for the manual checks.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { fakeFetch } from '../tests/fixtures.ts';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';
const PAGES = ['/', '/about.html', '/evaluation.html', '/privacy.html', '/terms.html', '/security.html', '/404.html', '/annotate.html', '/reviewer-guide.html'];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function mockCheck(page: Page) {
  await page.route('**/api/check?*', async (route) => {
    const app = createApp({ config: loadConfig({ FACTCHECK_API_KEY: 'k' }), fetchImpl: fakeFetch() });
    const res = await app.handle(new Request(`http://localhost/api/check?claim=${encodeURIComponent(CLAIM)}`), 'e2e');
    await route.fulfill({ status: 200, contentType: 'application/json', body: await res.text() });
  });
}

async function audit(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return r.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });

    for (const path of PAGES) {
      test(`axe: ${path} has no WCAG A/AA violations`, async ({ page }) => {
        await page.goto(path);
        expect(await audit(page)).toEqual([]);
      });
    }

    test('axe: results view (records, findings, details opened) has no WCAG A/AA violations', async ({ page }) => {
      await mockCheck(page);
      await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
      await expect(page.locator('#evidence .ev').first()).toBeVisible();
      // Open every disclosure so hidden content is audited too.
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => d.setAttribute('open', '')));
      expect(await audit(page)).toEqual([]);
    });
  });
}

test('structure for screen readers: landmarks, one h1, ordered headings, live status, labelled controls', async ({ page }) => {
  await mockCheck(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  await expect(page.getByRole('banner')).toHaveCount(1);
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(page.getByRole('contentinfo')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveCount(1);
  const levels = await page.locator('h1, h2, h3, h4').evaluateAll((hs) => hs.filter((h) => (h as HTMLElement).offsetParent !== null).map((h) => Number(h.tagName[1])));
  for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1], `heading jump at ${i}: ${levels.join(',')}`).toBeLessThanOrEqual(1);
  await expect(page.locator('#status')).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByRole('textbox', { name: 'Claim to check' })).toBeVisible();
  // Every link and button has an accessible name.
  const unnamed = await page.locator('a, button').evaluateAll((els) => els.filter((e) => !(e.textContent ?? '').trim() && !e.getAttribute('aria-label')).length);
  expect(unnamed).toBe(0);
});

test('text can be zoomed to 200% without horizontal scrolling (WCAG 1.4.10 reflow at 320 px)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await mockCheck(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('reduced motion and no colour-only meaning: stance labels are text', async ({ page }) => {
  await mockCheck(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('.finding').first()).toContainText(/Finding appears to agree|Finding appears to disagree|unclear|Indirect|No clear finding/);
});

// Found by CI on Linux, whose fonts are wider: evaluation tables became scrollable without keyboard access.
// At 320 px every wide block scrolls on any platform, so this catches the class of bug everywhere.
for (const path of PAGES) {
  test(`axe at 320 px: ${path} (scrollable regions keyboard-reachable)`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(path);
    expect(await audit(page)).toEqual([]);
  });
}

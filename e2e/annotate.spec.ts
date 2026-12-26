// The annotation page: opened from disk with an own task file (no network), and on the site with the bundled set.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

const PAGE = pathToFileURL(fileURLToPath(new URL('../web/annotate.html', import.meta.url))).href;
const TASKS = [
  { taskId: 'c1-r1', claim: 'Vitamin D reduces infections', record: { title: '<img src=x onerror="window.pwned=1">Hostile title', abstract: '<script>window.pwned=2</script> text', doi: '10.1000/a', retracted: true }, sentence: 'A sentence.', system: { stance: 'supports', directness: 'direct' } },
  { taskId: 'c1-r2', claim: 'Vitamin D reduces infections', record: { title: 'Second', abstract: null }, sentence: null, system: { stance: 'unclear', directness: 'related' } },
].map((t) => JSON.stringify(t)).join('\n');

function watch(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

test('own task file: no network, blinded until finished, text-only rendering, keyboard labelling, JSONL export', async ({ page }) => {
  const errors = watch(page);
  const requests: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:')) requests.push(r.url()); });
  await page.goto(PAGE);
  await page.getByLabel('Reviewer ID').fill('rater-a');
  await page.getByLabel('Or open your own task file').setInputFiles({ name: 'tasks.jsonl', mimeType: 'application/json', buffer: Buffer.from(TASKS) });
  await expect(page.locator('#progress-text')).toContainText('Paper 1 of 2');
  await expect(page.locator('#title')).toHaveText('<img src=x onerror="window.pwned=1">Hostile title');
  await expect(page.locator('#abstract')).toHaveText('<script>window.pwned=2</script> text');
  await expect(page.locator('#retracted')).toBeVisible();
  await expect(page.locator('#system-wrap')).toBeHidden();
  await page.getByLabel('Supports the claim').check();
  await page.getByLabel('Notes (optional)').fill('clear RCT');
  await page.getByRole('button', { name: 'Save and next' }).click();
  await expect(page.locator('#progress-text')).toContainText('Paper 2 of 2');
  await expect(page.locator('#system-wrap')).toBeHidden(); // not finished yet
  await page.locator('body').press('3');
  await page.keyboard.press('Enter');
  await expect(page.locator('#export-status')).toContainText('All papers labelled');
  await expect(page.locator('#system-wrap')).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export my labels' }).click()]);
  expect(dl.suggestedFilename()).toBe('annotations-rater-a.jsonl');
  const rows = readFileSync((await dl.path())!, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  expect(rows.map((r) => [r.taskId, r.label, r.annotator])).toEqual([['c1-r1', 'support', 'rater-a'], ['c1-r2', 'nei', 'rater-a']]);
  expect(rows[0].notes).toBe('clear RCT');
  // A second reviewer in the same browser starts empty and never sees the first one's labels.
  await page.getByLabel('Reviewer ID').fill('rater-b');
  await page.getByLabel('Reviewer ID').press('Tab');
  await expect(page.locator('#progress-text')).toContainText('Paper 1 of 2 · 0 labelled');
  await expect(page.locator('input[name=label]:checked')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test('bundled set: loads on the site, fetches each abstract from Europe PMC as inert text, and says so when that fails', async ({ page }) => {
  const errors = watch(page);
  let fail = false;
  await page.route('https://www.ebi.ac.uk/**', (route) => fail
    ? route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' })
    : route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ resultList: { result: [{ abstractText: '<h4>Results</h4>Colds were <i>rare</i>.<img src=x onerror="window.pwned=1">' }] } }) }));
  await page.goto('/annotate.html');
  await page.getByLabel('Reviewer ID').fill('rater-a');
  await page.getByRole('button', { name: 'Load the everyday health claims' }).click();
  await expect(page.locator('#progress-text')).toContainText('Batch 1 · Paper 1 of 20');
  await expect(page.locator('#project-progress')).toContainText('of 200 papers have labels from two reviewers');
  await expect(page.locator('#progress-rows tr')).toHaveCount(10);
  await expect(page.locator('#progress-rows tr').first()).toContainText('0 of 20');
  await expect(page.locator('#abstract')).toContainText('Results: Colds were rare.');
  await expect(page.locator('#system-wrap')).toBeHidden();
  expect(errors).toEqual([]);
  fail = true;
  await page.getByLabel('Not enough information').check();
  await page.getByRole('button', { name: 'Save and next' }).click();
  await expect(page.locator('#abstract')).toContainText('could not be loaded');
  await expect(page.locator('#progress-rows tr').first().locator('td').nth(1)).toHaveText('1 of 20');
  await page.getByLabel('Batch', { exact: true }).selectOption('3');
  await expect(page.locator('#progress-text')).toContainText('Batch 3 · Paper 1 of 20 · 0 labelled');
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
});

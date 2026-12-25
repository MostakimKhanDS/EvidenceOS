// The offline annotation page (eval/annotate/annotate.html), opened from disk as an annotator would.
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

const PAGE = pathToFileURL(fileURLToPath(new URL('../eval/annotate/annotate.html', import.meta.url))).href;
const TASKS = [
  { taskId: 'c1-r1', claim: 'Vitamin D reduces infections', record: { title: '<img src=x onerror="window.pwned=1">Hostile title', abstract: '<script>window.pwned=2</script> text', doi: '10.1000/a', retracted: true }, sentence: 'A sentence.', system: { stance: 'supports', directness: 'direct' } },
  { taskId: 'c1-r2', claim: 'Vitamin D reduces infections', record: { title: 'Second', abstract: null }, sentence: null, system: { stance: 'unclear', directness: 'related' } },
].map((t) => JSON.stringify(t)).join('\n');

test('annotation page: offline, blinded by default, text-only rendering, keyboard labelling, JSONL export', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const requests: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('blob:')) requests.push(r.url()); });
  await page.goto(PAGE);
  await page.getByLabel('Your annotator ID').fill('rater-a');
  await page.getByLabel('Task file').setInputFiles({ name: 'tasks.jsonl', mimeType: 'application/json', buffer: Buffer.from(TASKS) });
  await expect(page.locator('#progress')).toContainText('Task 1 of 2');
  await expect(page.locator('#title')).toHaveText('<img src=x onerror="window.pwned=1">Hostile title');
  await expect(page.locator('#retracted')).toBeVisible();
  await expect(page.locator('#system')).toBeHidden();
  await page.getByLabel('Show EvidenceOS').check();
  await expect(page.locator('#system')).toContainText('supports');
  await page.getByLabel('Supports the claim').check();
  await page.getByLabel('Notes (optional)').fill('clear RCT');
  await page.getByRole('button', { name: 'Save and next' }).click();
  await expect(page.locator('#progress')).toContainText('Task 2 of 2');
  await expect(page.locator('#sentence-wrap')).toBeHidden();
  await page.locator('body').press('3');
  await page.keyboard.press('Enter');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export my annotations/ }).click()]);
  expect(dl.suggestedFilename()).toBe('annotations-rater-a.jsonl');
  const rows = readFileSync((await dl.path())!, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  expect(rows.map((r) => [r.taskId, r.label, r.annotator])).toEqual([['c1-r1', 'support', 'rater-a'], ['c1-r2', 'nei', 'rater-a']]);
  expect(rows[0].notes).toBe('clear RCT');
  expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

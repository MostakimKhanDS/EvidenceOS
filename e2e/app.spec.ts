import { expect, test, type Page, type Route } from '@playwright/test';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { fakeFetch } from '../tests/fixtures.ts';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';
const ABSTRACT_SENTENCE = 'Vitamin D supplementation reduced the risk of acute respiratory tract infection among all participants & was safe.';

/** Builds a realistic API result offline, using the real pipeline over fixtures. */
async function fixtureResult(claim = CLAIM) {
  const app = createApp({ config: loadConfig({ FACTCHECK_API_KEY: 'k' }), fetchImpl: fakeFetch() });
  const res = await app.handle(new Request(`http://localhost/api/check?claim=${encodeURIComponent(claim)}`), 'e2e');
  return (await res.json()) as { ok: true; cached: boolean; result: any };
}

async function mockCheck(page: Page, mutate?: (body: any) => void, delayFor?: (claim: string) => number) {
  await page.route('**/api/check?*', async (route: Route) => {
    const claim = new URL(route.request().url()).searchParams.get('claim') ?? '';
    const body = await fixtureResult(claim.length >= 8 ? claim : CLAIM);
    mutate?.(body);
    const delay = delayFor?.(claim) ?? 0;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
}

/** Collects console errors and CSP violations for the whole test. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

test('home page loads cleanly with no console errors or CSP violations', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Check a claim against the research');
  await expect(page.getByLabel('Claim to check')).toBeVisible();
  await expect(page.locator('#results')).toBeHidden();
  expect(errors).toEqual([]);
});

test('checking a claim renders overview, records, signals, fact-checks and context', async ({ page }) => {
  const errors = watchErrors(page);
  await mockCheck(page);
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();

  await expect(page.locator('#overview h2')).toHaveText('Evidence overview');
  const records = page.locator('#evidence .ev');
  await expect(records.first()).toBeVisible();
  const n = await records.count();
  expect(n).toBeGreaterThanOrEqual(3);
  await expect(page.locator('#evidence h2')).toHaveText(`Research records (${n})`);
  // Retracted record is visibly flagged.
  // Both retracted fixture records (OpenAlex + Europe PMC) are flagged, and the overview count agrees.
  await expect(page.locator('.ev.retracted .badge.tone-warning', { hasText: 'Retracted' })).toHaveCount(2);
  await expect(page.locator('.stat', { hasText: 'retracted' }).locator('b')).toHaveText('2');
  // Meta-analysis badge from publication-type metadata.
  await expect(page.locator('.badge.tone-positive', { hasText: 'Meta-analysis' }).first()).toBeVisible();
  // The "not a verdict" note is always present.
  await expect(page.locator('#overview .notes')).toContainText("the databases' own search order, not by whether they support the claim");
  await expect(page.locator('#factchecks')).toContainText('Misleading');
  await expect(page.locator('#context')).toContainText('Background (not evidence)');
  await expect(page.locator('#sources')).toContainText('Google Fact Check Tools: 1 results');
  // Permalink updated.
  expect(new URL(page.url()).searchParams.get('claim')).toBe(CLAIM);
  // Abstract expands.
  await page.locator('#evidence details.abstract summary').first().click();
  await expect(page.locator('#evidence details.abstract[open] p').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('each record explains its relevance and finding, quotes verbatim, and shows unknowns as unknown', async ({ page }) => {
  const errors = watchErrors(page);
  await mockCheck(page);
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  const first = page.locator('#evidence .ev').first();
  await expect(first).toBeVisible();

  // How the claim was read is visible and checkable.
  await page.locator('#overview .claim-reading summary').click();
  await expect(page.locator('#overview .claim-reading')).toContainText('a decrease (from “reduce”)');
  await expect(page.locator('#overview .claim-reading')).toContainText('Exposure: vitamin d');

  // Relevance is a tier with reasons, never a percentage or a meter.
  await expect(page.locator('#evidence meter')).toHaveCount(0);
  await expect(first.locator('.why .tier')).toHaveText(/topical match$/);
  await first.locator('.why summary').click();
  await expect(first.locator('.why')).toContainText('In the title:');
  expect((await page.locator('#evidence .why').allTextContents()).join(' ')).not.toContain('%');

  // The meta-analysis's finding sentence is quoted verbatim from its abstract, with its source.
  const meta = page.locator('#evidence .ev', { hasText: 'Vitamin D supplementation to prevent acute respiratory tract infections' });
  await expect(meta.locator('.finding strong')).toHaveText('Finding appears to agree with the claim');
  await expect(meta.locator('.finding blockquote')).toHaveText(`“${ABSTRACT_SENTENCE}”`);
  await expect(meta.locator('.finding')).toContainText('Quoted from the abstract as supplied by Europe PMC');
  await meta.locator('details.abstract summary').click();
  await expect(meta.locator('details.abstract p')).toContainText(ABSTRACT_SENTENCE);

  // Record details: identifiers, provenance links per source, and the merge across providers.
  await meta.locator('.facts summary').click();
  await expect(meta.locator('.facts')).toContainText('PMID 28202713');
  await expect(meta.locator('.facts a', { hasText: 'OpenAlex' })).toHaveAttribute('href', 'https://openalex.org/W1');
  await expect(meta.locator('.facts a', { hasText: 'Europe PMC' })).toHaveAttribute('href', 'https://europepmc.org/article/MED/28202713');

  // A Semantic Scholar-only record: retraction status is unknown, not "not retracted".
  const s2 = page.locator('#evidence .ev', { hasText: 'randomized controlled trial' });
  await s2.locator('.facts summary').click();
  await expect(s2.locator('.facts')).toContainText('Retraction status unknown');
  await expect(page.locator('.stat', { hasText: 'finding cues: agree' })).toBeVisible();
  await expect(page.locator('#overview .notes')).toContainText('not a verdict');
  expect(errors).toEqual([]);
});

test('hostile text from sources is rendered as text, never as HTML or script links', async ({ page }) => {
  await mockCheck(page, (body) => {
    const e = body.result.evidence[0];
    e.title = '<img src=x onerror="window.__xss=1">Evil title';
    e.url = 'javascript:window.__xss=2';
    e.abstract = '<script>window.__xss=3</script>abstract';
    e.signals[0].label = '<b>bold</b>';
    body.result.factChecks[0].url = 'javascript:window.__xss=4';
    body.result.context[0].extract = '<iframe src="https://evil.example"></iframe>';
  });
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  const first = page.locator('#evidence .ev').first();
  await expect(first.locator('h3')).toHaveText('<img src=x onerror="window.__xss=1">Evil title');
  await expect(page.locator('#results img, #results script, #results iframe, #evidence .badges b')).toHaveCount(0);
  await expect(first.locator('.badge').first()).toHaveText('<b>bold</b>');
  // javascript: URLs are dropped: rendered as plain text, not links.
  await expect(first.locator('h3 a')).toHaveCount(0);
  await expect(page.locator('#factchecks h3 a')).toHaveCount(0);
  for (const a of await page.locator('#results a').all()) {
    expect(await a.getAttribute('href')).toMatch(/^https?:\/\//);
    expect(await a.getAttribute('rel')).toBe('noopener noreferrer');
  }
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
});

test('too-short claims show a validation message without calling the API', async ({ page }) => {
  let called = false;
  await page.route('**/api/check?*', (r) => {
    called = true;
    return r.abort();
  });
  await page.goto('/');
  await page.getByLabel('Claim to check').fill('short');
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#status')).toHaveText('Please enter a claim of at least 8 characters.');
  await expect(page.locator('#status')).toHaveClass(/error/);
  expect(called).toBe(false);
});

test('server errors (rate limit) are shown to the user', async ({ page }) => {
  await page.route('**/api/check?*', (r) =>
    r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'rate_limited', message: 'Too many checks. Please wait a moment and try again.' } }) }),
  );
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#status')).toHaveText('Too many checks. Please wait a moment and try again.');
  await expect(page.getByRole('button', { name: 'Check evidence' })).toBeEnabled();
});

test('network failure shows a friendly message', async ({ page }) => {
  await page.route('**/api/check?*', (r) => r.abort('internetdisconnected'));
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#status')).toContainText('Could not reach the EvidenceOS server');
});

test('a permalink (?claim=) runs the check on load', async ({ page }) => {
  await mockCheck(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.getByLabel('Claim to check')).toHaveValue(CLAIM);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
});

test('example chips and Ctrl+Enter both start a check', async ({ page }) => {
  await mockCheck(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Microplastics in blood' }).click();
  await expect(page.getByLabel('Claim to check')).toHaveValue('Microplastics are found in human blood');
  await expect(page.locator('#results')).toBeVisible();
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByLabel('Claim to check').press('Control+Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('claim')).toBe(CLAIM);
});

test('a slow earlier check cannot overwrite a newer one', async ({ page }) => {
  await mockCheck(page, undefined, (claim) => (claim.startsWith('Microplastics') ? 1500 : 0));
  await page.goto('/');
  await page.getByRole('button', { name: 'Microplastics in blood' }).click(); // slow
  await page.getByRole('button', { name: 'Intermittent fasting' }).click(); // fast
  await expect(page.locator('#overview q')).toHaveText(/Intermittent fasting/);
  await page.waitForTimeout(2000);
  await expect(page.locator('#overview q')).toHaveText(/Intermittent fasting/);
  await expect(page.getByRole('button', { name: 'Check evidence' })).toBeEnabled();
});

test('history is off by default, opt-in persists locally, and clears', async ({ page }) => {
  await mockCheck(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Vitamin D and infections' }).click();
  await expect(page.locator('#results')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('evidenceos.history'))).toBeNull();

  await page.locator('#history summary').click();
  await page.getByLabel('Keep a history of my checks on this device').check();
  await page.getByRole('button', { name: 'Microplastics in blood' }).click();
  await expect(page.locator('#history-list li')).toHaveCount(1);
  await page.reload();
  await page.locator('#history summary').click();
  await expect(page.locator('#history-list li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear history' }).click();
  await expect(page.locator('#history-list li')).toHaveCount(0);
  // Turning it off wipes stored history too.
  await page.getByLabel('Keep a history of my checks on this device').uncheck();
  expect(await page.evaluate(() => localStorage.getItem('evidenceos.history.enabled'))).toBeNull();
});

test('AI reading: key goes only to the provider, quotes are verified, key is session-only by default', async ({ page }) => {
  const providerCalls: { auth: string | null; host: string }[] = [];
  let n = 0;
  await page.route('https://api.groq.com/**', async (route) => {
    providerCalls.push({ auth: route.request().headers()['authorization'] ?? null, host: new URL(route.request().url()).host });
    n++;
    // First call: honest verbatim quote. Later calls: a fabricated quote.
    const content =
      n === 1
        ? JSON.stringify({ stance: 'supports', quote: ABSTRACT_SENTENCE, rationale: 'Direct result.' })
        : JSON.stringify({ stance: 'refutes', quote: 'This sentence does not appear anywhere in the abstract.', rationale: 'Made up.' });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ choices: [{ message: { content } }] }) });
  });
  const ownServerSawKey: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('http://127.0.0.1:8788') && (r.headers()['authorization'] || r.url().includes('test-key'))) ownServerSawKey.push(r.url());
  });
  // Make the BMJ meta-analysis (verbatim sentence) the top record with an abstract.
  await mockCheck(page, (body) => {
    body.result.evidence.sort((a: any, b: any) => (b.doi === '10.1136/bmj.i6583' ? 1 : 0) - (a.doi === '10.1136/bmj.i6583' ? 1 : 0));
  });
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await page.locator('#ai-panel summary').click();
  await page.getByRole('textbox', { name: 'API key' }).fill('test-key-123');
  await page.getByRole('button', { name: /Analyse top 5 abstracts/ }).click();

  await expect(page.locator('#status')).toContainText('AI analysis finished');
  const assessments = page.locator('.assessment');
  await expect(assessments.first()).toContainText('AI reading of this abstract: supports');
  await expect(assessments.first()).toContainText('quote verified in abstract');
  await expect(page.locator('.assessment', { hasText: 'unverified (model said "refutes")' }).first()).toBeVisible();

  expect(providerCalls.length).toBeGreaterThanOrEqual(2);
  expect(providerCalls.every((c) => c.auth === 'Bearer test-key-123' && c.host === 'api.groq.com')).toBe(true);
  expect(ownServerSawKey).toEqual([]);
  const stored = await page.evaluate(() => ({ session: sessionStorage.getItem('evidenceos.ai'), local: localStorage.getItem('evidenceos.ai') }));
  expect(stored.local).toBeNull();
  expect(stored.session).toContain('test-key-123');

  await page.getByRole('button', { name: 'Forget key' }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('evidenceos.ai'))).toBeNull();
  await expect(page.getByRole('textbox', { name: 'API key' })).toHaveValue('');
});

test('every page loads cleanly, links to the others, and states the limits', async ({ page }) => {
  const errors = watchErrors(page);
  const pages: Array<[string, string]> = [
    ['/about.html', 'Methodology'],
    ['/evaluation.html', 'Evaluation'],
    ['/privacy.html', 'Privacy'],
    ['/terms.html', 'Terms of use'],
    ['/security.html', 'Security'],
    ['/annotate.html', 'Help test EvidenceOS'],
    ['/reviewer-guide.html', 'Reviewer guide'],
  ];
  for (const [path, h1] of pages) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
    await expect(page.locator('footer')).toContainText('It does not decide what is true');
    for (const target of ['about.html', 'evaluation.html', 'privacy.html', 'terms.html', 'security.html']) {
      await expect(page.locator(`footer a[href="${target}"]`)).toHaveCount(1);
    }
  }
  await page.goto('/about.html');
  await page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Check a claim' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('results link to a prefilled, public feedback issue', async ({ page }) => {
  await mockCheck(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  const link = page.getByRole('link', { name: 'Report a problem with these results' });
  await expect(link).toBeVisible();
  const href = new URL((await link.getAttribute('href')) ?? '');
  expect(href.origin + href.pathname).toBe('https://github.com/MostakimKhanDS/EvidenceOS/issues/new');
  expect(href.searchParams.get('template')).toBe('result-feedback.yml');
  expect(href.searchParams.get('claim')).toBe(CLAIM);
  await expect(page.locator('#sources')).toContainText('opens a public GitHub issue');
  // The landing explanation is hidden while results are shown.
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeHidden();
});

test('results download as a Markdown file with citations, made in the browser, with untrusted text escaped', async ({ page }) => {
  const errors = watchErrors(page);
  await mockCheck(page, (body) => {
    body.result.evidence[0].title = 'Hostile <img src=x onerror=alert(1)> [link](javascript:alert(1))';
  });
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  const button = page.getByRole('button', { name: 'Download as Markdown' });
  await expect(button).toBeVisible();
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toBe('evidenceos-vitamin-d-supplements-reduce-respiratory-infections.md');
  const path = await download.path();
  const md = (await import('node:fs')).readFileSync(path, 'utf8');
  expect(md).toContain('# Evidence for: Vitamin D supplements reduce respiratory infections');
  expect(md).toContain('It does not decide what is true');
  expect(md).toContain('\\<img src=x onerror=alert\\(1\\)\\>');
  expect(md).not.toMatch(/\]\(javascript:/);
  expect(md).toMatch(/\[doi:10\.1136\/bmj\.i6583\]\(https:\/\/doi\.org\/10\.1136\/bmj\.i6583\)/);
  // Made locally: clicking did not send anything anywhere.
  expect(requests.filter((u) => !u.startsWith('blob:'))).toEqual([]);
  expect(errors).toEqual([]);
});

test('print: controls are hidden, details open while printing and close afterwards, citations keep their links', async ({ page }) => {
  await mockCheck(page);
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  const closedBefore = await page.locator('#results details:not([open])').count();
  expect(closedBefore).toBeGreaterThan(0);
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await expect(page.locator('#results details:not([open])')).toHaveCount(0);
  await expect(page.locator('#check-form')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Download as Markdown' })).toBeHidden();
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  const after = await page.locator('#evidence h3 a[href^="http"]').first().evaluate((a) => getComputedStyle(a, '::after').content);
  expect(after).toContain('http');
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('#results details:not([open])')).toHaveCount(closedBefore);
  await expect(page.locator('#check-form')).toBeVisible();
});

test('layout does not overflow horizontally', async ({ page }) => {
  await mockCheck(page);
  await page.goto(`/?claim=${encodeURIComponent(CLAIM)}`);
  await expect(page.locator('#evidence .ev').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('form controls are labelled and reachable by keyboard', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.getByLabel('Claim to check').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Check evidence' })).toBeFocused();
});

test('live end-to-end check against the real APIs @live', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = watchErrors(page);
  await page.goto('/');
  await page.getByLabel('Claim to check').fill('Coffee consumption reduces the risk of liver cancer');
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#status')).toContainText(/Found \d+ relevant record/, { timeout: 45_000 });
  const n = await page.locator('#evidence .ev').count();
  expect(n).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/live-check.png', fullPage: true });
  expect(errors).toEqual([]);
});

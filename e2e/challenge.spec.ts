// Turnstile flow in the browser (server on :8790 has the challenge REQUIRED).
// The Turnstile script is replaced by a fake widget, so no request reaches Cloudflare.
import { expect, test, type Page, type Route } from '@playwright/test';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';

const FAKE_TURNSTILE = `
  window.__ts = { renders: 0, executes: 0, resets: 0 };
  window.turnstile = {
    render(el, opts) { window.__ts.renders++; window.__ts.opts = { sitekey: opts.sitekey, action: opts.action, execution: opts.execution }; window.__ts.cb = opts; return 'w1'; },
    execute() { window.__ts.executes++; setTimeout(() => window.__tsFail ? window.__ts.cb['error-callback']() : window.__ts.cb.callback('XXXX.DUMMY.TOKEN.' + window.__ts.executes), 10); },
    reset() { window.__ts.resets++; },
  };`;

async function fakeWidget(page: Page, opts: { block?: boolean } = {}) {
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', (r) =>
    opts.block ? r.abort('blockedbyclient') : r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_TURNSTILE }),
  );
}

function okBody(pass?: string) {
  return {
    ok: true,
    cached: false,
    ...(pass ? { pass, passUses: 20 } : {}),
    result: {
      claim: CLAIM, query: 'vitamin d', terms: ['vitamin', 'd'], evidence: [], factChecks: [], context: [], sources: [],
      overview: { total: 0, retracted: 0, preprints: 0, synthesis: 0, trials: 0, withAbstract: 0, oldestYear: null, newestYear: null, notes: ['x'] },
      generatedAt: new Date().toISOString(), methodologyVersion: '0.1.0',
    },
  };
}

function errorBody(code: string, message = 'refused') {
  return { ok: false, error: { code, message } };
}

test('@challenge server config requires a challenge and the page CSP allows only the Turnstile origin', async ({ page }) => {
  const res = await page.request.get('/api/config');
  expect(await res.json()).toEqual({ ok: true, challenge: { required: true, siteKey: '1x00000000000000000000AA' } });
  const html = await page.request.get('/');
  const csp = html.headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
  expect(csp).toContain('frame-src https://challenges.cloudflare.com');
});

test('@challenge first check sends a Turnstile token, later checks reuse the pass', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await fakeWidget(page);
  const seen: Array<Record<string, string>> = [];
  await page.route('**/api/check?*', async (route: Route) => {
    const h = route.request().headers();
    seen.push({ token: h['x-turnstile-token'] ?? '', pass: h['x-evidenceos-pass'] ?? '' });
    await route.fulfill({ json: okBody(seen.length === 1 ? 'v1.fakepass.sig' : undefined) });
  });
  await page.goto('/');
  await page.getByLabel('Claim to check').fill(CLAIM);
  await page.getByRole('button', { name: 'Check evidence' }).click();
  await expect(page.locator('#results')).toBeVisible();
  await page.getByRole('button', { name: 'Microplastics in blood' }).click();
  await expect.poll(() => seen.length).toBe(2);

  expect(seen[0]).toEqual({ token: 'XXXX.DUMMY.TOKEN.1', pass: '' });
  expect(seen[1]).toEqual({ token: '', pass: 'v1.fakepass.sig' });
  const ts = await page.evaluate(() => (window as any).__ts);
  expect(ts.opts).toEqual({ sitekey: '1x00000000000000000000AA', action: 'check', execution: 'execute' });
  expect(ts.executes).toBe(1);
  // The pass is never written to storage.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('fakepass');
  expect(errors).toEqual([]);
});

test('@challenge an expired pass triggers exactly one automatic re-check', async ({ page }) => {
  await fakeWidget(page);
  let n = 0;
  const seen: string[] = [];
  await page.route('**/api/check?*', async (route) => {
    n++;
    const h = route.request().headers();
    seen.push(h['x-evidenceos-pass'] ? 'pass' : h['x-turnstile-token'] ? 'token' : 'none');
    if (n === 1) return route.fulfill({ json: okBody('v1.p1.s') });
    if (n === 2) return route.fulfill({ status: 403, json: errorBody('pass_invalid') });
    return route.fulfill({ json: okBody('v1.p2.s') });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Vitamin D and infections' }).click();
  await expect(page.locator('#results')).toBeVisible();
  await page.getByRole('button', { name: 'Microplastics in blood' }).click();
  await expect.poll(() => n).toBe(3);
  expect(seen).toEqual(['token', 'pass', 'token']);
  await expect(page.locator('#status')).not.toHaveClass(/error/);
  expect(await page.evaluate(() => (window as any).__ts.resets)).toBe(1);
});

test('@challenge repeated challenge failures stop after one retry and show the server message', async ({ page }) => {
  await fakeWidget(page);
  let n = 0;
  await page.route('**/api/check?*', async (route) => {
    n++;
    await route.fulfill({ status: 403, json: errorBody('challenge_failed', 'The human check failed. Please try again.') });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Vitamin D and infections' }).click();
  await expect(page.locator('#status')).toHaveText('The human check failed. Please try again.');
  expect(n).toBe(2);
  await expect(page.getByRole('button', { name: 'Check evidence' })).toBeEnabled();
});

test('@challenge widget error is reported without calling the API', async ({ page }) => {
  await fakeWidget(page);
  let called = false;
  await page.route('**/api/check?*', (r) => {
    called = true;
    return r.fulfill({ json: okBody() });
  });
  await page.addInitScript(() => ((window as any).__tsFail = true));
  await page.goto('/');
  await page.getByRole('button', { name: 'Vitamin D and infections' }).click();
  await expect(page.locator('#status')).toHaveText('The human check failed. Please try again.');
  expect(called).toBe(false);
});

test('@challenge blocked Turnstile script gives a clear message', async ({ page }) => {
  await fakeWidget(page, { block: true });
  await page.goto('/');
  await page.getByRole('button', { name: 'Vitamin D and infections' }).click();
  await expect(page.locator('#status')).toContainText('Could not load the human check');
});

test('@challenge the real server refuses checks without a token (no mocking of /api/check)', async ({ page }) => {
  await fakeWidget(page, { block: true });
  const res = await page.request.get(`/api/check?claim=${encodeURIComponent(CLAIM)}`);
  expect(res.status()).toBe(403);
  expect((await res.json()).error.code).toBe('challenge_required');
  const bad = await page.request.get(`/api/check?claim=${encodeURIComponent(CLAIM)}`, { headers: { 'X-EvidenceOS-Pass': 'v1.forged.sig' } });
  expect((await bad.json()).error.code).toBe('pass_invalid');
});

test('@challenge a click made before /api/config answers is not lost', async ({ page }) => {
  await fakeWidget(page);
  let release!: () => void;
  const configGate = new Promise<void>((r) => (release = r));
  await page.route('**/api/config', async (route) => {
    await configGate;
    await route.continue();
  });
  const seen: string[] = [];
  await page.route('**/api/check?*', (route) => {
    seen.push(route.request().headers()['x-turnstile-token'] ?? 'none');
    return route.fulfill({ json: okBody('v1.p.s') });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Vitamin D and infections' }).click(); // config still pending
  await page.waitForTimeout(300);
  expect(seen).toEqual([]); // waits for the config instead of sending without a token
  release();
  await expect(page.locator('#results')).toBeVisible();
  expect(seen).toEqual(['XXXX.DUMMY.TOKEN.1']);
});


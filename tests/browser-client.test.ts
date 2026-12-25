// The static build's browser-side check, run here in Node against fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_CHECKS_PER_MINUTE, checkInBrowser, resetBrowserState } from '../src/client/browser.ts';
import { fakeFetch } from './fixtures.ts';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';

test('browser check: runs the full pipeline, skips the keyed fact-check source, sends no User-Agent', async () => {
  resetBrowserState();
  const seen: Array<{ host: string; ua: string | null }> = [];
  const inner = fakeFetch();
  const spy = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input.toString());
    seen.push({ host: url.hostname, ua: new Headers(init?.headers).get('User-Agent') });
    if (url.hostname === 'en.wikipedia.org') assert.equal(url.searchParams.get('origin'), '*');
    return inner(input, init);
  }) as typeof fetch;
  const r = await checkInBrowser(CLAIM, { fetchImpl: spy });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.ok(r.result.evidence.length > 0);
  assert.deepEqual([...new Set(seen.map((s) => s.host))].sort(), ['api.crossref.org', 'api.openalex.org', 'api.semanticscholar.org', 'en.wikipedia.org', 'www.ebi.ac.uk']);
  assert.ok(seen.every((s) => s.ua === null), 'no custom User-Agent (it would force a CORS preflight)');
  const fc = r.result.sources.find((s) => s.source === 'factcheck');
  assert.match(fc?.skipped ?? '', /server-side API key/);
  // Second identical claim (different spacing/case) is served from the cache.
  const again = await checkInBrowser('  vitamin d SUPPLEMENTS reduce respiratory infections ', { fetchImpl: spy });
  assert.equal(again.ok && again.cached, true);
});

test('browser check: validation, courtesy rate limit, and all-sources-failed', async () => {
  resetBrowserState();
  assert.deepEqual((await checkInBrowser('short')).ok, false);
  let t = 1_000_000;
  const now = () => t;
  for (let i = 0; i < BROWSER_CHECKS_PER_MINUTE; i++) {
    const r = await checkInBrowser(`Claim number ${i} about vitamin d and infections`, { fetchImpl: fakeFetch(), now });
    assert.equal(r.ok, true);
  }
  const limited = await checkInBrowser('One more claim about vitamin d and infections', { fetchImpl: fakeFetch(), now });
  assert.equal(!limited.ok && limited.error.code, 'rate_limited');
  t += 61_000;
  resetBrowserState();
  const down = await checkInBrowser(CLAIM, {
    fetchImpl: fakeFetch({ 'api.openalex.org': 429, 'www.ebi.ac.uk': 503, 'api.semanticscholar.org': 429 }),
    now,
  });
  assert.equal(!down.ok && down.error.code, 'sources_unavailable');
});

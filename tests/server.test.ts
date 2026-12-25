import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { RateLimiter, TtlCache } from '../src/server/limits.ts';
import { resolveStaticPath, WEB_ROOT } from '../src/server/node.ts';
import { fakeFetch } from './fixtures.ts';
import { join } from 'node:path';

const CLAIM = 'Vitamin D supplements reduce respiratory infections';

function app(env: Record<string, string> = {}, fetchImpl = fakeFetch()) {
  return createApp({ config: loadConfig({ FACTCHECK_API_KEY: 'k', ...env }), fetchImpl });
}

const get = (a: ReturnType<typeof app>, path: string, ip = '1.1.1.1') => a.handle(new Request(`http://localhost${path}`), ip);

test('health endpoint responds with security headers', async () => {
  const res = await get(app(), '/api/health');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('check returns ranked, deduplicated evidence with signals', async () => {
  const res = await get(app(), `/api/check?claim=${encodeURIComponent(CLAIM)}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  const r = body.result;
  assert.equal(body.ok, true);
  // The BMJ meta-analysis appears in OpenAlex and Europe PMC: merged into one.
  const bmj = r.evidence.filter((e: any) => e.doi === '10.1136/bmj.i6583');
  assert.equal(bmj.length, 1);
  assert.deepEqual(bmj[0].foundIn.sort(), ['europepmc', 'openalex']);
  assert.equal(bmj[0].design, 'meta-analysis');
  // Unrelated graphene paper is filtered out.
  assert.ok(!r.evidence.some((e: any) => /graphene/i.test(e.title)));
  // Retracted record is kept but flagged.
  assert.ok(r.evidence.some((e: any) => e.isRetracted && e.signals.some((s: any) => s.key === 'retracted')));
  assert.ok(r.overview.retracted >= 1);
  assert.equal(r.factChecks.length, 1);
  assert.equal(r.context[0].title, 'Vitamin D');
  assert.ok(r.sources.every((s: any) => s.ok));
  // Crossref retraction check ran for the shown DOIs and found the fixture's correction.
  const cr = r.sources.find((s: any) => s.source === 'crossref');
  assert.ok(cr.ok && cr.count > 0);
  assert.equal(bmj[0].editorialNotices[0].kind, 'correction');
  assert.ok(bmj[0].signals.some((s: any) => s.key === 'corrected'));
});

test('one failing source degrades gracefully and is reported', async () => {
  const res = await get(app({}, fakeFetch({ 'api.semanticscholar.org': 429 })), `/api/check?claim=${encodeURIComponent(CLAIM)}`);
  const r = (await res.json()).result;
  const s2 = r.sources.find((s: any) => s.source === 'semanticscholar');
  assert.equal(s2.ok, false);
  assert.equal(s2.error, 'Rate limited by source');
  assert.ok(r.evidence.length > 0);
  assert.ok(r.overview.notes.some((n: string) => /did not respond/.test(n)));
});

test('fact-check connector is skipped without a key', async () => {
  const a = createApp({ config: loadConfig({}), fetchImpl: fakeFetch() });
  const r = (await (await get(a, `/api/check?claim=${encodeURIComponent(CLAIM)}`)).json()).result;
  const fc = r.sources.find((s: any) => s.source === 'factcheck');
  assert.match(fc.skipped, /No FACTCHECK_API_KEY/);
});

test('invalid claims get 400 with a safe message', async () => {
  const res = await get(app(), '/api/check?claim=hi');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'invalid_claim');
});

test('non-GET methods get 405 and unknown routes 404', async () => {
  const a = app();
  const post = await a.handle(new Request('http://localhost/api/check', { method: 'POST', body: 'x' }), '1');
  assert.equal(post.status, 405);
  assert.equal((await get(a, '/api/nope')).status, 404);
});

test('HEAD /api/check makes no upstream calls', async () => {
  let calls = 0;
  const a = app({}, (async () => {
    calls++;
    return new Response('{}');
  }) as typeof fetch);
  const res = await a.handle(new Request(`http://localhost/api/check?claim=${encodeURIComponent(CLAIM)}`, { method: 'HEAD' }), '1');
  assert.equal(res.status, 200);
  assert.equal(calls, 0);
});

test('rate limiting returns 429 with Retry-After, per client', async () => {
  const a = app({ EVIDENCEOS_CHECKS_PER_MINUTE: '2' });
  const q = (n: number) => `/api/check?claim=${encodeURIComponent(`${CLAIM} number ${n}`)}`;
  assert.equal((await get(a, q(1))).status, 200);
  assert.equal((await get(a, q(2))).status, 200);
  const limited = await get(a, q(3));
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  assert.equal((await get(a, q(4), '2.2.2.2')).status, 200);
});

test('repeat checks are served from cache without new upstream calls', async () => {
  let calls = 0;
  const base = fakeFetch();
  const counting = (async (u: any, i: any) => {
    calls++;
    return base(u, i);
  }) as typeof fetch;
  const a = app({}, counting);
  await get(a, `/api/check?claim=${encodeURIComponent(CLAIM)}`);
  const first = calls;
  const second = await (await get(a, `/api/check?claim=${encodeURIComponent(CLAIM.toUpperCase())}`)).json();
  assert.equal(second.cached, true);
  assert.equal(calls, first);
});

test('upstream errors never expose API keys in responses', async () => {
  const a = createApp({ config: loadConfig({ OPENALEX_API_KEY: 'SUPERSECRET', FACTCHECK_API_KEY: 'SUPERSECRET' }), fetchImpl: fakeFetch({ 'api.openalex.org': 500 }) });
  const text = await (await get(a, `/api/check?claim=${encodeURIComponent(CLAIM)}`)).text();
  assert.ok(!text.includes('SUPERSECRET'));
});

test('partial results (a source failed) expire after 5 minutes, full ones later', async () => {
  let t = 0;
  let calls = 0;
  const base = fakeFetch({ 'api.semanticscholar.org': 429 });
  const counting = (async (u: any, i: any) => {
    calls++;
    return base(u, i);
  }) as typeof fetch;
  const a = createApp({ config: loadConfig({}), fetchImpl: counting, now: () => t });
  const path = `/api/check?claim=${encodeURIComponent(CLAIM)}`;
  await get(a, path);
  const n = calls;
  t = 4 * 60_000;
  assert.equal((await (await get(a, path)).json()).cached, true);
  t = 6 * 60_000;
  assert.equal((await (await get(a, path)).json()).cached, false);
  assert.ok(calls > n);
});

test('TtlCache expires entries and evicts least-recently used', () => {
  let t = 0;
  const c = new TtlCache<number>(2, 100, () => t);
  c.set('a', 1);
  c.set('b', 2);
  c.get('a');
  c.set('c', 3);
  assert.equal(c.get('b'), undefined);
  assert.equal(c.get('a'), 1);
  t = 200;
  assert.equal(c.get('a'), undefined);
});

test('RateLimiter resets after the window', () => {
  let t = 0;
  const r = new RateLimiter(1, 1000, () => t);
  assert.equal(r.check('x'), 0);
  assert.ok(r.check('x') > 0);
  t = 1000;
  assert.equal(r.check('x'), 0);
});

test('static resolver blocks traversal, dotfiles and unknown types', () => {
  assert.equal(resolveStaticPath(WEB_ROOT, '/'), join(WEB_ROOT, 'index.html'));
  assert.equal(resolveStaticPath(WEB_ROOT, '/app.js'), join(WEB_ROOT, 'app.js'));
  assert.equal(resolveStaticPath(WEB_ROOT, '/../package.json'), null);
  assert.equal(resolveStaticPath(WEB_ROOT, '/%2e%2e/%2e%2e/.env'), null);
  assert.equal(resolveStaticPath(WEB_ROOT, '/..%5c..%5cpackage.json'), null);
  assert.equal(resolveStaticPath(WEB_ROOT, '/.env'), null);
  assert.equal(resolveStaticPath(WEB_ROOT, '/x%00.js'), null);
  assert.equal(resolveStaticPath(WEB_ROOT, '/%E0%A4%A'), null);
  assert.equal(resolveStaticPath(WEB_ROOT, '/server.ts'), null);
});

test('config clamps bad numbers and never defaults a contact address', () => {
  const c = loadConfig({ EVIDENCEOS_CHECKS_PER_MINUTE: '-5', EVIDENCEOS_CACHE_TTL_SECONDS: 'abc' });
  assert.equal(c.checksPerMinute, 10);
  assert.equal(c.cacheTtlMs, 6 * 3600 * 1000);
  assert.ok(!c.userAgent.includes('@'));
});

// End-to-end abuse-protection tests through the real request handler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, PASS_HEADER, TOKEN_HEADER } from '../src/server/app.ts';
import { LocalGuardClient } from '../src/guard/client.ts';
import { GuardCore } from '../src/guard/core.ts';
import { configProblems, loadConfig, usesTestTurnstileSecret } from '../src/server/config.ts';
import { SITEVERIFY_URL } from '../src/guard/turnstile.ts';
import { fakeFetch } from './fixtures.ts';

const CHALLENGE_ENV = {
  EVIDENCEOS_CHALLENGE: 'required',
  TURNSTILE_SITE_KEY: 'site-key-for-tests',
  TURNSTILE_SECRET_KEY: 'secret-for-tests-only',
  EVIDENCEOS_PASS_SECRET: 'pass-secret-for-tests-'.padEnd(48, 'x'),
  EVIDENCEOS_CHECKS_PER_MINUTE: '1000',
};

type Verify = (form: URLSearchParams) => unknown;

/** Upstream fixtures + a scriptable Siteverify. Counts calls per host. */
function upstream(verify: Verify = () => ({ success: true, action: 'check' }), overrides: Record<string, unknown> = {}) {
  const calls: Record<string, number> = {};
  const base = fakeFetch(overrides);
  const f = (async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = new URL(url).hostname;
    calls[host] = (calls[host] ?? 0) + 1;
    if (url === SITEVERIFY_URL) {
      const reply = verify(new URLSearchParams(String(init?.body)));
      if (reply instanceof Error) throw reply;
      return new Response(JSON.stringify(reply), { status: 200 });
    }
    return base(input as RequestInfo, init);
  }) as typeof fetch;
  return { f, calls };
}

function makeApp(env: Record<string, string> = {}, opts: { verify?: Verify; overrides?: Record<string, unknown>; guard?: LocalGuardClient; now?: () => number } = {}) {
  const up = upstream(opts.verify, opts.overrides);
  const config = loadConfig({ ...CHALLENGE_ENV, ...env });
  const logs: unknown[] = [];
  const app = createApp({ config, fetchImpl: up.f, guard: opts.guard, now: opts.now, log: (e) => logs.push(e) });
  return { app, calls: up.calls, logs, config };
}

let seq = 0;
const claim = (s = `Vitamin D supplements reduce respiratory infections ${++seq}`) => `/api/check?claim=${encodeURIComponent(s)}`;
function req(path: string, headers: Record<string, string> = {}) {
  return new Request(`http://localhost${path}`, { headers });
}
async function body(res: Response) {
  return (await res.json()) as any;
}

// ---------- configuration ----------

test('config: required mode without secrets fails closed with 503 misconfigured', async () => {
  const config = loadConfig({ EVIDENCEOS_CHALLENGE: 'required' });
  assert.deepEqual(configProblems(config), ['TURNSTILE_SITE_KEY is not set', 'TURNSTILE_SECRET_KEY is not set', 'EVIDENCEOS_PASS_SECRET is not set']);
  const app = createApp({ config, fetchImpl: fakeFetch() });
  const res = await app.handle(req(claim()), '1.1.1.1');
  assert.equal(res.status, 503);
  assert.equal((await body(res)).error.code, 'misconfigured');
  assert.equal((await body(await app.handle(req('/api/health'), '1'))).ready, false);
});

test('config: a short pass secret is rejected; a typo in the mode does not disable protection', () => {
  assert.match(configProblems(loadConfig({ ...CHALLENGE_ENV, EVIDENCEOS_PASS_SECRET: 'short' })).join(), /at least 32/);
  assert.equal(loadConfig({ EVIDENCEOS_CHALLENGE: 'of' }).challenge.mode, 'required');
  assert.equal(loadConfig({ EVIDENCEOS_CHALLENGE: 'OFF' }).challenge.mode, 'off');
  assert.equal(loadConfig({}, { challenge: 'required' }).challenge.mode, 'required');
});

test('config: Cloudflare test secrets are detected', () => {
  assert.equal(usesTestTurnstileSecret(loadConfig({ TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' })), true);
  assert.equal(usesTestTurnstileSecret(loadConfig({ TURNSTILE_SECRET_KEY: '0x4AAAAAAAreal' })), false);
});

test('/api/config exposes only the public site key', async () => {
  const { app } = makeApp();
  const text = await (await app.handle(req('/api/config'), '1')).text();
  assert.deepEqual(JSON.parse(text), { ok: true, challenge: { required: true, siteKey: 'site-key-for-tests' } });
  assert.ok(!text.includes('secret-for-tests-only') && !text.includes('pass-secret'));
});

// ---------- challenge handling ----------

test('challenge: missing token -> 403 challenge_required, no upstream calls', async () => {
  const { app, calls } = makeApp();
  const res = await app.handle(req(claim()), '1.1.1.1');
  assert.equal(res.status, 403);
  assert.equal((await body(res)).error.code, 'challenge_required');
  assert.deepEqual(calls, {});
});

test('challenge: malformed token -> 403 without calling Siteverify', async () => {
  const { app, calls } = makeApp();
  for (const t of ['bad token', '<x>', 'x'.repeat(3000)]) {
    const res = await app.handle(req(claim(), { [TOKEN_HEADER]: t }), '1.1.1.1');
    assert.equal(res.status, 403);
  }
  assert.deepEqual(calls, {});
});

test('challenge: invalid, expired/duplicate tokens are refused with distinct codes', async () => {
  const replies: Record<string, unknown> = {
    bad: { success: false, 'error-codes': ['invalid-input-response'] },
    old: { success: false, 'error-codes': ['timeout-or-duplicate'] },
  };
  const { app } = makeApp({}, { verify: (f) => replies[f.get('response') ?? ''] });
  assert.equal((await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 'bad' }), '1'))).error.code, 'challenge_failed');
  assert.equal((await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 'old' }), '1'))).error.code, 'challenge_expired');
});

test('challenge: Siteverify outage fails closed (503), upstream research APIs untouched', async () => {
  const { app, calls } = makeApp({}, { verify: () => new TypeError('down') });
  const res = await app.handle(req(claim(), { [TOKEN_HEADER]: 'tok' }), '1.1.1.1');
  assert.equal(res.status, 503);
  assert.equal((await body(res)).error.code, 'challenge_unavailable');
  assert.equal(Object.keys(calls).join(), 'challenges.cloudflare.com');
});

test('challenge: valid token -> result + pass; the pass then works without new challenges', async () => {
  const { app, calls } = makeApp();
  const first = await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 'good-token' }), '1.1.1.1'));
  assert.equal(first.ok, true);
  assert.match(first.pass, /^v1\./);
  assert.equal(first.passUses, 20);
  const second = await body(await app.handle(req(claim(), { [PASS_HEADER]: first.pass }), '1.1.1.1'));
  assert.equal(second.ok, true);
  assert.equal(second.passUses, 19);
  assert.equal(calls['challenges.cloudflare.com'], 1, 'Siteverify called once only');
});

test('challenge: the same token cannot be replayed, even if Siteverify were to accept it again', async () => {
  const { app } = makeApp(); // mock Siteverify always says success
  assert.equal((await app.handle(req(claim(), { [TOKEN_HEADER]: 'once' }), '1.1.1.1')).status, 200);
  const replay = await app.handle(req(claim(), { [TOKEN_HEADER]: 'once' }), '2.2.2.2');
  assert.equal(replay.status, 403);
  assert.equal((await body(replay)).error.code, 'challenge_replayed');
});

test('pass: stolen pass used from another network is rejected; tampered pass is rejected', async () => {
  const { app } = makeApp();
  const { pass } = await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 't1' }), '1.1.1.1'));
  assert.equal((await body(await app.handle(req(claim(), { [PASS_HEADER]: pass }), '9.9.9.9'))).error.code, 'pass_invalid');
  const tampered = pass.slice(0, -2) + (pass.endsWith('A') ? 'BB' : 'AA');
  assert.equal((await body(await app.handle(req(claim(), { [PASS_HEADER]: tampered }), '1.1.1.1'))).error.code, 'pass_invalid');
  assert.equal((await body(await app.handle(req(claim(), { [PASS_HEADER]: 'x'.repeat(5000) }), '1.1.1.1'))).error.code, 'pass_invalid');
});

test('pass: expires after its TTL and is exhausted after its use limit', async () => {
  let t = Date.UTC(2026, 11, 25, 12);
  const { app } = makeApp({ EVIDENCEOS_PASS_MAX_USES: '2', EVIDENCEOS_PASS_TTL_SECONDS: '60', EVIDENCEOS_CLIENT_PER_MINUTE: '100' }, { now: () => t });
  const first = await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 'tA' }), '1.1.1.1'));
  assert.equal(first.passUses, 2);
  assert.equal((await app.handle(req(claim(), { [PASS_HEADER]: first.pass }), '1.1.1.1')).status, 200);
  assert.equal((await app.handle(req(claim(), { [PASS_HEADER]: first.pass }), '1.1.1.1')).status, 200);
  assert.equal((await body(await app.handle(req(claim(), { [PASS_HEADER]: first.pass }), '1.1.1.1'))).error.code, 'pass_exhausted');
  const second = await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 'tB' }), '1.1.1.1'));
  t += 61_000;
  assert.equal((await body(await app.handle(req(claim(), { [PASS_HEADER]: second.pass }), '1.1.1.1'))).error.code, 'pass_invalid');
});

test('pass + fresh token: an invalid pass falls back to a valid token', async () => {
  const { app } = makeApp();
  const res = await app.handle(req(claim(), { [PASS_HEADER]: 'v1.garbage.sig', [TOKEN_HEADER]: 'fresh' }), '1.1.1.1');
  assert.equal(res.status, 200);
});

// ---------- bypass attempts ----------

test('bypass: extra, duplicated or missing parameters and oversized URLs are refused', async () => {
  const { app, calls } = makeApp({ EVIDENCEOS_CHALLENGE: 'off' });
  const c = encodeURIComponent('Coffee reduces liver cancer risk');
  for (const q of [`claim=${c}&nocache=1`, `claim=${c}&claim=${c}`, `q=${c}`, '', `claim=${c}&${'a'.repeat(2100)}`]) {
    const res = await app.handle(req(`/api/check?${q}`), '1.1.1.1');
    assert.equal(res.status, 400, q.slice(0, 40));
  }
  assert.deepEqual(calls, {});
});

test('bypass: case, punctuation and spacing variations count as the same claim', async () => {
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_IDENTICAL_CLAIM_WINDOW_SECONDS: '0', EVIDENCEOS_CACHE_ENTRIES: '0' });
  const variants = ['Coffee reduces liver cancer risk', 'COFFEE reduces liver-cancer risk!!', '  coffee   reduces liver cancer, risk? ', 'coffee reduces liver cancer risk.'];
  const statuses = [];
  for (const v of variants) statuses.push((await app.handle(req(`/api/check?claim=${encodeURIComponent(v)}`), '1.1.1.1')).status);
  assert.deepEqual(statuses, [200, 200, 200, 429], 'third repeat allowed (limit 3/10 min), fourth refused');
});

test('bypass: spoofed X-Forwarded-For / CF-Connecting-IP headers do not change the client identity', async () => {
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '2' });
  const codes = [];
  for (let i = 0; i < 4; i++) {
    const r = await app.handle(req(claim(), { 'x-forwarded-for': `10.0.0.${i}`, 'cf-connecting-ip': `10.0.1.${i}`, 'x-real-ip': `10.0.2.${i}` }), '1.1.1.1');
    codes.push(r.status);
  }
  assert.deepEqual(codes, [200, 200, 429, 429]);
});

test('bypass: rotating IPv6 addresses inside one /64 does not reset limits', async () => {
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '2' });
  const codes = [];
  for (const ip of ['2001:db8:aa:bb::1', '2001:db8:aa:bb::2', '2001:db8:aa:bb:ffff::9', '2001:db8:aa:bb:1:2:3:4']) {
    codes.push((await app.handle(req(claim()), ip)).status);
  }
  assert.deepEqual(codes, [200, 200, 429, 429]);
});

test('bypass: cache hits need no challenge but are still rate-limited per client', async () => {
  const { app } = makeApp({ EVIDENCEOS_CACHE_HITS_PER_MINUTE: '3' });
  const path = claim();
  assert.equal((await app.handle(req(path, { [TOKEN_HEADER]: 'warm' }), '1.1.1.1')).status, 200);
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await app.handle(req(path), '5.5.5.5')).status);
  assert.deepEqual(codes, [200, 200, 200, 429]);
});

// ---------- concurrency ----------

test('concurrency: a burst of parallel requests from one client admits exactly the per-minute limit', async () => {
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '5', EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '50' });
  const results = await Promise.all(Array.from({ length: 30 }, () => app.handle(req(claim()), '1.1.1.1')));
  const statuses = results.map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 5);
  assert.equal(statuses.filter((s) => s === 429).length, 25);
});

test('concurrency: in-flight checks per client are capped', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slow = fakeFetch();
  let started = 0;
  const f = (async (u: unknown, i?: RequestInit) => {
    started++;
    await gate;
    return slow(u as RequestInfo, i);
  }) as typeof fetch;
  const app = createApp({ config: loadConfig({ EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '2', EVIDENCEOS_CLIENT_PER_MINUTE: '100' }), fetchImpl: f });
  const p1 = app.handle(req(claim()), '1.1.1.1');
  const p2 = app.handle(req(claim()), '1.1.1.1');
  // Deterministic: wait until both checks are waiting on upstream (4 sources each, no Fact Check key; Europe PMC
  // starts with two searches).
  for (let i = 0; i < 500 && started < 10; i++) await new Promise((r) => setTimeout(r, 2));
  assert.equal(started, 10);
  const third = await app.handle(req(claim()), '1.1.1.1');
  assert.equal(third.status, 429);
  assert.equal((await body(third)).error.code, 'too_many_concurrent');
  release();
  assert.deepEqual([(await p1).status, (await p2).status], [200, 200]);
  assert.equal((await app.handle(req(claim()), '1.1.1.1')).status, 200, 'slots are released');
});

test('concurrency: identical concurrent claims share one upstream fan-out', async () => {
  const { app, calls } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '10' });
  const path = claim();
  const rs = await Promise.all([1, 2, 3].map((i) => app.handle(req(path), `1.1.1.${i}`)));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
  assert.equal(calls['api.openalex.org'], 1);
});

test('multi-isolate: two isolates sharing ONE guard enforce combined limits (Durable Object model)', async () => {
  const shared = new LocalGuardClient(new GuardCore(loadConfig({ EVIDENCEOS_CLIENT_PER_MINUTE: '3' }).guard));
  const a = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '3' }, { guard: shared }).app;
  const b = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '3' }, { guard: shared }).app;
  const codes = [];
  for (const app of [a, b, a, b, a]) codes.push((await app.handle(req(claim()), '1.1.1.1')).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
});

test('multi-isolate: WITHOUT a shared guard each isolate has its own budget (why the Durable Object is required)', async () => {
  const a = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '3' }).app;
  const b = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CLIENT_PER_MINUTE: '3' }).app;
  let ok = 0;
  for (const app of [a, b, a, b, a, b]) if ((await app.handle(req(claim()), '1.1.1.1')).status === 200) ok++;
  assert.equal(ok, 6, 'per-isolate limiters let 2x the intended limit through');
});

// ---------- quota exhaustion and degradation ----------

test('quota: exhausted provider is skipped with a clear reason while others keep working', async () => {
  const { app, calls } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_BUDGET_OPENALEX: '1' });
  await app.handle(req(claim()), '1.1.1.1');
  const r = (await body(await app.handle(req(claim()), '1.1.1.1'))).result;
  const oa = r.sources.find((s: any) => s.source === 'openalex');
  assert.equal(oa.skipped, 'Free daily budget for this source reached');
  assert.ok(r.evidence.length > 0);
  assert.equal(calls['api.openalex.org'], 1);
});

test('quota: all evidence budgets exhausted -> 503 capacity, but cached claims are still served', async () => {
  const { app, calls } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_BUDGET_OPENALEX: '1', EVIDENCEOS_BUDGET_EUROPEPMC: '1', EVIDENCEOS_BUDGET_SEMANTICSCHOLAR: '1' });
  const cachedPath = claim();
  assert.equal((await app.handle(req(cachedPath), '1.1.1.1')).status, 200);
  const res = await app.handle(req(claim()), '1.1.1.1');
  assert.equal(res.status, 503);
  assert.equal((await body(res)).error.code, 'capacity');
  assert.ok(Number(res.headers.get('retry-after')) > 0);
  assert.equal((await body(await app.handle(req(cachedPath), '2.2.2.2'))).cached, true);
  assert.equal(calls['api.openalex.org'], 1);
});

test('quota: global daily budget -> 503 global_daily', async () => {
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_GLOBAL_CHECKS_PER_DAY: '2' });
  await app.handle(req(claim()), '1.1.1.1');
  await app.handle(req(claim()), '2.2.2.2');
  const res = await app.handle(req(claim()), '3.3.3.3');
  assert.equal(res.status, 503);
  assert.equal((await body(res)).error.code, 'global_daily');
});

test('quota: an upstream 429 pauses that provider for everyone (no hammering)', async () => {
  const { app, calls } = makeApp({ EVIDENCEOS_CHALLENGE: 'off' }, { overrides: { 'api.semanticscholar.org': 429 } });
  await app.handle(req(claim()), '1.1.1.1');
  const r = (await body(await app.handle(req(claim()), '2.2.2.2'))).result;
  assert.equal(r.sources.find((s: any) => s.source === 'semanticscholar').skipped, 'Paused after the source rate-limited us');
  assert.equal(calls['api.semanticscholar.org'], 1);
});

test('failure: guard unavailable -> 503 guard_unavailable, no upstream calls (fail closed)', async () => {
  const up = upstream();
  const broken = { scope: 'global' as const, admit: async () => Promise.reject(new Error('DO down')), report: async () => undefined };
  const app = createApp({ config: loadConfig({ EVIDENCEOS_CHALLENGE: 'off' }), fetchImpl: up.f, guard: broken });
  const res = await app.handle(req(claim()), '1.1.1.1');
  assert.equal(res.status, 503);
  assert.equal((await body(res)).error.code, 'guard_unavailable');
  assert.deepEqual(up.calls, {});
});

test('failure: a guard report error does not break the response', async () => {
  const core = new GuardCore(loadConfig({}).guard);
  const flaky = { scope: 'global' as const, admit: (r: any) => Promise.resolve(core.admit(r)), report: async () => Promise.reject(new Error('x')) };
  const app = createApp({ config: loadConfig({ EVIDENCEOS_CHALLENGE: 'off' }), fetchImpl: fakeFetch(), guard: flaky });
  assert.equal((await app.handle(req(claim()), '1.1.1.1')).status, 200);
});

// ---------- privacy ----------

test('privacy: logs and error bodies never contain tokens, passes, IPs, claims or secrets', async () => {
  const { app, logs } = makeApp({}, { verify: () => ({ success: false, 'error-codes': ['invalid-input-response'] }) });
  const secretClaim = 'My private medical condition causes chronic fatigue';
  const res = await app.handle(req(`/api/check?claim=${encodeURIComponent(secretClaim)}`, { [TOKEN_HEADER]: 'tok-SENSITIVE' }), '198.51.100.23');
  const text = await res.text();
  const dump = JSON.stringify(logs) + text;
  for (const s of ['tok-SENSITIVE', '198.51.100.23', 'private medical', 'secret-for-tests-only', 'pass-secret']) assert.ok(!dump.includes(s), s);
});

// ---------- shared IP addresses (carrier-grade NAT, campus networks) ----------
// Defaults under test: 10/min and 500/day per client, 20 uses per pass, 2000/day globally.

test('defaults: shared-IP policy values', () => {
  const g = loadConfig({}).guard;
  assert.equal(g.clientPerMinute, 10);
  assert.equal(g.clientPerDay, 500);
  assert.equal(g.passMaxUses, 20);
  assert.equal(g.globalChecksPerDay, 2000);
  assert.deepEqual(g.providerPerDay, { openalex: 500, europepmc: 3000, semanticscholar: 1000, wikipedia: 3000, factcheck: 1000, crossref: 2000 });
});

test('shared IP: many people behind one address each solve a challenge and use their own pass', async () => {
  let t = Date.UTC(2026, 11, 25, 8);
  const { app } = makeApp({ EVIDENCEOS_CHECKS_PER_MINUTE: '10' }, { now: () => t });
  const NAT = '103.4.145.10';
  const passes: string[] = [];
  for (let user = 0; user < 30; user++) {
    const r = await app.handle(req(claim(), { [TOKEN_HEADER]: `user-${user}-token` }), NAT);
    assert.equal(r.status, 200, `user ${user} first check`);
    passes.push((await body(r)).pass);
    t += 7_000; // ~8 checks per minute across the whole NAT pool
  }
  // Every user keeps working with their own pass, interleaved.
  for (let round = 0; round < 3; round++) {
    for (const pass of passes) {
      const r = await app.handle(req(claim(), { [PASS_HEADER]: pass }), NAT);
      assert.equal(r.status, 200);
      t += 7_000;
    }
  }
  // 30 users x 4 checks = 120 checks from one IP in ~14 minutes: all allowed.
});

test('shared IP: up to 500 checks per day are allowed at a steady rate, then 429 client_daily', async () => {
  let t = Date.UTC(2026, 11, 25, 0, 0, 1);
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CHECKS_PER_MINUTE: '10' }, { now: () => t });
  const NAT = '2001:db8:4400:12::1';
  let ok = 0;
  for (let i = 0; i < 500; i++) {
    const r = await app.handle(req(claim()), NAT.replace(/1$/, String(i % 9))); // different hosts, same /64
    if (r.status === 200) ok++;
    t += 6_100; // just under 10 per minute
  }
  assert.equal(ok, 500);
  const last = await app.handle(req(claim()), NAT);
  assert.equal(last.status, 429);
  assert.equal((await body(last)).error.code, 'client_daily');
  // A different network is unaffected.
  assert.equal((await app.handle(req(claim()), '198.51.100.7')).status, 200);
});

test('shared IP: a burst above 10 per minute is refused with a short Retry-After, then recovers', async () => {
  let t = Date.UTC(2026, 11, 25, 9);
  const { app } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CHECKS_PER_MINUTE: '1000', EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '50' }, { now: () => t });
  const NAT = '103.4.145.11';
  const rs = await Promise.all(Array.from({ length: 15 }, () => app.handle(req(claim()), NAT)));
  const refused = rs.filter((r) => r.status === 429);
  assert.equal(rs.filter((r) => r.status === 200).length, 10);
  assert.equal(refused.length, 5);
  for (const r of refused) assert.ok(Number(r.headers.get('retry-after')) <= 60);
  t += 60_000;
  assert.equal((await app.handle(req(claim()), NAT)).status, 200, 'recovers after the minute window');
});

test('shared IP: one pass is still limited to 20 checks even behind a shared address', async () => {
  let t = Date.UTC(2026, 11, 25, 10);
  const { app } = makeApp({ EVIDENCEOS_CHECKS_PER_MINUTE: '1000' }, { now: () => t });
  const NAT = '103.4.145.12';
  const { pass } = await body(await app.handle(req(claim(), { [TOKEN_HEADER]: 'solo' }), NAT));
  // The challenged check itself is not a pass use: one solved challenge = 1 + 20 checks.
  const codes: number[] = [];
  let lastCode = '';
  for (let i = 0; i < 21; i++) {
    t += 7_000;
    const r = await app.handle(req(claim(), { [PASS_HEADER]: pass }), NAT);
    codes.push(r.status);
    if (r.status !== 200) lastCode = (await body(r)).error.code;
  }
  assert.equal(codes.filter((c) => c === 200).length, 20);
  assert.equal(codes.at(-1), 403);
  assert.equal(lastCode, 'pass_exhausted');
});

test('budgets: with default limits, global and provider budgets cap upstream use even across many shared IPs', async () => {
  let t = Date.UTC(2026, 11, 25, 0, 0, 1);
  const { app, calls } = makeApp({ EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CHECKS_PER_MINUTE: '1000', FACTCHECK_API_KEY: 'test-only' }, { now: () => t });
  const statuses: Record<string, number> = {};
  for (let i = 0; i < 2100; i++) {
    const ip = `198.51.100.${i % 6}`; // 6 NAT pools, each well under 500/day...
    const r = await app.handle(req(claim()), ip);
    const key = r.status === 200 ? '200' : `${r.status}/${(await body(r)).error.code}`;
    statuses[key] = (statuses[key] ?? 0) + 1;
    if (i % 6 === 5) t += 6_100; // ...and under 10/min each
  }
  assert.deepEqual(statuses, { '200': 2000, '503/global_daily': 100 });
  // Budgets count checks. One upstream request per admitted source per check, except Europe PMC: up to three.
  assert.equal(calls['api.openalex.org'], 500);
  assert.equal(calls['api.semanticscholar.org'], 1000);
  assert.equal(calls['factchecktools.googleapis.com'], 1000);
  assert.equal(calls['www.ebi.ac.uk'], 6000);
  assert.equal(calls['en.wikipedia.org'], 2000);
});


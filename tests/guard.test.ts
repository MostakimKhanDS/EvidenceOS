import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientKeyFromIp } from '../src/guard/client-key.ts';
import { GuardCore, MAX_ENTRIES, utcDay, type GuardLimits } from '../src/guard/core.ts';
import { issuePass, verifyPass } from '../src/guard/pass.ts';
import { BoundedMap } from '../src/guard/bounded-map.ts';
import { verifyTurnstile, SITEVERIFY_URL } from '../src/guard/turnstile.ts';

const LIMITS: GuardLimits = {
  clientPerMinute: 3,
  clientPerDay: 5,
  globalChecksPerDay: 8,
  providerPerDay: { openalex: 2, europepmc: 100, semanticscholar: 100, wikipedia: 100, factcheck: 100, crossref: 100 },
  identicalClaimWindowMs: 20_000,
  clientRepeatClaimPer10Min: 2,
  passMaxUses: 3,
  tokenReplayTtlMs: 600_000,
};
const ALL = ['openalex', 'europepmc', 'semanticscholar', 'wikipedia', 'factcheck'] as const;

function core(limits: Partial<GuardLimits> = {}, start = Date.UTC(2026, 11, 25, 12)) {
  const clock = { t: start };
  const g = new GuardCore({ ...LIMITS, ...limits }, () => clock.t);
  let n = 0;
  const admit = (clientKey = 'v4:1.1.1.1', extra: Record<string, unknown> = {}) => g.admit({ clientKey, claimKey: `claim ${n++}`, providers: [...ALL], ...extra });
  return { g, clock, admit };
}

// ---------- client keys ----------

test('client keys: IPv4 exact, IPv6 bucketed by /64, mapped and bracketed forms normalised', () => {
  assert.equal(clientKeyFromIp('203.0.113.7'), 'v4:203.0.113.7');
  assert.equal(clientKeyFromIp('::ffff:203.0.113.7'), 'v4:203.0.113.7');
  const a = clientKeyFromIp('2001:db8:1:2:aaaa::1');
  const b = clientKeyFromIp('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff');
  assert.equal(a, 'v6:2001:0db8:0001:0002::/64');
  assert.equal(a, b, 'rotating the interface ID within a /64 must not create a new client');
  assert.notEqual(a, clientKeyFromIp('2001:db8:1:3::1'));
  assert.equal(clientKeyFromIp('[2001:db8::1]'), 'v6:2001:0db8:0000:0000::/64');
  assert.equal(clientKeyFromIp('fe80::1%eth0'), 'v6:fe80:0000:0000:0000::/64');
});

test('client keys: malformed or missing addresses share one "unknown" bucket (fail safe)', () => {
  for (const bad of ['', null, undefined, 'unknown', '999.1.1.1', '1.2.3', 'abc', '1::2::3', '12345::1', '1.2.3.4, 5.6.7.8']) {
    assert.equal(clientKeyFromIp(bad as string), 'unknown', String(bad));
  }
});

// ---------- passes ----------

const SECRET = 'p'.repeat(40);

test('pass: issued pass verifies for the same client', async () => {
  const { pass } = await issuePass(SECRET, 'v4:1.1.1.1', 60_000, 1000);
  const v = await verifyPass(SECRET, pass, 'v4:1.1.1.1', 2000);
  assert.equal(v.ok, true);
});

test('pass: tampering, wrong secret, wrong client, expiry and junk are rejected', async () => {
  const { pass } = await issuePass(SECRET, 'v4:1.1.1.1', 60_000, 1000);
  const [v, body, sig] = pass.split('.');
  const forgedBody = btoa(JSON.stringify({ id: 'x', exp: 9e15, ck: 'y' })).replace(/=+$/, '');
  assert.deepEqual(await verifyPass(SECRET, `${v}.${forgedBody}.${sig}`, 'v4:1.1.1.1', 2000), { ok: false, reason: 'bad_signature' });
  assert.deepEqual(await verifyPass('q'.repeat(40), pass, 'v4:1.1.1.1', 2000), { ok: false, reason: 'bad_signature' });
  assert.deepEqual(await verifyPass(SECRET, pass, 'v4:2.2.2.2', 2000), { ok: false, reason: 'wrong_client' });
  assert.deepEqual(await verifyPass(SECRET, pass, 'v4:1.1.1.1', 61_001), { ok: false, reason: 'expired' });
  for (const junk of ['', 'v1', 'v2.a.b', `v1.${body}`, `v1.${body}.${sig}.x`, `v1.!!.${sig}`, 'v1.' + 'a'.repeat(500) + '.b']) {
    assert.equal((await verifyPass(SECRET, junk, 'v4:1.1.1.1', 2000)).ok, false, junk.slice(0, 20));
  }
});

// ---------- Turnstile Siteverify ----------

function siteverify(reply: unknown, status = 200, capture?: (body: URLSearchParams, init: RequestInit) => void): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), SITEVERIFY_URL);
    capture?.(new URLSearchParams(String(init?.body)), init ?? {});
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status });
  }) as typeof fetch;
}

const NOW = Date.parse('2026-12-25T12:00:00Z');
const base = { secret: 's3cret', token: 'tok.en-123_x', maxAgeMs: 300_000, now: NOW };

test('turnstile: success posts secret, token and remote IP, and never follows redirects', async () => {
  let sent: URLSearchParams | undefined;
  let init: RequestInit | undefined;
  const r = await verifyTurnstile({
    ...base,
    remoteIp: '203.0.113.7',
    fetchImpl: siteverify({ success: true, hostname: 'evidenceos.example', action: 'check', challenge_ts: '2026-12-25T11:59:00Z' }, 200, (b, i) => {
      sent = b;
      init = i;
    }),
    expectedHostnames: ['evidenceos.example'],
    expectedAction: 'check',
  });
  assert.deepEqual(r, { ok: true });
  assert.equal(sent?.get('secret'), 's3cret');
  assert.equal(sent?.get('response'), 'tok.en-123_x');
  assert.equal(sent?.get('remoteip'), '203.0.113.7');
  assert.equal(init?.redirect, 'manual');
});

test('turnstile: duplicate/expired, failure, wrong hostname/action and stale solves are refused', async () => {
  const cases: Array<[unknown, string]> = [
    [{ success: false, 'error-codes': ['timeout-or-duplicate'] }, 'challenge_expired'],
    [{ success: false, 'error-codes': ['invalid-input-response'] }, 'challenge_failed'],
    [{ success: false }, 'challenge_failed'],
    [{ success: true, hostname: 'evil.example', action: 'check' }, 'challenge_failed'],
    [{ success: true, hostname: 'evidenceos.example', action: 'login' }, 'challenge_failed'],
    [{ success: true, hostname: 'evidenceos.example', action: 'check', challenge_ts: '2026-12-25T11:50:00Z' }, 'challenge_expired'],
    [{ success: 'true', hostname: 'evidenceos.example', action: 'check' }, 'challenge_failed'],
  ];
  for (const [reply, code] of cases) {
    const r = await verifyTurnstile({ ...base, fetchImpl: siteverify(reply), expectedHostnames: ['evidenceos.example'], expectedAction: 'check' });
    assert.equal(r.ok ? 'ok' : r.code, code, JSON.stringify(reply));
  }
});

test('turnstile: test-key replies skip action/hostname checks ONLY when a test secret is configured', async () => {
  const testReply = { success: true, hostname: 'example.com', 'error-codes': [], metadata: { result_with_testing_key: true }, challenge_ts: '2026-12-25T11:59:30Z' };
  const strict = { expectedHostnames: ['evidenceos.example'], expectedAction: 'check' };
  const withTest = await verifyTurnstile({ ...base, fetchImpl: siteverify(testReply), ...strict, allowTestingKeyResults: true });
  assert.deepEqual(withTest, { ok: true });
  // A production deployment (real secret) never relaxes, even if a reply carried the flag.
  const prod = await verifyTurnstile({ ...base, fetchImpl: siteverify(testReply), ...strict });
  assert.equal(prod.ok ? 'ok' : prod.code, 'challenge_failed');
  // Flag missing: still strict, even with a test secret.
  const noFlag = await verifyTurnstile({ ...base, fetchImpl: siteverify({ success: true, hostname: 'example.com' }), ...strict, allowTestingKeyResults: true });
  assert.equal(noFlag.ok ? 'ok' : noFlag.code, 'challenge_failed');
  // Test keys never bypass a failed result or a stale solve.
  const failed = await verifyTurnstile({ ...base, fetchImpl: siteverify({ success: false, 'error-codes': ['invalid-input-response'], metadata: { result_with_testing_key: true } }), allowTestingKeyResults: true });
  assert.equal(failed.ok ? 'ok' : failed.code, 'challenge_failed');
  const stale = await verifyTurnstile({ ...base, fetchImpl: siteverify({ ...testReply, challenge_ts: '2026-12-25T11:00:00Z' }), ...strict, allowTestingKeyResults: true });
  assert.equal(stale.ok ? 'ok' : stale.code, 'challenge_expired');
});

test('turnstile: fails CLOSED when Siteverify is down, errors, misconfigured or returns junk', async () => {
  const down = (async () => {
    throw new TypeError('network');
  }) as typeof fetch;
  const results = await Promise.all([
    verifyTurnstile({ ...base, fetchImpl: down }),
    verifyTurnstile({ ...base, fetchImpl: siteverify({}, 500) }),
    verifyTurnstile({ ...base, fetchImpl: siteverify('<html>') }),
    verifyTurnstile({ ...base, fetchImpl: siteverify('x'.repeat(20_000)) }),
    verifyTurnstile({ ...base, fetchImpl: siteverify({ success: false, 'error-codes': ['invalid-input-secret'] }) }),
    verifyTurnstile({ ...base, fetchImpl: siteverify({}, 302) }),
  ]);
  for (const r of results) assert.equal(r.ok ? 'ok' : r.code, 'challenge_unavailable');
});

test('turnstile: malformed tokens are rejected without calling Siteverify', async () => {
  let called = false;
  const spy = (async () => {
    called = true;
    return new Response('{}');
  }) as typeof fetch;
  for (const token of ['', 'a b', '<script>', 'x'.repeat(2049), 'tok\n']) {
    const r = await verifyTurnstile({ ...base, token, fetchImpl: spy });
    assert.equal(r.ok, false);
  }
  assert.equal(called, false);
});

// ---------- GuardCore ----------

test('guard: per-client minute limit, then recovery after the window', () => {
  const { admit, clock } = core();
  for (let i = 0; i < 3; i++) assert.equal(admit().ok, true);
  const d = admit();
  assert.equal(d.ok ? 'ok' : d.code, 'client_rate');
  assert.ok(!d.ok && d.retryAfterSec >= 1 && d.retryAfterSec <= 60);
  assert.equal(admit('v4:9.9.9.9').ok, true, 'other clients unaffected');
  clock.t += 60_000;
  assert.equal(admit().ok, true);
});

test('guard: per-client daily limit resets at UTC midnight', () => {
  const { admit, clock } = core({ clientPerMinute: 100 });
  for (let i = 0; i < 5; i++) assert.equal(admit().ok, true);
  const d = admit();
  assert.equal(d.ok ? 'ok' : d.code, 'client_daily');
  assert.ok(!d.ok && d.retryAfterSec === 12 * 3600, 'retry at next UTC midnight');
  clock.t = Date.UTC(2026, 11, 26, 0, 0, 1);
  assert.equal(admit().ok, true);
});

test('guard: global daily budget stops everyone, regardless of client rotation', () => {
  const { admit } = core({ clientPerMinute: 100, clientPerDay: 100 });
  for (let i = 0; i < 8; i++) assert.equal(admit(`v4:10.0.0.${i}`).ok, true);
  const d = admit('v4:10.0.0.200');
  assert.equal(d.ok ? 'ok' : d.code, 'global_daily');
});

test('guard: provider budgets degrade gracefully, then capacity when all evidence sources are exhausted', () => {
  const { admit } = core({ clientPerMinute: 100, clientPerDay: 100, providerPerDay: { openalex: 1, europepmc: 1, semanticscholar: 1, wikipedia: 0, factcheck: 5, crossref: 5 } });
  const first = admit();
  assert.ok(first.ok);
  assert.deepEqual(first.ok && first.providers, { openalex: 'ok', europepmc: 'ok', semanticscholar: 'ok', wikipedia: 'budget', factcheck: 'ok' });
  const second = admit();
  assert.equal(second.ok ? 'ok' : second.code, 'capacity');
});

test('guard: 429 from a provider triggers exponential global cooldown; success clears it', () => {
  const { g, admit, clock } = core({ clientPerMinute: 100, clientPerDay: 100, globalChecksPerDay: 100, providerPerDay: { openalex: 100, europepmc: 100, semanticscholar: 100, wikipedia: 100, factcheck: 100, crossref: 100 } });
  g.report([{ provider: 'openalex', outcome: 'rate_limited' }]);
  let d = admit();
  assert.equal(d.ok && d.providers.openalex, 'cooldown');
  clock.t += 61_000;
  d = admit();
  assert.equal(d.ok && d.providers.openalex, 'ok', 'first cooldown is 60 s');
  g.report([{ provider: 'openalex', outcome: 'rate_limited' }]);
  g.report([{ provider: 'openalex', outcome: 'rate_limited' }]);
  clock.t += 61_000;
  d = admit();
  assert.equal(d.ok && d.providers.openalex, 'cooldown', 'third 429 => 4 min cooldown');
  g.report([{ provider: 'openalex', outcome: 'ok' }]);
  d = admit();
  assert.equal(d.ok && d.providers.openalex, 'ok');
});

test('guard: when every evidence source is cooling down, retry-after points at the earliest recovery', () => {
  const { g, admit } = core({ clientPerMinute: 100 });
  g.report([
    { provider: 'openalex', outcome: 'rate_limited' },
    { provider: 'europepmc', outcome: 'rate_limited' },
    { provider: 'semanticscholar', outcome: 'rate_limited' },
  ]);
  const d = admit();
  assert.ok(!d.ok && d.code === 'capacity' && d.retryAfterSec <= 60);
});

test('guard: identical claim fans out at most once per window globally; per-client repeats are capped', () => {
  const { g, clock } = core({ clientPerMinute: 100, clientPerDay: 100 });
  const ask = (client: string, claim: string) => g.admit({ clientKey: client, claimKey: claim, providers: [...ALL] });
  assert.equal(ask('v4:1.1.1.1', 'same').ok, true);
  const dup = ask('v4:2.2.2.2', 'same');
  assert.equal(dup.ok ? 'ok' : dup.code, 'duplicate_recent');
  clock.t += 21_000;
  assert.equal(ask('v4:1.1.1.1', 'same').ok, true);
  clock.t += 21_000;
  const rep = ask('v4:1.1.1.1', 'same');
  assert.equal(rep.ok ? 'ok' : rep.code, 'repeat_claim');
});

test('guard: a Turnstile token can be used once; replays are refused even after denial elsewhere', () => {
  const { admit } = core();
  assert.equal(admit('v4:1.1.1.1', { tokenHash: 'h1' }).ok, true);
  const again = admit('v4:3.3.3.3', { tokenHash: 'h1' });
  assert.equal(again.ok ? 'ok' : again.code, 'challenge_replayed');
});

test('guard: passes are limited to passMaxUses admitted checks', () => {
  const { admit } = core({ clientPerMinute: 100 });
  const pass = { id: 'p1', exp: Date.now() + 1e9 };
  const left = [0, 1, 2].map(() => {
    const d = admit('v4:1.1.1.1', { pass });
    return d.ok ? d.passUsesLeft : -1;
  });
  assert.deepEqual(left, [2, 1, 0]);
  const d = admit('v4:1.1.1.1', { pass });
  assert.equal(d.ok ? 'ok' : d.code, 'pass_exhausted');
});

test('guard: a denied request consumes no budget', () => {
  const { g, admit } = core({ clientPerMinute: 1 });
  admit();
  const before = g.usage();
  for (let i = 0; i < 20; i++) admit();
  assert.deepEqual(g.usage(), before);
});

test('guard: daily budgets survive snapshot/restore (Durable Object eviction or restart)', () => {
  const { g, admit } = core({ clientPerMinute: 100 });
  admit();
  admit();
  const snap = g.snapshot();
  const fresh = new GuardCore(LIMITS, () => Date.UTC(2026, 11, 25, 13));
  fresh.restore(snap);
  assert.deepEqual(fresh.usage(), { day: '2026-12-25', globalChecks: 2, providerCounts: { openalex: 2, europepmc: 2, semanticscholar: 2, wikipedia: 2, factcheck: 2 } });
  // Openalex budget (2) is now spent in the restored instance too.
  const d = fresh.admit({ clientKey: 'v4:5.5.5.5', claimKey: 'z', providers: [...ALL] });
  assert.equal(d.ok && d.providers.openalex, 'budget');
  // A snapshot from a previous day does not carry yesterday's counts into today.
  const tomorrow = new GuardCore(LIMITS, () => Date.UTC(2026, 11, 26, 1));
  tomorrow.restore(snap);
  assert.equal(tomorrow.usage().globalChecks, 0);
  // Junk snapshots are ignored.
  const j = new GuardCore(LIMITS);
  j.restore({ v: 9 });
  j.restore('x');
  assert.equal(j.usage().globalChecks, 0);
});

test('persistence: EXACTLY which protections survive a Durable Object restart or eviction', () => {
  // Documents real behaviour; see docs/ARCHITECTURE.md "What is persisted". Do not weaken without updating the docs.
  const t = Date.UTC(2026, 11, 25, 12);
  const limits = { ...LIMITS, clientPerMinute: 2, clientPerDay: 3, globalChecksPerDay: 100, clientRepeatClaimPer10Min: 1, providerPerDay: { openalex: 3, europepmc: 100, semanticscholar: 100, wikipedia: 100, factcheck: 100, crossref: 100 } };
  const before = new GuardCore(limits, () => t);
  const pass = { id: 'pass-1', exp: t + 1_800_000 };
  const req = (claimKey: string, extra: object = {}) => ({ clientKey: 'v4:1.1.1.1', claimKey, providers: [...ALL], ...extra });
  assert.equal(before.admit(req('a', { tokenHash: 'tok-1', pass })).ok, true);
  assert.equal(before.admit(req('b', { pass })).ok, true);
  before.report([{ provider: 'semanticscholar', outcome: 'rate_limited' }]);
  // Before the restart every protection is active:
  const deny = (g: GuardCore, r: object) => { const d = g.admit(r as any); return d.ok ? 'ok' : d.code; };
  assert.equal(deny(before, req('c')), 'client_rate');
  assert.equal(deny(before, { ...req('d'), clientKey: 'v4:2.2.2.2', tokenHash: 'tok-1' }), 'challenge_replayed');

  // Restart: a new instance restores only the stored snapshot.
  const after = new GuardCore(limits, () => t + 1000);
  after.restore(JSON.parse(JSON.stringify(before.snapshot())));

  // PERSISTENT: global daily count, provider budgets, provider cooldowns.
  assert.equal(after.usage().globalChecks, 2);
  assert.equal(after.usage().providerCounts.openalex, 2);
  const d = after.admit({ clientKey: 'v4:3.3.3.3', claimKey: 'e', providers: [...ALL] });
  assert.ok(d.ok);
  assert.equal(d.providers.semanticscholar, 'cooldown', 'cooldown persisted');
  assert.equal(deny(after, { clientKey: 'v4:4.4.4.4', claimKey: 'f', providers: ['openalex'] }), 'capacity', 'openalex budget 3 is spent across the restart');

  // RESET (in memory only): per-client minute/day counts, repeat-claim counts, identical-claim gate,
  // token replay markers and pass use counts.
  assert.equal(deny(after, req('a', { tokenHash: 'tok-1', pass })), 'ok', 'replay marker, repeat-claim count and client minute count were all lost');
  const p = after.admit(req('g', { pass }));
  assert.ok(p.ok && p.passUsesLeft === LIMITS.passMaxUses - 2, 'pass use count restarted from zero (2 uses since restart)');
});

test('guard: memory stays bounded and admission stays fast under a flood of unique clients', () => {
  const { g } = core({ clientPerMinute: 1, clientPerDay: 1_000_000, globalChecksPerDay: 1_000_000, identicalClaimWindowMs: 0, providerPerDay: { openalex: 1e9, europepmc: 1e9, semanticscholar: 1e9, wikipedia: 1e9, factcheck: 1e9, crossref: 1e9 } });
  let worst = 0;
  const t0 = performance.now();
  for (let i = 0; i < 200_000; i++) {
    const t = performance.now();
    g.admit({ clientKey: `v4:flood-${i}`, claimKey: `c${i}`, providers: ['europepmc'] });
    worst = Math.max(worst, performance.now() - t);
  }
  const perCallMs = (performance.now() - t0) / 200_000;
  // Bounds are ~10x above measured values (avg ~0.007 ms, worst ~15 ms incl. GC) so that a busy machine
  // does not flake, yet far below the regressions they guard against (O(n) sweep: ~0.6 ms average;
  // batch sweep: 1.4 s pause).
  assert.ok(perCallMs < 0.1, `average ${perCallMs.toFixed(4)} ms per admission`);
  assert.ok(worst < 300, `worst single admission ${worst.toFixed(1)} ms`);
  const sizes = Object.values(g as unknown as Record<string, unknown>).filter((v) => v instanceof BoundedMap).map((m) => (m as BoundedMap<unknown>).size);
  assert.equal(sizes.length, 6);
  assert.ok(sizes.every((s) => s <= MAX_ENTRIES), `map sizes ${sizes.join(',')}`);
});

test('BoundedMap: bounded size, promotion on read, delete and clear', () => {
  const m = new BoundedMap<number>(4); // generations of 2
  m.set('a', 1);
  m.set('b', 2); // a,b rotate to prev
  m.set('c', 3);
  assert.equal(m.get('a'), 1, 'promoted from previous generation');
  for (let i = 0; i < 10; i++) m.set(`k${i}`, i);
  assert.ok(m.size <= 4);
  assert.equal(m.get('c'), undefined, 'old entries are forgotten');
  m.set('z', 9);
  m.delete('z');
  assert.equal(m.get('z'), undefined);
  m.clear();
  assert.equal(m.size, 0);
});

test('utcDay is UTC-based', () => {
  assert.equal(utcDay(Date.UTC(2026, 11, 25, 23, 59)), '2026-12-25');
  assert.equal(utcDay(Date.UTC(2026, 11, 26, 0, 0)), '2026-12-26');
});

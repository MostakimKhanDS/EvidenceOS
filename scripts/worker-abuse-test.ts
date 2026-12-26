// Local Cloudflare Worker abuse-protection test (workerd via `wrangler dev`).
// No Cloudflare account, no deployment. Run: npm run test:worker
//
// Phase 1: Turnstile against the REAL Siteverify API using Cloudflare's
//          published test secret (accepts only the dummy token).
// Phase 2: two Worker processes (A, B) sharing ONE Durable Object guard: combined per-client limit.
// Phase 3: concurrent requests across A and B against a global budget, then a
//          restart of both processes: the budget must persist.
// Phase 4: Durable Object restart with the challenge REQUIRED: records which
//          protections persist (global budget) and which reset (pass use count,
//          token-replay marker, per-client minute count). The reset results are
//          the documented behaviour, not a goal: see docs/ARCHITECTURE.md.
//
// Live calls: only Europe PMC (other providers get budget 0), about 17 requests in total.

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WRANGLER = `${ROOT}node_modules/wrangler/bin/wrangler.js`;
const RUN = Date.now().toString(36);
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', XDG_CONFIG_HOME: `${ROOT}.wrangler/config`, WRANGLER_LOG_PATH: `${ROOT}.wrangler/logs` };
const TEST_SITE_KEY = '1x00000000000000000000AA'; // Cloudflare's published test site key (public)
const TEST_SECRET = '1x0000000000000000000000000000000AA'; // Cloudflare's published always-pass test secret (public)
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';
const ONLY_EUROPEPMC = { EVIDENCEOS_BUDGET_OPENALEX: '0', EVIDENCEOS_BUDGET_SEMANTICSCHOLAR: '0', EVIDENCEOS_BUDGET_WIKIPEDIA: '0', EVIDENCEOS_BUDGET_FACTCHECK: '0' };

// Wrangler's dev registry (project-local because XDG_CONFIG_HOME points into
// .wrangler/). Force-killed sessions leave stale entries pointing at dead
// ports; a second process that reads one gets "Network connection lost" from
// the Durable Object binding. Found while building this test. Clearing the
// registry and waiting for A's fresh entry makes the cross-process runs
// deterministic.
const REGISTRY = `${ROOT}.wrangler/config/.wrangler/registry/`;
function clearRegistry() {
  rmSync(REGISTRY, { recursive: true, force: true });
}
async function registered(name: string) {
  for (let i = 0; i < 60; i++) {
    if (existsSync(REGISTRY + name)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`dev registry entry for ${name} did not appear`);
}

const procs: ChildProcess[] = [];
const results: Array<{ name: string; ok: boolean; detail: string }> = [];

function check(name: string, ok: boolean, detail: string) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`);
}

function start(label: string, config: string, port: number, persist: string, vars: Record<string, string>): ChildProcess {
  const args = [WRANGLER, 'dev', '-c', config, '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 1000), '--persist-to', persist, '--show-interactive-dev-session=false'];
  for (const [k, v] of Object.entries(vars)) args.push('--var', `${k}:${v}`);
  const p = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '';
  p.stdout?.on('data', (d) => (log += d));
  p.stderr?.on('data', (d) => (log += d));
  (p as any).log = () => log;
  (p as any).label = label;
  procs.push(p);
  return p;
}

function stop(p: ChildProcess) {
  if (p.exitCode !== null || !p.pid) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    else p.kill('SIGTERM');
  } catch {
    /* already gone */
  }
}

async function ready(port: number, p: ChildProcess) {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`worker on ${port} did not start:\n${(p as any).log().slice(-2000)}`);
}

let n = 0;
/** Letters only, new every time, matching no paper: such a check needs no Crossref call and stays short. */
const nonsense = () => `zq${[...`${RUN}${n}`].map((c) => String.fromCharCode(97 + (parseInt(c, 36) % 26))).join('')}`;
async function checkClaim(port: number, headers: Record<string, string> = {}, real = false) {
  n++;
  const claim = real ? `Vitamin D supplementation and respiratory infection risk ${RUN} ${n}` : `${nonsense()}x reduces ${nonsense()}y`;
  const r = await fetch(`http://127.0.0.1:${port}/api/check?claim=${encodeURIComponent(claim)}`, { headers });
  const body = (await r.json().catch(() => ({}))) as any;
  return { status: r.status, code: body?.error?.code as string | undefined, body };
}

async function phase1() {
  console.log('\n--- Phase 1: Turnstile with the real Siteverify API (test secret) ---');
  const a = start('A', 'wrangler.jsonc', 8789, `${ROOT}.wrangler/test-state/${RUN}-p1`, {
    EVIDENCEOS_CHALLENGE: 'required', TURNSTILE_SITE_KEY: TEST_SITE_KEY, TURNSTILE_SECRET_KEY: TEST_SECRET,
    EVIDENCEOS_PASS_SECRET: randomBytes(32).toString('hex'), EVIDENCEOS_CHECKS_PER_MINUTE: '1000', ...ONLY_EUROPEPMC,
  });
  await ready(8789, a);
  const cfg = await (await fetch('http://127.0.0.1:8789/api/config')).json();
  check('config reports challenge required', cfg?.challenge?.required === true, JSON.stringify(cfg));
  let r = await checkClaim(8789);
  check('no token -> 403 challenge_required', r.status === 403 && r.code === 'challenge_required', `${r.status} ${r.code}`);
  r = await checkClaim(8789, { 'x-turnstile-token': 'not a token' });
  check('malformed token -> 403 challenge_failed', r.status === 403 && r.code === 'challenge_failed', `${r.status} ${r.code}`);
  r = await checkClaim(8789, { 'x-turnstile-token': DUMMY_TOKEN }, true);
  const pass = r.body?.pass as string | undefined;
  const src = (r.body?.result?.sources ?? []).map((s: any) => `${s.source}:${s.ok ? 'ok' : s.skipped ? 'skipped' : s.error}`).join(',');
  check('dummy token verified by real Siteverify -> 200 + pass', r.status === 200 && typeof pass === 'string', `${r.status} pass=${pass ? 'yes' : 'no'} sources=${src}`);
  check('budget-0 providers skipped, Europe PMC called', /openalex:skipped/.test(src) && /europepmc:(ok|Timed out|Network error|Rate limited)/.test(src), src);
  r = await checkClaim(8789, { 'x-turnstile-token': DUMMY_TOKEN });
  check('same token replayed -> 403 challenge_replayed (guard in Durable Object)', r.status === 403 && r.code === 'challenge_replayed', `${r.status} ${r.code}`);
  r = await checkClaim(8789, { 'x-evidenceos-pass': pass ?? '' });
  check('pass reused -> 200, one use consumed', r.status === 200 && r.body?.passUses === 19, `${r.status} passUses=${r.body?.passUses}`);
  r = await checkClaim(8789, { 'x-evidenceos-pass': `${pass}x` });
  check('tampered pass -> 403 pass_invalid', r.status === 403 && r.code === 'pass_invalid', `${r.status} ${r.code}`);
  r = await checkClaim(8789, { 'x-evidenceos-pass': pass ?? '', 'cf-connecting-ip': '203.0.113.99' });
  check('observe: client-supplied CF-Connecting-IP locally', true, r.code === 'pass_invalid' ? 'workerd passes the header through locally (Cloudflare overwrites it in production)' : `header ignored locally (status ${r.status})`);
  stop(a);
  await waitClosed(8789);
}

async function phase2() {
  console.log('\n--- Phase 2: two Worker processes sharing ONE Durable Object ---');
  const persist = `${ROOT}.wrangler/test-state/${RUN}-p2`;
  const vars = { EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CHECKS_PER_MINUTE: '1000', EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '50', EVIDENCEOS_CLIENT_PER_MINUTE: '4', ...ONLY_EUROPEPMC };
  clearRegistry();
  const a = start('A', 'wrangler.jsonc', 8789, persist, vars);
  await ready(8789, a);
  await registered('evidenceos');
  const b = start('B', 'scripts/workerd/isolate-b.jsonc', 8791, `${persist}-b`, vars);
  await ready(8791, b);
  // Sent together: admission is what is tested, so the result must not depend on how fast Europe PMC answers.
  const rs = await Promise.all([8789, 8791, 8789, 8791, 8789, 8791].map((port) => checkClaim(port)));
  const admitted = rs.filter((r) => r.status === 200).length;
  const limited = rs.filter((r) => r.code === 'client_rate').length;
  check('per-client limit (4/min) enforced ACROSS processes A and B', admitted === 4 && limited === 2, `200x${admitted}, client_rate x${limited}, A:${rs.filter((_, k) => k % 2 === 0).map((r) => r.status)} B:${rs.filter((_, k) => k % 2 === 1).map((r) => r.status)}`);
  stop(b);
  stop(a);
  await waitClosed(8789);
  await waitClosed(8791);
}

async function phase3() {
  console.log('\n--- Phase 3: concurrent requests across A and B, then restart ---');
  const persist = `${ROOT}.wrangler/test-state/${RUN}-p3`;
  const vars = { EVIDENCEOS_CHALLENGE: 'off', EVIDENCEOS_CHECKS_PER_MINUTE: '1000', EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '50', EVIDENCEOS_CLIENT_PER_MINUTE: '100', EVIDENCEOS_GLOBAL_CHECKS_PER_DAY: '5', ...ONLY_EUROPEPMC };
  clearRegistry();
  let a = start('A', 'wrangler.jsonc', 8789, persist, vars);
  await ready(8789, a);
  await registered('evidenceos');
  let b = start('B', 'scripts/workerd/isolate-b.jsonc', 8791, `${persist}-b`, vars);
  await ready(8791, b);
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => checkClaim(i % 2 ? 8791 : 8789)));
  const admitted = rs.filter((r) => r.status === 200).length;
  const refused = rs.filter((r) => r.status === 503 && r.code === 'global_daily').length;
  check('12 concurrent requests over 2 processes: exactly 5 admitted (global budget 5)', admitted === 5 && refused === 7, `200x${admitted}, 503 global_daily x${refused}, other: ${rs.filter((r) => r.status !== 200 && r.code !== 'global_daily').map((r) => `${r.status}/${r.code}`).join(',') || 'none'}`);
  stop(b);
  stop(a);
  await waitClosed(8789);
  await waitClosed(8791);
  clearRegistry();
  a = start('A', 'wrangler.jsonc', 8789, persist, vars);
  await ready(8789, a);
  await registered('evidenceos');
  b = start('B', 'scripts/workerd/isolate-b.jsonc', 8791, `${persist}-b`, vars);
  await ready(8791, b);
  const after = await Promise.all([checkClaim(8789), checkClaim(8791)]);
  check('after restarting both processes the global budget is still spent (persisted in Durable Object storage)', after.every((r) => r.status === 503 && r.code === 'global_daily'), after.map((r) => `${r.status}/${r.code}`).join(' '));
  stop(b);
  stop(a);
}

async function phase4() {
  console.log('\n--- Phase 4: what survives a Durable Object restart (challenge required) ---');
  const persist = `${ROOT}.wrangler/test-state/${RUN}-p4`;
  const vars = {
    EVIDENCEOS_CHALLENGE: 'required', TURNSTILE_SITE_KEY: TEST_SITE_KEY, TURNSTILE_SECRET_KEY: TEST_SECRET,
    EVIDENCEOS_PASS_SECRET: randomBytes(32).toString('hex'), EVIDENCEOS_CHECKS_PER_MINUTE: '1000',
    EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT: '50', EVIDENCEOS_CLIENT_PER_MINUTE: '3', EVIDENCEOS_GLOBAL_CHECKS_PER_DAY: '5', ...ONLY_EUROPEPMC,
  };
  clearRegistry();
  let a = start('A', 'wrangler.jsonc', 8789, persist, vars);
  await ready(8789, a);
  const first = await checkClaim(8789, { 'x-turnstile-token': DUMMY_TOKEN });
  const pass = first.body?.pass as string;
  const more = await Promise.all([1, 2, 3].map(() => checkClaim(8789, { 'x-evidenceos-pass': pass })));
  const replay = await checkClaim(8789, { 'x-turnstile-token': DUMMY_TOKEN });
  const uses = more.filter((r) => r.status === 200).map((r) => r.body?.passUses as number).sort((x, y) => y - x);
  check('before restart: 3 checks, pass uses 20 -> 19 -> 18', first.status === 200 && uses.join() === '19,18', `${first.status} ${uses.join(' ')}`);
  check('before restart: per-client minute limit (3) active', more.filter((r) => r.code === 'client_rate').length === 1, more.map((r) => r.code ?? r.status).join(' '));
  check('before restart: token replay blocked', replay.code === 'challenge_replayed', `${replay.status}/${replay.code}`);
  stop(a);
  await waitClosed(8789);
  a = start('A', 'wrangler.jsonc', 8789, persist, vars);
  await ready(8789, a);
  const after1 = await checkClaim(8789, { 'x-evidenceos-pass': pass });
  const after2 = await checkClaim(8789, { 'x-turnstile-token': DUMMY_TOKEN });
  const after3 = await checkClaim(8789, { 'x-evidenceos-pass': pass });
  check('RESETS: pass use count restarts (passUses 19 again, not 17)', after1.status === 200 && after1.body?.passUses === 19, `${after1.status} passUses=${after1.body?.passUses}`);
  check('RESETS: per-client minute count (request allowed right after restart)', after1.status === 200, `${after1.status}`);
  check('RESETS: our token-replay marker (same token admitted; with a real secret Siteverify itself rejects reuse)', after2.status === 200, `${after2.status}/${after2.code ?? ''}`);
  check('PERSISTS: global daily budget (3 before + 2 after = 5, then global_daily)', after3.status === 503 && after3.code === 'global_daily', `${after3.status}/${after3.code}`);
  stop(a);
  await waitClosed(8789);
}

async function portsFree() {
  for (const port of [8789, 8791]) {
    const busy = await fetch(`http://127.0.0.1:${port}/api/health`).then(() => true, () => false);
    if (busy) throw new Error(`port ${port} is already in use: stop the old dev server first (results would be invalid)`);
  }
}

async function waitClosed(port: number) {
  for (let i = 0; i < 30; i++) {
    if (!(await fetch(`http://127.0.0.1:${port}/api/health`).then(() => true, () => false))) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`port ${port} still serving after stop`);
}

try {
  await portsFree();
  await phase1();
  await phase2();
  await phase3();
  await phase4();
} catch (err) {
  check('harness', false, err instanceof Error ? err.message : String(err));
} finally {
  for (const p of procs) stop(p);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);

// Web-standard request handler (Request -> Response). Runs unchanged on Node 24
// (via node.ts) and on Cloudflare Workers (via worker.ts).
//
// Abuse protection, cheapest layer first (see docs/SECURITY_REVIEW.md):
//   1. strict request validation                         (per request)
//   2. cache hits: per-isolate limit, no upstream cost   (per isolate)
//   3. per-isolate burst + optional Cloudflare rate-limit binding + in-flight cap
//   4. Turnstile challenge -> short-lived signed pass    (Siteverify, fail closed)
//   5. shared guard: client/day, global/day, per-provider budgets, cooldowns,
//      identical-claim gate, token replay                (Durable Object in production)

import { validateClaim } from '../core/claim.ts';
import { runCheck, type PipelineDeps } from '../core/pipeline.ts';
import type { CheckResult, Connector, SourceId } from '../core/types.ts';
import { europePmcConnector } from '../connectors/europepmc.ts';
import { factCheckConnector } from '../connectors/factcheck.ts';
import { createFetchJson } from '../connectors/http.ts';
import { openAlexConnector } from '../connectors/openalex.ts';
import { semanticScholarConnector } from '../connectors/semanticscholar.ts';
import { wikipediaConnector } from '../connectors/wikipedia.ts';
import { LocalGuardClient, type GuardClient } from '../guard/client.ts';
import { clientKeyFromIp } from '../guard/client-key.ts';
import { GuardCore, type DenyCode, type ProviderOutcome, type ProviderVerdict } from '../guard/core.ts';
import { sha256Hex } from '../guard/crypto.ts';
import { issuePass, MAX_PASS_LENGTH, verifyPass } from '../guard/pass.ts';
import { isPlausibleToken, MAX_TOKEN_LENGTH, verifyTurnstile } from '../guard/turnstile.ts';
import { configProblems, usesTestTurnstileSecret, type AppConfig } from './config.ts';
import { applySecurityHeaders } from './headers.ts';
import { RateLimiter, TtlCache } from './limits.ts';

/** Results with a failed source are cached briefly so the source is retried soon. */
export const PARTIAL_RESULT_TTL_MS = 5 * 60_000;
export const MAX_URL_LENGTH = 2048;
export const TOKEN_HEADER = 'x-turnstile-token';
export const PASS_HEADER = 'x-evidenceos-pass';

/** Optional extra burst filter, e.g. the Cloudflare Workers rate-limit binding (per location, not global). */
export interface BurstLimiter {
  limit(key: string): Promise<boolean>;
}

export interface AppDeps {
  config: AppConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Shared guard. Defaults to an in-process guard (protects this process only). */
  guard?: GuardClient;
  burst?: BurstLimiter;
  /** Override connectors (tests). */
  pipeline?: Omit<PipelineDeps, 'ctx'>;
  /** Called once per request with non-sensitive fields only (never the claim, IP, token or pass). */
  log?: (entry: { path: string; status: number; ms: number; cached?: boolean; code?: string }) => void;
}

export interface App {
  handle(req: Request, clientIp: string): Promise<Response>;
}

type Out = { res: Response; cached?: boolean; code?: string };

const MESSAGES: Record<string, string> = {
  invalid_request: 'This request is not valid.',
  rate_limited: 'Too many checks. Please wait a moment and try again.',
  too_many_concurrent: 'You already have checks running. Please wait for them to finish.',
  client_rate: 'Too many checks. Please wait a moment and try again.',
  client_daily: 'Daily check limit reached for your connection. Please try again tomorrow.',
  repeat_claim: 'You have checked this claim several times recently. Please wait before checking it again.',
  duplicate_recent: 'This claim is being checked right now. Please try again in a few seconds.',
  global_daily: 'EvidenceOS has reached its free daily capacity. Please try again tomorrow. Recently checked claims still work.',
  capacity: 'All research sources are at their free daily limit or cooling down. Please try again later.',
  challenge_required: 'Please complete the human check.',
  challenge_failed: 'The human check failed. Please try again.',
  challenge_expired: 'The human check expired or was already used. Please try again.',
  challenge_replayed: 'The human check was already used. Please try again.',
  challenge_unavailable: 'The human check service is unavailable. Please try again shortly.',
  pass_invalid: 'Your session check expired. Please complete the human check again.',
  pass_exhausted: 'Your session check has been used up. Please complete the human check again.',
  guard_unavailable: 'The service is temporarily unable to accept new checks. Recently checked claims still work.',
  misconfigured: 'The service is not fully configured to accept new checks yet.',
  not_found: 'Not found.',
  internal: 'Something went wrong. Please try again.',
};

const DENY_STATUS: Record<DenyCode, number> = {
  client_rate: 429,
  client_daily: 429,
  repeat_claim: 429,
  duplicate_recent: 429,
  global_daily: 503,
  capacity: 503,
  challenge_replayed: 403,
  pass_exhausted: 403,
};

const SKIP_REASON: Record<Exclude<ProviderVerdict, 'ok'>, string> = {
  budget: 'Free daily budget for this source reached',
  cooldown: 'Paused after the source rate-limited us',
};

/** Normalised claim identity: case, punctuation and spacing do not create a "new" claim. */
export function claimKey(claim: string): string {
  return claim
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function json(status: number, body: unknown, https: boolean, extra: Record<string, string> = {}): Response {
  const h = applySecurityHeaders(new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }), { https });
  return new Response(JSON.stringify(body), { status, headers: h });
}

function fail(status: number, code: string, https: boolean, retryAfterSec?: number): Out {
  const extra: Record<string, string> = retryAfterSec ? { 'Retry-After': String(retryAfterSec) } : {};
  return { res: json(status, { ok: false, error: { code, message: MESSAGES[code] ?? 'Request refused.' } }, https, extra), code };
}

function gate<T>(c: Connector<T>, verdict: ProviderVerdict | undefined): Connector<T> {
  if (!verdict || verdict === 'ok') return c;
  return { ...c, skipReason: () => SKIP_REASON[verdict] };
}

export function createApp(deps: AppDeps): App {
  const { config } = deps;
  const https = config.https;
  const now = deps.now ?? Date.now;
  const problems = configProblems(config);
  const cache = new TtlCache<CheckResult>(config.cacheEntries, config.cacheTtlMs, now);
  const burst = new RateLimiter(config.checksPerMinute, 60_000, now);
  const cacheHits = new RateLimiter(config.cacheHitsPerMinute, 60_000, now);
  const guard = deps.guard ?? new LocalGuardClient(new GuardCore(config.guard, now));
  const ctx = { fetchJson: createFetchJson({ fetchImpl: deps.fetchImpl, userAgent: config.userAgent }), keys: config.keys };
  const connectors = deps.pipeline ?? {
    evidence: [openAlexConnector, europePmcConnector, semanticScholarConnector],
    factChecks: [factCheckConnector],
    context: [wikipediaConnector],
  };
  const editorialCheck = deps.pipeline ? deps.pipeline.editorialCheck === true : true;
  const providerIds: SourceId[] = [...connectors.evidence, ...connectors.factChecks, ...connectors.context].map((c) => c.id);
  if (editorialCheck) providerIds.push('crossref');
  const inflightChecks = new Map<string, Promise<CheckResult | null>>();
  const inflightPerClient = new Map<string, number>();

  async function challenge(req: Request, clientKey: string, clientIp: string): Promise<Out | { pass?: { id: string; exp: number }; tokenHash?: string; issue: boolean }> {
    if (config.challenge.mode === 'off') return { issue: false };
    const secret = config.pass.secret as string;
    const passHeader = req.headers.get(PASS_HEADER);
    const token = req.headers.get(TOKEN_HEADER);
    if (passHeader !== null) {
      const v = passHeader.length <= MAX_PASS_LENGTH ? await verifyPass(secret, passHeader, clientKey, now()) : ({ ok: false } as const);
      if (v.ok) return { pass: { id: v.payload.id, exp: v.payload.exp }, issue: false };
      if (token === null) return fail(403, 'pass_invalid', https);
    }
    if (token === null || token === '') return fail(403, 'challenge_required', https);
    if (token.length > MAX_TOKEN_LENGTH || !isPlausibleToken(token)) return fail(403, 'challenge_failed', https);
    const r = await verifyTurnstile({
      fetchImpl: deps.fetchImpl,
      secret: config.challenge.secretKey as string,
      token,
      remoteIp: clientIp,
      expectedHostnames: config.challenge.expectedHostnames,
      expectedAction: config.challenge.action,
      allowTestingKeyResults: usesTestTurnstileSecret(config),
      maxAgeMs: config.challenge.maxAgeMs,
      now: now(),
    });
    if (!r.ok) return fail(r.code === 'challenge_unavailable' ? 503 : 403, r.code, https, r.code === 'challenge_unavailable' ? 10 : undefined);
    return { tokenHash: await sha256Hex(token), issue: true };
  }

  async function handleCheck(req: Request, url: URL, clientIp: string): Promise<Out> {
    // 1. Strict validation: one parameter, bounded size.
    if (req.url.length > MAX_URL_LENGTH) return fail(400, 'invalid_request', https);
    const names = [...url.searchParams.keys()];
    if (names.length !== 1 || names[0] !== 'claim') return fail(400, 'invalid_request', https);
    const v = validateClaim(url.searchParams.get('claim'));
    if (!v.ok) return { res: json(400, { ok: false, error: { code: 'invalid_claim', message: v.error } }, https), code: 'invalid_claim' };
    if (req.method === 'HEAD') return { res: json(200, null, https) }; // never triggers upstream work

    const key = claimKey(v.claim);
    const clientKey = clientKeyFromIp(clientIp);

    // 2. Cached results cost no upstream quota and need no challenge, only a light limit.
    const hit = cache.get(key);
    if (hit) {
      const wait = cacheHits.check(clientKey);
      if (wait) return fail(429, 'rate_limited', https, wait);
      return { res: json(200, { ok: true, cached: true, result: hit }, https), cached: true };
    }

    // Fail closed when production protection is not configured.
    if (problems.length) return fail(503, 'misconfigured', https);

    // 3. Cheap per-isolate filters before any network or Durable Object call.
    const wait = burst.check(clientKey);
    if (wait) return fail(429, 'rate_limited', https, wait);
    if (deps.burst && !(await deps.burst.limit(clientKey).catch(() => true))) return fail(429, 'rate_limited', https, 10);
    const running = inflightPerClient.get(clientKey) ?? 0;
    if (running >= config.maxInflightPerClient) return fail(429, 'too_many_concurrent', https, 2);
    inflightPerClient.set(clientKey, running + 1);
    try {
      // 4. Human check.
      const ch = await challenge(req, clientKey, clientIp);
      if ('res' in ch) return ch;

      // Same claim already running in this isolate: share it (no second fan-out, no budget).
      // Registration happens synchronously (no await between get and set), so
      // concurrent identical requests always find the first one.
      const existing = inflightChecks.get(key);
      if (existing) {
        const sharedResult = await existing;
        if (sharedResult) return { res: json(200, { ok: true, cached: false, shared: true, result: sharedResult }, https) };
        // The first request was refused (e.g. its own client limit): fall through to our own admission.
      }
      let settle!: (r: CheckResult | null) => void;
      const mine = new Promise<CheckResult | null>((r) => (settle = r));
      inflightChecks.set(key, mine);
      let result: CheckResult | null = null;
      let decision;
      try {
        // 5. Shared guard: atomic admission plus budget reservation. Fails closed.
        try {
          decision = await guard.admit({ clientKey, claimKey: key, providers: providerIds, tokenHash: ch.tokenHash, pass: ch.pass });
        } catch (err) {
          // Operator signal: the error text comes from the runtime and never contains request data.
          console.error(`guard_unavailable: ${String(err instanceof Error ? `${err.name}: ${err.message}` : err).slice(0, 300)}`);
          return fail(503, 'guard_unavailable', https, 30);
        }
        if (!decision.ok) return fail(DENY_STATUS[decision.code], decision.code, https, decision.retryAfterSec || undefined);

        const verdicts = decision.providers;
        const gated = {
          evidence: connectors.evidence.map((c) => gate(c, verdicts[c.id])),
          factChecks: connectors.factChecks.map((c) => gate(c, verdicts[c.id])),
          context: connectors.context.map((c) => gate(c, verdicts[c.id])),
        };
        result = await runCheck(v.claim, { ...gated, ctx, now: () => new Date(now()), editorialCheck: editorialCheck && (verdicts.crossref ?? 'ok') === 'ok' });
      } finally {
        settle(result);
        if (inflightChecks.get(key) === mine) inflightChecks.delete(key);
      }

      const outcomes: ProviderOutcome[] = result.sources
        .filter((s) => !s.skipped)
        .map((s) => ({ provider: s.source, outcome: s.ok ? 'ok' : s.error === 'Rate limited by source' ? 'rate_limited' : 'error' }));
      await guard.report(outcomes).catch((err) => console.error(`guard_report_failed: ${String(err instanceof Error ? err.message : err).slice(0, 300)}`));

      const evidenceOk = result.sources.some((s) => s.ok && s.source !== 'wikipedia');
      const anyFailed = result.sources.some((s) => !s.ok && !s.skipped);
      if (evidenceOk) cache.set(key, result, anyFailed ? PARTIAL_RESULT_TTL_MS : undefined);

      const body: Record<string, unknown> = { ok: true, cached: false, result };
      if (ch.issue && config.pass.secret) {
        body.pass = (await issuePass(config.pass.secret, clientKey, config.pass.ttlMs, now())).pass;
        body.passUses = config.pass.maxUses;
      } else if (decision.ok && decision.passUsesLeft !== null) body.passUses = decision.passUsesLeft;
      return { res: json(200, body, https) };
    } finally {
      const n = (inflightPerClient.get(clientKey) ?? 1) - 1;
      if (n <= 0) inflightPerClient.delete(clientKey);
      else inflightPerClient.set(clientKey, n);
    }
  }

  return {
    async handle(req, clientIp) {
      const t0 = now();
      let out: Out;
      try {
        const url = new URL(req.url);
        if (!url.pathname.startsWith('/api/')) out = fail(404, 'not_found', https);
        else if (req.method !== 'GET' && req.method !== 'HEAD') {
          out = { res: json(405, { ok: false, error: { code: 'method_not_allowed', message: 'Only GET is supported.' } }, https, { Allow: 'GET, HEAD' }) };
        } else if (url.pathname === '/api/health') {
          out = { res: json(200, { ok: true, service: 'evidenceos', version: '0.2.0', ready: problems.length === 0 }, https) };
        } else if (url.pathname === '/api/config') {
          const required = config.challenge.mode === 'required';
          out = { res: json(200, { ok: true, challenge: { required, siteKey: required ? (config.challenge.siteKey ?? null) : null } }, https) };
        } else if (url.pathname === '/api/check') out = await handleCheck(req, url, clientIp);
        else out = fail(404, 'not_found', https);
      } catch {
        out = fail(500, 'internal', https);
      }
      deps.log?.({ path: new URL(req.url).pathname, status: out.res.status, ms: now() - t0, cached: out.cached, code: out.code });
      return out.res;
    },
  };
}

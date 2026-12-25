// Web-standard request handler (Request -> Response). Runs unchanged on Node 24
// (via node.ts) and on Cloudflare Workers (via worker.ts).

import { validateClaim } from '../core/claim.ts';
import { runCheck, type PipelineDeps } from '../core/pipeline.ts';
import type { CheckResult } from '../core/types.ts';
import { europePmcConnector } from '../connectors/europepmc.ts';
import { factCheckConnector } from '../connectors/factcheck.ts';
import { createFetchJson } from '../connectors/http.ts';
import { openAlexConnector } from '../connectors/openalex.ts';
import { semanticScholarConnector } from '../connectors/semanticscholar.ts';
import { wikipediaConnector } from '../connectors/wikipedia.ts';
import type { AppConfig } from './config.ts';
import { applySecurityHeaders } from './headers.ts';
import { RateLimiter, TtlCache } from './limits.ts';

/** Results with a failed source are cached briefly so the source is retried soon. */
export const PARTIAL_RESULT_TTL_MS = 5 * 60_000;

export interface AppDeps {
  config: AppConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Override connectors (tests). */
  pipeline?: Omit<PipelineDeps, 'ctx'>;
  /** Called once per request with non-sensitive fields only (never the claim). */
  log?: (entry: { path: string; status: number; ms: number; cached?: boolean }) => void;
}

export interface App {
  handle(req: Request, clientIp: string): Promise<Response>;
}

function json(status: number, body: unknown, https: boolean, extra: Record<string, string> = {}): Response {
  const h = applySecurityHeaders(new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }), { https });
  return new Response(JSON.stringify(body), { status, headers: h });
}

function error(status: number, code: string, message: string, https: boolean, extra?: Record<string, string>): Response {
  return json(status, { ok: false, error: { code, message } }, https, extra);
}

export function createApp(deps: AppDeps): App {
  const { config } = deps;
  const now = deps.now ?? Date.now;
  const cache = new TtlCache<CheckResult>(config.cacheEntries, config.cacheTtlMs, now);
  const limiter = new RateLimiter(config.checksPerMinute, 60_000, now);
  const ctx = { fetchJson: createFetchJson({ fetchImpl: deps.fetchImpl, userAgent: config.userAgent }), keys: config.keys };
  const connectors = deps.pipeline ?? {
    evidence: [openAlexConnector, europePmcConnector, semanticScholarConnector],
    factChecks: [factCheckConnector],
    context: [wikipediaConnector],
  };
  // Coalesce identical concurrent checks into one upstream fan-out.
  const inflight = new Map<string, Promise<CheckResult>>();

  async function handleCheck(url: URL, clientIp: string): Promise<{ res: Response; cached?: boolean }> {
    const v = validateClaim(url.searchParams.get('claim') ?? '');
    if (!v.ok) return { res: error(400, 'invalid_claim', v.error, config.https) };
    const key = v.claim.toLowerCase();
    const hit = cache.get(key);
    if (hit) return { res: json(200, { ok: true, cached: true, result: hit }, config.https), cached: true };

    const retryAfter = limiter.check(clientIp);
    if (retryAfter) {
      return { res: error(429, 'rate_limited', 'Too many checks. Please wait a moment and try again.', config.https, { 'Retry-After': String(retryAfter) }) };
    }

    let p = inflight.get(key);
    if (!p) {
      p = runCheck(v.claim, { ...connectors, ctx, now: () => new Date(now()) }).finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    const result = await p;
    // Never cache when every evidence source failed. Cache partial results
    // (some source failed) only briefly, so a rate-limited source gets retried.
    const evidenceOk = result.sources.some((s) => s.ok && s.source !== 'wikipedia');
    const anyFailed = result.sources.some((s) => !s.ok && !s.skipped);
    if (evidenceOk) cache.set(key, result, anyFailed ? PARTIAL_RESULT_TTL_MS : undefined);
    return { res: json(200, { ok: true, cached: false, result }, config.https) };
  }

  return {
    async handle(req, clientIp) {
      const t0 = now();
      const url = new URL(req.url);
      let out: { res: Response; cached?: boolean };
      try {
        if (!url.pathname.startsWith('/api/')) {
          out = { res: error(404, 'not_found', 'Not found.', config.https) };
        } else if (req.method !== 'GET' && req.method !== 'HEAD') {
          out = { res: error(405, 'method_not_allowed', 'Only GET is supported.', config.https, { Allow: 'GET, HEAD' }) };
        } else if (url.pathname === '/api/health') {
          out = { res: json(200, { ok: true, service: 'evidenceos', version: '0.1.0' }, config.https) };
        } else if (url.pathname === '/api/check') {
          // HEAD must not trigger upstream calls.
          out = req.method === 'HEAD' ? { res: json(200, null, config.https) } : await handleCheck(url, clientIp);
        } else {
          out = { res: error(404, 'not_found', 'Unknown API route.', config.https) };
        }
      } catch {
        out = { res: error(500, 'internal', 'Something went wrong. Please try again.', config.https) };
      }
      deps.log?.({ path: url.pathname, status: out.res.status, ms: now() - t0, cached: out.cached });
      return out.res;
    },
  };
}

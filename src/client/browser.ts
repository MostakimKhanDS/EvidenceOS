// Browser-side checks for the static build (GitHub Pages): the visitor's browser
// queries the open scholarly APIs directly. There is no EvidenceOS server, so no
// server sees the claim; each provider sees the request from the visitor's own IP
// and applies its own free limits to it.
//
// Courtesy limits protect the free APIs from accidental loops: at most
// BROWSER_CHECKS_PER_MINUTE new checks per tab, and repeated claims are served
// from an in-memory cache (results with a failed source only briefly).

import { validateClaim } from '../core/claim.ts';
import { runCheck } from '../core/pipeline.ts';
import type { CheckResult, Connector, SourceId, SourceStatus } from '../core/types.ts';
import { europePmcConnector } from '../connectors/europepmc.ts';
import { factCheckConnector } from '../connectors/factcheck.ts';
import { createFetchJson, HttpError } from '../connectors/http.ts';
import { openAlexConnector } from '../connectors/openalex.ts';
import { semanticScholarConnector } from '../connectors/semanticscholar.ts';
import { wikipediaConnector } from '../connectors/wikipedia.ts';

export const BROWSER_CHECKS_PER_MINUTE = 6;
const CACHE_MS = 60 * 60_000;
const PARTIAL_CACHE_MS = 5 * 60_000;
const CACHE_ENTRIES = 50;

export type BrowserCheckResponse =
  | { ok: true; cached: boolean; result: CheckResult }
  | { ok: false; error: { code: string; message: string } };

const cache = new Map<string, { at: number; ttl: number; result: CheckResult }>();
const recent: number[] = [];

/** Wait after a refusal when the source does not say how long, or when the browser cannot read its reply. */
const DEFAULT_PAUSE_SEC = 60;
// A browser cannot read a reply that lacks CORS headers (some APIs send rate-limit replies without them), so it
// reports a bare network error. Say what that usually means.
const UNREADABLE = 'no readable reply: offline, blocked, or rate-limiting this network';
const PAUSE_KEY = 'evidenceos-source-pauses';
let pauses: Partial<Record<SourceId, { until: number }>> | null = null;

/** Pauses last for this tab (session storage), so a reload does not ask a source again that said "come back later". */
function readPauses(): Partial<Record<SourceId, { until: number }>> {
  if (pauses) return pauses;
  try {
    const p = JSON.parse(globalThis.sessionStorage?.getItem(PAUSE_KEY) ?? '{}') as unknown;
    pauses = p && typeof p === 'object' ? p : {};
  } catch { pauses = {}; }
  return pauses;
}

export function pauseMessage(waitSec: number, nowMs: number): string {
  if (waitSec <= 90) return 'rate-limiting this network; try again in a minute or two';
  if (waitSec < 3600) return `rate-limiting this network; try again in about ${Math.ceil(waitSec / 60)} minutes`;
  return `free daily limit for this network reached; available again around ${new Date(nowMs + waitSec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/** Does not ask a source again before the time it gave. */
function polite<T>(c: Connector<T>, now: () => number): Connector<T> {
  return {
    ...c,
    async search(q, ctx) {
      const until = readPauses()[c.id]?.until;
      if (typeof until === 'number' && until > now()) throw new HttpError(pauseMessage((until - now()) / 1000, now()), 429);
      try {
        return await c.search(q, ctx);
      } catch (err) {
        if (err instanceof HttpError && err.message === 'Network error') throw new HttpError(UNREADABLE, err.status);
        if (!(err instanceof HttpError) || err.status !== 429) throw err;
        const wait = err.retryAfterSec ?? DEFAULT_PAUSE_SEC;
        readPauses()[c.id] = { until: now() + wait * 1000 };
        try { globalThis.sessionStorage?.setItem(PAUSE_KEY, JSON.stringify(pauses)); } catch { /* storage blocked: kept in memory */ }
        throw new HttpError(pauseMessage(wait, now()), 429);
      }
    },
  };
}

function key(claim: string): string {
  return claim.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export interface BrowserCheckOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  onSource?: (status: SourceStatus) => void;
}

export async function checkInBrowser(input: unknown, opts: BrowserCheckOptions = {}): Promise<BrowserCheckResponse> {
  const now = opts.now ?? Date.now;
  const v = validateClaim(input);
  if (!v.ok) return { ok: false, error: { code: 'invalid_claim', message: v.error } };
  const k = key(v.claim);
  const hit = cache.get(k);
  if (hit && now() - hit.at < hit.ttl) return { ok: true, cached: true, result: hit.result };

  const t = now();
  while (recent.length && t - recent[0] > 60_000) recent.shift();
  if (recent.length >= BROWSER_CHECKS_PER_MINUTE) {
    return { ok: false, error: { code: 'rate_limited', message: 'Please wait a minute before starting another check. The free research databases ask callers to keep request rates low.' } };
  }
  recent.push(t);

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const ctx = { fetchJson: createFetchJson({ fetchImpl, userAgent: '', retries: 1 }), keys: {} };
  const result = await runCheck(v.claim, {
    evidence: [openAlexConnector, europePmcConnector, semanticScholarConnector].map((c) => polite(c, now)),
    // Google's Fact Check API needs a key that must stay on a server: shown as skipped, with the reason.
    factChecks: [{ ...factCheckConnector, skipReason: () => 'needs a server-side API key, so it is not available in the static version' }],
    context: [wikipediaConnector],
    ctx,
    now: () => new Date(now()),
    editorialCheck: true,
    onSource: opts.onSource,
  });
  for (const s of result.sources) {
    if (!s.ok && s.error === 'Network error') s.error = UNREADABLE;
  }
  const evidenceSources = result.sources.filter((s) => s.source !== 'wikipedia' && s.source !== 'crossref');
  if (evidenceSources.every((s) => !s.ok)) {
    return { ok: false, error: { code: 'sources_unavailable', message: 'None of the research databases answered. They may be rate-limiting your network or be temporarily down. Try again in a few minutes.' } };
  }
  const partial = result.sources.some((s) => !s.ok);
  cache.set(k, { at: now(), ttl: partial ? PARTIAL_CACHE_MS : CACHE_MS, result });
  while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
  return { ok: true, cached: false, result };
}

/** Test hook: forget cached results and the rate window. */
export function resetBrowserState(): void {
  cache.clear();
  recent.length = 0;
  pauses = {};
}

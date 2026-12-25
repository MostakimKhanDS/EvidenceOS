// Server-side Cloudflare Turnstile verification (Siteverify API).
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
//
// Fails CLOSED: if Siteverify cannot be reached or answers unexpectedly, the
// check is refused. Uncached checks are the expensive, abusable operation, so
// "the challenge service is down" must not mean "everyone is human".

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const MAX_TOKEN_LENGTH = 2048;

export type TurnstileCode = 'challenge_failed' | 'challenge_expired' | 'challenge_unavailable';
export type TurnstileResult = { ok: true } | { ok: false; code: TurnstileCode; errors: string[] };

export interface VerifyOptions {
  fetchImpl?: typeof fetch;
  secret: string;
  token: string;
  remoteIp?: string;
  /** If non-empty, the hostname Turnstile reports must be one of these. */
  expectedHostnames?: string[];
  /**
   * Set ONLY when the configured secret is one of Cloudflare's published test
   * secrets. Test-key replies have no action and hostname "example.com", so the
   * hostname and action checks are skipped for replies that Siteverify itself
   * marks with metadata.result_with_testing_key. Real secrets never get this.
   */
  allowTestingKeyResults?: boolean;
  /** If set, the widget action must match. */
  expectedAction?: string;
  /** Reject solves older than this (Cloudflare documents a short token lifetime). */
  maxAgeMs: number;
  now: number;
  timeoutMs?: number;
}

export function isPlausibleToken(token: string): boolean {
  return token.length > 0 && token.length <= MAX_TOKEN_LENGTH && /^[A-Za-z0-9._\-]+$/.test(token);
}

export async function verifyTurnstile(o: VerifyOptions): Promise<TurnstileResult> {
  if (!isPlausibleToken(o.token)) return { ok: false, code: 'challenge_failed', errors: ['malformed-token'] };
  const body = new URLSearchParams({ secret: o.secret, response: o.token });
  if (o.remoteIp && o.remoteIp !== 'unknown') body.set('remoteip', o.remoteIp);
  let data: Record<string, unknown>;
  try {
    const res = await (o.fetchImpl ?? fetch)(SITEVERIFY_URL, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      redirect: 'manual',
      signal: AbortSignal.timeout(o.timeoutMs ?? 5000),
    });
    if (!res.ok) return { ok: false, code: 'challenge_unavailable', errors: [`http-${res.status}`] };
    const text = await res.text();
    if (text.length > 16_384) return { ok: false, code: 'challenge_unavailable', errors: ['oversized-response'] };
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object') return { ok: false, code: 'challenge_unavailable', errors: ['bad-response'] };
    data = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, code: 'challenge_unavailable', errors: ['unreachable'] };
  }

  const errors = Array.isArray(data['error-codes']) ? data['error-codes'].filter((e): e is string => typeof e === 'string').slice(0, 10) : [];
  if (data.success !== true) {
    if (errors.includes('timeout-or-duplicate')) return { ok: false, code: 'challenge_expired', errors };
    // Our own misconfiguration must not look like a user failure.
    if (errors.some((e) => /input-secret|internal-error/.test(e))) return { ok: false, code: 'challenge_unavailable', errors };
    return { ok: false, code: 'challenge_failed', errors: errors.length ? errors : ['unsuccessful'] };
  }
  const testingKeyResult = o.allowTestingKeyResults === true && (data.metadata as { result_with_testing_key?: unknown } | undefined)?.result_with_testing_key === true;
  if (o.expectedHostnames?.length && !testingKeyResult) {
    const host = typeof data.hostname === 'string' ? data.hostname.toLowerCase() : '';
    if (!o.expectedHostnames.includes(host)) return { ok: false, code: 'challenge_failed', errors: ['hostname-mismatch'] };
  }
  if (o.expectedAction && !testingKeyResult && data.action !== o.expectedAction) return { ok: false, code: 'challenge_failed', errors: ['action-mismatch'] };
  const ts = typeof data.challenge_ts === 'string' ? Date.parse(data.challenge_ts) : NaN;
  if (Number.isFinite(ts) && o.now - ts > o.maxAgeMs) return { ok: false, code: 'challenge_expired', errors: ['stale-challenge'] };
  return { ok: true };
}

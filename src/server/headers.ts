// Security headers applied to every response (API and static files).

/** Hosts the browser may call directly for the optional bring-your-own-key AI
 * analysis. Keys go from the user's browser straight to these providers and
 * never pass through the EvidenceOS server. Keep in sync with web/llm-core.js. */
export const LLM_CONNECT_SOURCES = [
  'https://api.groq.com',
  'https://generativelanguage.googleapis.com',
  'https://openrouter.ai',
  'http://localhost:11434',
  'http://127.0.0.1:11434',
];

/** Europe PMC: the annotation page loads abstracts from it in the reader's browser. */
export const ABSTRACT_SOURCE = 'https://www.ebi.ac.uk';

/** Cloudflare Turnstile widget origin (script + iframe). Only allowed when the
 * challenge is enabled. Cloudflare already hosts and serves this site in
 * production, so this adds no new trusted party. */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

export function contentSecurityPolicy(opts: { turnstile?: boolean } = {}): string {
  const t = opts.turnstile ? ` ${TURNSTILE_ORIGIN}` : '';
  return [
    "default-src 'self'",
    `script-src 'self'${t}`,
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${ABSTRACT_SOURCE} ${LLM_CONNECT_SOURCES.join(' ')}`,
    `frame-src ${opts.turnstile ? TURNSTILE_ORIGIN : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Default (no Turnstile) policy. */
export const CONTENT_SECURITY_POLICY = contentSecurityPolicy();

export function applySecurityHeaders(h: Headers, opts: { https?: boolean; turnstile?: boolean } = {}): Headers {
  h.set('Content-Security-Policy', contentSecurityPolicy({ turnstile: opts.turnstile }));
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Frame-Options', 'DENY');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  if (opts.https) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return h;
}

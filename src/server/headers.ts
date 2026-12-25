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

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ${LLM_CONNECT_SOURCES.join(' ')}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function applySecurityHeaders(h: Headers, opts: { https?: boolean } = {}): Headers {
  h.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Frame-Options', 'DENY');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  if (opts.https) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return h;
}

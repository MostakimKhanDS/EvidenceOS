// @ts-check
// Cloudflare Turnstile integration. The widget script is loaded only when the
// server reports that a human check is required (GET /api/config). After one
// successful check the server returns a short-lived pass. It is kept in
// memory only (never in storage) and sent instead of a new challenge.

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const CHALLENGE_CODES = new Set(['challenge_required', 'challenge_failed', 'challenge_expired', 'challenge_replayed', 'pass_invalid', 'pass_exhausted']);

/** @type {{ required: boolean, siteKey: string | null }} */
let config = { required: false, siteKey: null };
/** @type {string | null} */ let pass = null;
/** @type {string | null} */ let widgetId = null;
/** @type {Promise<void> | null} */ let scriptLoading = null;
/** @type {{ resolve: (t: string) => void, reject: (e: Error) => void } | null} */ let pending = null;

/** @type {Promise<typeof config> | null} */ let configLoading = null;

/** Starts loading /api/config once; every caller shares the same promise.
 * Page handlers must NOT wait for this before attaching (early clicks would be lost);
 * each check awaits it just before sending. */
export function loadChallengeConfig() {
  configLoading ??= (async () => {
    // The static build has no server and no challenge.
    if (document.documentElement.dataset.mode === 'static') return config;
    try {
      const res = await fetch('/api/config', { headers: { Accept: 'application/json' } });
      const body = await res.json();
      if (body?.challenge?.required && typeof body.challenge.siteKey === 'string') config = { required: true, siteKey: body.challenge.siteKey };
    } catch {
      // If config cannot be read, the server will say so with challenge_required.
    }
    return config;
  })();
  return configLoading;
}

export function challengeRequired() {
  return config.required && pass === null;
}

function loadScript() {
  scriptLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptLoading = null;
      reject(new Error('Could not load the human check. Check your connection or content blockers and try again.'));
    };
    document.head.append(s);
  });
  return scriptLoading;
}

/** @returns {Promise<string>} */
async function getToken() {
  await loadScript();
  const ts = /** @type {any} */ (window).turnstile;
  if (!ts) throw new Error('The human check did not start. Please reload the page.');
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    const fail = () => {
      pending?.reject(new Error('The human check failed. Please try again.'));
      pending = null;
    };
    if (widgetId === null) {
      widgetId = ts.render('#challenge', {
        sitekey: config.siteKey,
        action: 'check',
        execution: 'execute',
        appearance: 'interaction-only',
        callback: (/** @type {string} */ token) => {
          pending?.resolve(token);
          pending = null;
        },
        'error-callback': fail,
        'expired-callback': fail,
        'timeout-callback': fail,
      });
    } else {
      ts.reset(widgetId);
    }
    ts.execute(widgetId);
  });
}

/** Headers proving this browser passed the human check (empty when not required).
 * @returns {Promise<Record<string, string>>} */
export async function challengeHeaders() {
  await loadChallengeConfig();
  if (!config.required) return {};
  if (pass) return { 'X-EvidenceOS-Pass': pass };
  return { 'X-Turnstile-Token': await getToken() };
}

/** @param {unknown} value */
export function storePass(value) {
  if (typeof value === 'string' && value.length < 400) pass = value;
}

export function clearPass() {
  pass = null;
}

/** @param {unknown} code */
export function isChallengeError(code) {
  return typeof code === 'string' && CHALLENGE_CODES.has(code);
}

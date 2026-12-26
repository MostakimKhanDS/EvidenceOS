// Hardened JSON fetcher shared by all connectors.
// Defences: host allow-list (no SSRF even if a URL is built wrongly), HTTPS
// only, timeout, response-size cap, and error messages that never include the
// URL (URLs can carry API keys).

                                                  

export const ALLOWED_HOSTS = new Set([
  'api.openalex.org',
  'www.ebi.ac.uk',
  'api.semanticscholar.org',
  'en.wikipedia.org',
  'factchecktools.googleapis.com',
  'api.crossref.org',
]);

export class HttpError extends Error {
  status        ;
  /** Seconds the source asked us to wait (Retry-After), when it said so. */
  retryAfterSec               ;
  constructor(message        , status        , retryAfterSec                = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

                                   
                           
                     
                    
                                                                                                                             
                    
                                                                                                                                 
                   
                        
 

async function readCapped(res          , maxBytes        )                  {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new HttpError('Response too large', 502);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks               = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError('Response too large', 502);
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

export function createFetchJson(opts                  )            {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 3_000_000;
  const attempt            = async (url, init) => {
    if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname)) {
      throw new HttpError('Host not allowed', 400);
    }
    let res          ;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json', ...(opts.userAgent ? { 'User-Agent': opts.userAgent } : {}), ...(init?.headers ?? {}) },
        // 'manual' + explicit 3xx refusal: portable. Cloudflare Workers rejects redirect:'error'
        // unless a compatibility flag is set (found in local workerd testing).
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new HttpError(timedOut ? 'Timed out' : 'Network error', 504);
    }
    // Never follow redirects: a redirect could point outside the host allow-list.
    if (res.status >= 300 && res.status < 400) throw new HttpError('Redirect refused', 502);
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After') || NaN);
      throw new HttpError('Rate limited by source', 429, Number.isFinite(wait) && wait > 0 ? Math.min(wait, 86_400) : null);
    }
    if (!res.ok) throw new HttpError(`Source returned HTTP ${res.status}`, res.status);
    let text        ;
    try {
      text = await readCapped(res, maxBytes);
    } catch (err) {
      // The timeout signal also covers the body download; classify those errors too.
      if (err instanceof HttpError) throw err;
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new HttpError(timedOut ? 'Timed out' : 'Network error', 504);
    }
    try {
      return JSON.parse(text)           ;
    } catch {
      throw new HttpError('Invalid JSON from source', 502);
    }
  };
  return async (url, init) => {
    for (let left = opts.retries ?? 0; ; left--) {
      try {
        return await attempt(url, init);
      } catch (err) {
        const again = err instanceof HttpError && /^Source returned HTTP 5/.test(err.message);
        if (!again || left <= 0) throw err;
        await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? 700));
      }
    }
  };
}


//# sourceURL=connectors/http.ts
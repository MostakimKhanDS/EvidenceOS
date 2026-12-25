# Security and privacy review: v0.1.0 (pre-alpha)

Reviewed 2026-12-25, before any deployment or public release. Updated the same day after type checking, browser tests and local Worker tests (see `docs/TEST_RESULTS.md`). Scope: all code in `src/`, `web/`, and the
local dev server. This is a self-review by the implementing engineer, not an independent audit.

## Threat model

| Asset | Threats |
|---|---|
| Users' claims (may be sensitive: health, legal) | Logging, leakage via URLs or referrers, third-party trackers |
| Users' own LLM API keys | XSS theft, leakage to our server or logs |
| Our free-tier API budgets (OpenAlex $1/day, Workers 100k req/day) | Automated abuse that exhausts quotas (denial of service) |
| Server | SSRF, path traversal, resource exhaustion, error and secret leakage |
| Users' trust / third parties | Misleading verdicts, defamation, prompt-injected AI output |

## Controls implemented (with tests)

| # | Control | Where | Test |
|---|---|---|---|
| 1 | Outbound fetch only to a fixed HTTPS host allow-list; redirects never followed (`redirect: 'manual'` + 3xx refused) (SSRF) | `connectors/http.ts` | `fetchJson refuses hosts…` |
| 2 | 10 s timeout (including body download) and 3 MB response cap | `connectors/http.ts` | size-cap and timeout tests |
| 3 | Defensive parsing of all upstream JSON; hostile shapes degrade to "missing" | `connectors/parse.ts` | parser tests with junk rows |
| 4 | Only `http(s)` URLs survive, both server-side and client-side (`javascript:` and `data:` blocked) | `parse.ts`, `web/dom.js` | `javascript: landing URLs…`, `safeUrl…` |
| 5 | No `innerHTML` or similar sinks; all text inserted as text nodes; HTML stripped from abstracts | `web/dom.js`, `core/text.ts` | grep check + `stripTags` test |
| 6 | Strict CSP: `script-src 'self'`, no inline script or style, `frame-ancestors 'none'`, `connect-src` limited to self + 4 AI providers | `server/headers.ts` | header test; CSP ↔ provider sync test |
| 7 | nosniff, `Referrer-Policy: no-referrer`, X-Frame-Options, COOP/CORP, Permissions-Policy; HSTS when HTTPS | `server/headers.ts` | header test |
| 8 | Claim validation (type, length, control characters) | `core/claim.ts` | validation tests |
| 9 | Per-IP rate limit (10/min default), 429 + Retry-After; request coalescing; TTL/LRU cache | `server/app.ts`, `limits.ts` | rate-limit and cache tests |
| 10 | GET-only API; request bodies never read; 405 otherwise | `server/app.ts`, `node.ts` | method test |
| 11 | Generic error messages; API keys (sent in URLs to some APIs) never appear in responses or logs; logs record path, status and time only, **never claim text** | `pipeline.ts`, `app.ts` | `upstream errors never expose API keys` |
| 12 | Static server: traversal, encoded traversal, backslashes, NUL, dotfiles and unknown extensions refused | `server/node.ts` | static resolver test + live curl probes |
| 13 | Dev server binds to 127.0.0.1 by default; header and request timeouts | `server/node.ts` | manual |
| 14 | AI prompt-injection hardening: data delimiters stripped, untrusted-data system prompt, strict JSON + enum, **verbatim quote verification**, output rendered as text only | `web/llm-core.js` | 7 tests |
| 15 | BYOK key: sent only from the browser to the chosen provider; `sessionStorage` by default, `localStorage` only on opt-in; "Forget key" button; `credentials: 'omit'`, no referrer | `web/llm.js` | review |
| 16 | No CORS headers: other websites cannot use our API from their visitors' browsers | `server/app.ts` | review |
| 17 | Zero runtime dependencies. Dev-only tooling (TypeScript, Wrangler, Playwright, @types/node) is pinned to exact versions; `npm audit`: 0 vulnerabilities; npm's default blocking of install scripts left in place (tools work without them) | `package.json` | n/a |
| 18 | No cookies, analytics or third-party scripts; history off by default; no personal contact in User-Agent | `web/`, `config.ts` | config test |

## Findings: open / accepted risks

| ID | Severity | Finding | Plan |
|---|---|---|---|
| F1 | **High (before launch)** | Rate limit and cache are per process (per isolate on Workers), so not global. A distributed bot can exhaust the free OpenAlex budget and Workers quota. | Before public launch: Cloudflare Turnstile on checks, a Cloudflare rate-limiting rule (verify free-plan availability), and a daily upstream-call budget guard that fails soft. |
| F2 | Medium | Without API keys, OpenAlex and Semantic Scholar often return 429 (seen in live smoke tests). Results are then partial. | Production needs the free OpenAlex key and a Semantic Scholar key. Partial results are already cached only 5 min. |
| F3 | Medium | ~~Types not compiler-checked.~~ **Closed:** strict `tsc` over all `.ts` and JSDoc-checked browser `.js`, 0 errors (fixed 35). | Run `npm run typecheck` in CI once the repo exists. |
| F4 | Medium | Workers CPU limit (10 ms/request on the free plan). Proxy measurement in Node: median 4.95 ms, p95 6.93 ms for parsing and ranking three real responses. Tight; Cloudflare's hardware and cold starts are unknown. | Measure on first deploy. If exceeded, trim `select` fields, lower page sizes or drop `resultType=core`. |
| F5 | Medium | Accuracy and harm: users may read relevance-ranked research as a verdict, especially for health claims. | Overview always states ranking is not agreement; no verdicts; disclaimers. Evaluation (eval/) before any aggregate stance is added. |
| F6 | Low | Claims travel in the query string (`GET /api/check?claim=`), so they can appear in host request logs and browser history. Referrers are suppressed. | Accepted for permalinks and caching. Revisit (POST + opaque share IDs) if users report sensitivity. |
| F7 | Low | A stored BYOK key is readable by any script running on our origin. Mitigated by the strict CSP and no third-party scripts. | Accepted. Keep CSP strict; never add third-party scripts. |
| F8 | Low | Retraction detection depends on source metadata. Semantic Scholar exposes none, and coverage is incomplete. | Add a Crossref/Retraction Watch check by DOI (Crossref is free). |
| F9 | Low | ~~`HEAD /api/check` ran a full check.~~ **Fixed:** HEAD returns headers only (test added). | Closed |
| F10 | Info | Gemini's free tier may use prompts to improve products (outside EEA/UK/CH). | Disclosed on the About page. |
| F11 | Info | BYOK flow tested in the browser against a **mocked** Groq endpoint (key only sent to provider, quote verification, session storage). Real providers (CORS, model names) still untested. | Test with the owner's own free key (entered in the browser by the owner, never shared in chat). |
| F12 | Low | UI tested with Playwright (desktop + mobile, 28 tests, screenshot reviewed). No screen-reader or contrast audit yet; Chrome only. | Screen-reader and contrast pass, plus Firefox, before launch. |
| F13 | Fixed | **Workers incompatibility:** `redirect: 'error'` threw on every upstream fetch in workerd. Unit tests on Node could not catch it. | Fixed (`manual` + 3xx refusal); regression test. Lesson: run `worker:dev` checks in CI. |
| F14 | Fixed | Race: a slow earlier check could overwrite a newer result. | Fixed with a request sequence guard; browser test. |
| F15 | Medium (quality) | Live runs: weak relevance when only one source answers (off-topic cancers passed the 0.34 coverage threshold); Wikipedia returned 0 pages for 5-keyword queries. | Free API keys in production; tighten coverage or require all "anchor" terms; shorter Wikipedia query; evaluate against eval/ before changing thresholds. |

## Before publishing the repository

- Set the repo's commit email to the GitHub noreply address (owner decision pending).
- Enable GitHub private vulnerability reporting, Dependabot alerts, secret scanning and push protection (all free for public repos).
- Confirm no `.env` or keys are committed: `.gitignore` excludes `.env*` except `.env.example`.

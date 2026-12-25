# Test results

Recorded 2026-12-25 on the development machine (Windows 11, Ryzen 5 5600, Node 24.21.0, Chrome stable).
Re-run with `npm run check` (type check, unit tests, browser tests), plus `npm run test:live` and `npm run smoke`.

## Summary

| Check | Command | Result |
|---|---|---|
| Type check (TypeScript 7.1.2, strict; `.ts` plus JSDoc-checked browser `.js`) | `npm run typecheck` | **Pass**: 0 errors |
| Unit tests (node:test, offline, fixtures including hostile input) | `npm test` | **54 / 54 pass** |
| Browser tests (Playwright 1.66.1, installed Chrome; desktop + Pixel 7 mobile) | `npm run test:e2e` | **28 / 28 pass** (14 tests × 2 viewports) |
| Live browser test against real APIs | `npm run test:live` | **1 / 1 pass** |
| Live API smoke test | `npm run smoke` | Pass. Sources without keys were intermittently rate-limited (see below) |
| Cloudflare Worker, locally in workerd (Wrangler 4.177.0, no account) | `npm run worker:dev` | **Pass after fixing a bug** (see below) |
| `npm audit` | | 0 vulnerabilities (49 dev packages) |

## Bugs found by testing and fixed

| # | Found by | Bug | Fix |
|---|---|---|---|
| 1 | Live smoke test | "vitamin **D**" lost the "D" (single letters dropped), so vitamin A papers ranked high | Keep single letters and digits; regression test |
| 2 | Live smoke test | A timeout during the body download surfaced as an unclassified "Source unavailable" | Classify body-read errors; timeout raised to 10 s; test |
| 3 | Review | Partial results (a source failed) were cached for 6 h | 5-minute TTL for partial results; test |
| 4 | Review | `HEAD /api/check` triggered upstream calls | HEAD returns headers only; test |
| 5 | **Local workerd** | **Every upstream fetch failed on Cloudflare Workers**: `redirect: 'error'` is rejected by Workers unless a compatibility flag is set. Node accepted it, so unit tests could not catch it. | `redirect: 'manual'` plus explicit refusal of 3xx (keeps the SSRF protection); test |
| 6 | Type check | 35 type errors in browser JS (implicit `any`, unchecked provider lookups, nullable state) | JSDoc types linked to `src/core/types.ts`, so UI ↔ API shape is now compiler-checked |
| 7 | Code review during typing | Race: a slow earlier check could overwrite a newer one (example and history buttons stay clickable) | Request sequence guard; browser test with a delayed response |

The first browser-test run had 6 failures. All were mistakes in the tests (wrong expected count of
retracted fixtures, an over-broad selector, an ambiguous label query), not app defects.

## What the browser tests cover

Page loads with no console errors or CSP violations · full result rendering (overview, records, badges,
fact-checks, context, source status, permalink, abstract expansion) · hostile source text (HTML, `<script>`,
`<iframe>`, `javascript:` URLs) rendered inert · validation without an API call · 429 and network-failure messages ·
permalink auto-run · example chips and Ctrl+Enter · race guard · history opt-in, persistence, clear and wipe ·
AI reading with a mocked Groq endpoint (key sent only to the provider, verified vs fabricated quotes,
session-only storage, "Forget key") · about page · no horizontal overflow on mobile · keyboard focus order.

## Cloudflare Worker (local workerd)

- Static assets, security headers via generated `web/_headers` (kept in sync by a unit test), HSTS, 404s
  for `.env`, traversal and source files, 405 for POST, HEAD without upstream calls: all verified with curl.
- Live check through workerd after fix 5: 20 records in about 2.9 s wall time with all three scholarly sources up.
- Rate limit: requests 1–10 allowed, the 11th and later return 429 (per isolate).
- CPU (proxy, measured in Node on this desktop, warm JIT, parsing + ranking three real responses of
  about 110–140 KB): **median 4.95 ms, p95 6.93 ms, max 7.22 ms**. The Workers free plan allows 10 ms CPU per request.
  Cloudflare's hardware and cold starts may differ, so this stays an open risk (F4) until measured on a real deploy.

## Observed evidence-quality issues (not test failures)

From live runs, without API keys:

1. OpenAlex and Semantic Scholar often answered **429** without keys, so results came from one source.
2. "Coffee consumption reduces the risk of liver cancer": with only Europe PMC answering, results were
   all 2025–26 and included other cancers (esophageal, thyroid). The 0.34 term-coverage threshold is too loose,
   and Europe PMC's result ordering needs investigating.
3. Wikipedia returned 0 pages for a 5-keyword query (its search is strict on all terms).

These are tracked as F13–F15 in `docs/SECURITY_REVIEW.md` and in the roadmap.

## Not tested

- Real AI providers (no key was used; provider CORS behaviour is unverified).
- Real Cloudflare deployment (no account, by design).
- Screen readers and colour-contrast audit (keyboard focus only).
- Firefox and Safari (only Chrome desktop + mobile emulation).

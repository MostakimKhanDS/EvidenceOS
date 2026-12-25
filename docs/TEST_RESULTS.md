# Test results

Recorded 2026-12-25 on the development machine (Windows 11, Ryzen 5 5600, Node 24.21.0, Chrome stable).
Re-run with `npm run check` (type check, unit tests, browser tests), plus `npm run test:live` and `npm run smoke`.

## Summary

| Check | Command | Result |
|---|---|---|
| Type check (TypeScript 7.1.2, strict; `.ts` plus JSDoc-checked browser `.js`) | `npm run typecheck` | **Pass**: 0 errors |
| Unit tests (node:test, offline, fixtures including hostile input) | `npm test` | **114 / 114 pass** (54 earlier + 60 abuse-protection, including shared-IP and persistence) |
| Browser tests (Playwright 1.66.1, installed Chrome; desktop + Pixel 7 mobile + challenge-required server) | `npm run test:e2e` | **36 / 36 pass** (14 tests × 2 viewports + 8 Turnstile-flow tests) |
| **Local Worker abuse test** (workerd, Durable Object, 2 Worker processes, DO restart, real Siteverify with Cloudflare's public test keys) | `npm run test:worker` | **19 / 19 pass** |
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
| 8 | **Flood test** (v0.2.0) | **CPU denial of service in the guard:** pruning swept the whole map on every request once it held 50k entries. 60k unique clients took 37 s, and admission went O(n). A second version (batch sweep) still paused for 1.4 s. | Two-generation bounded map with O(1) worst case: 200k admissions, median 0.005 ms, max 15 ms (GC). Test asserts average and worst case |
| 9 | Concurrency review (v0.2.0) | Identical concurrent claims could both pass the in-flight check before either registered (await between check and set) | Synchronous registration; test asserts one upstream fan-out for 3 parallel requests |
| 10 | **Real Siteverify** (v0.2.0) | With Cloudflare's test secret, Siteverify returns no `action` and hostname `example.com`. The strict action check refused every test token, so the configuration could not be tested end to end. | Checks are skipped **only** when a test secret is configured **and** Siteverify marks the reply `result_with_testing_key`. Real secrets stay strict (unit test) |
| 11 | Local Worker test (v0.2.0) | Guard failures returned 503 with no operator signal (the cause was invisible) | Error text is logged (never request data) |
| 12 | **Browser test, intermittent** (v0.2.0) | **Early clicks were lost:** the page waited for `/api/config` before attaching its handlers, so a click in the first moments after load did nothing (failed once on the mobile project) | Handlers attach immediately; each check awaits the config before sending; regression test holds `/api/config` back and clicks |
| 13 | Repeated runs (v0.2.0) | Two unit tests depended on timing (a fixed 20 ms wait; tight wall-clock bounds) and could flake on a busy machine | The wait is now on an observable condition; the flood-test bounds stay well below the bugs they guard against |

The first browser-test run had 6 failures. All were mistakes in the tests (wrong expected count of
retracted fixtures, an over-broad selector, an ambiguous label query), not app defects.

## Abuse-protection tests (v0.2.0)

Unit and integration (`tests/guard.test.ts`, `tests/abuse.test.ts`, offline, mocked Siteverify):

- **Tokens:** missing (403 `challenge_required`, no upstream calls); malformed (refused without calling
  Siteverify); invalid (`challenge_failed`); expired or duplicate (`challenge_expired`); replayed from another
  IP (`challenge_replayed`, even if Siteverify accepted it); hostname or action mismatch; stale solve.
- **Siteverify failures:** network error, 5xx, redirect, junk, oversized reply, invalid secret all give
  503 `challenge_unavailable`.
- **Passes:** forged payload, wrong secret, wrong client (stolen pass), tampering, junk, oversized,
  expiry after TTL, exhaustion after N uses; invalid pass falls back to a valid token.
- **Bypass attempts:** extra, duplicate or missing parameters, oversized URL (400, no upstream calls); case,
  punctuation and spacing variants count as one claim; spoofed `X-Forwarded-For`, `CF-Connecting-IP` and
  `X-Real-IP` ignored by the Node server; IPv6 rotation within a /64; a typo in `EVIDENCEOS_CHALLENGE` does not
  disable protection.
- **Concurrency:** 30 parallel requests from one client admit exactly 5 (limit 5); in-flight cap gives
  `too_many_concurrent` and releases slots; identical parallel claims share one upstream fan-out.
- **Multi-isolate model:** two app instances sharing one guard enforce the combined limit; two with
  separate in-memory guards let **2×** through. This shows why in-memory limits are not global protection.
- **Quotas:** provider budget skips that source with a reason; all evidence budgets give 503 `capacity` with
  Retry-After while cached claims still work; global daily budget; an upstream 429 pauses the provider for
  everyone (exponential 60 s → 15 min; cleared by success); budgets survive snapshot/restore; yesterday's
  counts do not carry over; denied requests consume nothing; memory bounded under a 200k-client flood.
- **Failures:** misconfiguration (503 `misconfigured`, health `ready:false`); guard down (503
  `guard_unavailable`, no upstream calls); guard report failure does not break the response.
- **Privacy:** logs and error bodies contain no token, IP, claim or secret; `/api/config` exposes only the site key.
- **Shared IPs (defaults 10/min, 500/day, 20 per pass, 2000/day):** 30 people behind one IPv4 each solve a
  challenge and keep using their own pass (120 checks, all served); 500 steady checks/day from one IPv6 /64
  allowed, the 501st refused `client_daily` while other networks are unaffected; a 15-request burst admits 10
  with Retry-After ≤ 60 s and recovers; one pass still stops after 20 uses.
- **Budgets at default limits:** 2,100 checks from 6 NAT pools (each under its own limits) admit exactly
  2,000; upstream calls never exceed the daily budgets (OpenAlex 500, Semantic Scholar 1,000, Fact Check 1,000).
- **Persistence:** a unit test pins down exactly which protections survive a restore (see ARCHITECTURE.md).

Browser (`e2e/challenge.spec.ts`, against a server with the challenge **required**; the Turnstile script is
replaced by a fake widget, so nothing reaches Cloudflare): CSP allows only the Turnstile origin; first check
sends a token and later checks reuse the pass; the pass is never written to storage; an expired pass triggers
exactly one automatic re-check; repeated failures stop after one retry; widget errors and a blocked script
show clear messages; a click made before `/api/config` answers is not lost; the real server refuses tokenless and forged-pass requests.

Local Worker, `npm run test:worker` (workerd via Wrangler, no account, about 12 live upstream calls):

| Phase | Result |
|---|---|
| Real Siteverify with Cloudflare's test secret + dummy token: 200 + pass; missing, malformed, replayed tokens and tampered pass refused; budget-0 sources skipped | Pass (8 checks) |
| Two Worker processes (A, B) bound to one Durable Object: per-client limit 4/min gives `A:200 B:200 A:200 B:200 A:429 B:429` | **Pass: limits are shared across processes** |
| 12 concurrent requests split over A and B with a global budget of 5: exactly 5 admitted, 7 `global_daily` | **Pass: admission is atomic** |
| Restart both processes: budget still spent | **Pass: persisted in DO storage** |
| DO restart with challenge required: global budget persists; pass use count, token-replay marker and per-client minute count **reset** (recorded as documented behaviour) | Pass (7 checks) |

Getting the two-process test to run reliably needed one fix in the test harness: force-killed Wrangler sessions
leave stale entries in the local dev registry, and a second process that reads one gets "Network connection
lost" from the DO binding. The harness clears the project-local registry and waits for a fresh entry. This is
a local tooling issue, not an app defect.

Guard CPU (Node proxy): Worker side (token hash + pass verify + pass issue) median 0.20 ms, p95 0.36 ms; DO side
per check (admit + snapshot + report) median 0.006 ms.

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
- Real Cloudflare deployment (no account, by design): DO latency and eviction, multi-region behaviour, the
  Rate Limiting binding on the free plan, real Turnstile widget and hostnames.
- Screen readers and colour-contrast audit (keyboard focus only).
- Firefox and Safari (only Chrome desktop + mobile emulation).

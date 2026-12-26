# Test results

Recorded 2026-12-25 on the development machine (Windows 11, Ryzen 5 5600, Node 24.21.0, Chrome stable).
Re-run with `npm run check` (type check, unit tests, browser tests), plus `npm run test:live` and `npm run smoke`.

## Summary (v1.2.0, methodology 0.7.0, 2026-12-26)

| Check | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | **Pass** |
| Unit tests | `npm test` | **222 / 222 pass** |
| Browser tests (Chrome desktop and mobile, Firefox, Turnstile, static build in Chrome and Firefox, accessibility) | `npm run test:e2e` | **139 / 139 pass** |
| Local Worker abuse test | `npm run test:worker` | **19 / 19 pass** |
| AI reading, offline with a fake provider | `node scripts/ai-test.ts` | **4 / 4 pass** |
| Everyday-claim references against PubMed records | `node eval/health-claims/verify-references.ts` | **100 / 100 match**, none retracted |
| Static build against the live databases in Chrome | scripted | Works with Europe PMC. OpenAlex (daily limit used up by our own testing) and Semantic Scholar (unreadable reply) were shown as unavailable |
| Benchmarks and live search | `npm run eval:*` | See `docs/EVALUATION.md` |

Not run: Safari/WebKit, manual screen readers, a deployed Cloudflare Worker, the AI reading with a real provider.

The Worker test first fell to 15 of 19 in this release when live databases answered slowly. Cause: the guard loses its
short-term limits when idle (R5 in `SECURITY_REVIEW.md`, raised to High for the undeployed server version). The test now
sends the limited requests together, so its result does not depend on outside speed. The weakness itself remains.

## Earlier summary (v1.1.0, methodology 0.6.0, 2026-12-26)

| Check | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | **Pass**: 0 errors |
| Unit tests | `npm test` | **203 / 203 pass**: abuse 36, annotation agreement 5, browser client 2, connectors 19, core 17, crossref 5, eval metrics 8, export 3, findings v2 20, guard 24, headers 1, health claims 3, HTTP retry 1, LLM core 11, research quality 33, server 15 |
| Browser tests (Chrome desktop and mobile, Firefox, Turnstile, static build in Chrome and Firefox, accessibility) | `npm run test:e2e` | **136 / 136 pass** |
| Local Worker abuse test | `npm run test:worker` | **19 / 19 pass** |
| `npm audit` | | 0 vulnerabilities |
| SciFact, SciFact-Open, HealthVer | `npm run eval:*` | See `docs/EVALUATION.md`, generated from the runs |

Not run: Safari/WebKit, manual screen readers, a deployed Cloudflare Worker, the AI reading with a real provider key.

## Earlier summary (v1.0.0, methodology 0.5.0, 2026-12-26)

| Check | Command | Result |
|---|---|---|
| Type check (TypeScript 7.1.2, strict; `.ts` plus JSDoc-checked browser `.js`) | `npm run typecheck` | **Pass**: 0 errors |
| Unit tests (node:test, offline, fixtures including hostile input) | `npm test` | **175 / 175 pass**: abuse 36, annotation agreement 3, browser client 2, connectors 19, core 17, crossref 5, eval metrics 8, export 3, guard 24, headers 1, LLM core 9, research quality 33, server 15 |
| Browser tests (Playwright 1.66.1) | `npm run test:e2e` | **119 / 119 pass**: see the next table (also run by CI on Ubuntu) |
| Local Worker abuse test (workerd, Durable Object, 2 Worker processes, DO restart, real Siteverify with Cloudflare's public test keys) | `npm run test:worker` | **19 / 19 pass** |
| Live browser test against real APIs (server version) | `npm run test:live` | **1 / 1 pass** |
| Static build against the live APIs in Chrome (coffee / liver-cancer claim) | manual script | 20 records from OpenAlex and Europe PMC. Semantic Scholar was rate-limited on this network and shown as unavailable; fact-check shown as skipped. 0 CSP errors after the Wikipedia `origin=*` fix |
| **Deployed public site** https://mostakimkhands.github.io/EvidenceOS/ in real Chrome and Firefox against the live APIs (vitamin D claim) | scripted check, 2026-12-25 | **Pass in both:** 20 records; OpenAlex 15, Europe PMC 15, Wikipedia 3; a verbatim "appears to agree" sentence from a meta-analysis; all 5 sub-pages return 200. Semantic Scholar answered 429 to this network throughout (also via curl), so whether its *successful* replies carry CORS headers is **unverified**; it fails gracefully and is reported as unavailable |
| SciFact, SciFact-Open and HealthVer evaluations | `npm run eval:train`, `eval:dev`, `eval:open`, `eval:healthver` | Re-run at the release commit; identical to the earlier runs. See `docs/EVALUATION.md` (generated from the runs) |
| `npm audit` | | 0 vulnerabilities |

| Browser project | Engine | Tests | Result |
|---|---|---|---|
| desktop | Chrome | 25 | pass |
| mobile (Pixel 7 emulation) | Chrome | 25 | pass |
| firefox | Firefox 1589 (Playwright build) | 25 | pass |
| challenge (Turnstile required, test keys) | Chrome | 8 | pass |
| static (built site under /EvidenceOS/, mocked APIs, CSP meta) | Chrome | 5 | pass |
| static-firefox | Firefox | 5 | pass |
| a11y (axe WCAG 2.0–2.2 A/AA on 7 pages × light/dark + results view, and 7 pages at 320 px; structure; 320 px reflow) | Chrome | 26 | pass |

The desktop, mobile and firefox projects include the annotation page (opened from disk, hostile task file,
no network) and the reliability tests:
- back and forward between permalinks;
- a 500-character claim mixing CJK, Arabic, emoji and accents;
- over-long permalinks;
- empty and partial results;
- keyboard-only checks.

Not run: Safari/WebKit, manual screen readers, a deployed Cloudflare Worker.

### Stage 6–8 problems found and fixed

| # | Found by | Problem | Fix |
|---|---|---|---|
| 33 | SciFact train evaluation | EvidenceOS ranking was clearly below BM25 (R@10 0.821 vs 0.938): the minimum-match rule **dropped** 14% of gold abstracts | Records missing a key concept are listed last as "possibly related" instead of being dropped; blend 0.6/0.1/0.3 (train R@10 0.910) |
| 34 | SciFact train error analysis | Filler words ("possess", "involved", "plays a role") became claim concepts | Claim-filler list |
| 35 | Profiling of the eval | Findings were computed for records that are never shown (12 ms per 50 records) | Findings read only for shown records (9 ms; same metrics) |
| 36 | Unit test | A paper sharing no claim concept (graphene) reappeared after the change | Records with no claim concept are still dropped |
| 37 | Screenshot review | A retracted paper ranked above a valid RCT | Retracted records and notices rank after valid records (test) |
| 38 | Live static run | Wikipedia blocked browser calls (CORS) | `origin=*` (unit-tested) |
| 39 | Live static run | Semantic Scholar's 429 lacks CORS headers, so it showed as a bare "Network error" | Clearer status text |
| 40 | Review | Static hosts cannot send `frame-ancestors` | Script frame guard (test) |
| 41 | Firefox run | A global `channel: 'chrome'` broke the Firefox projects (test config only) | Channel set per Chrome project |
| 42 | Pre-publication scan | A scratch file with a local path was committed locally | Removed from the two unpushed commits; `*.tmp.*` ignored |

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

### Stage 5 (methodology 0.2.0): research-quality problems found and fixed

Found in the existing code by the audit (live runs on 4 claims, plus code review):

| # | Problem | Fix |
|---|---|---|
| 14 | **Europe PMC searched full text** and favoured recent records: for "vitamin C prevents the common cold" it returned papers on broccoli, GLP-1 drugs and cold perception | `TITLE_ABS:(…)` restriction: 50,610 hits fell to 227, and the meta-analyses appeared |
| 15 | **Direction words in the query** ("reduces", "lowered", "prevents") cut Europe PMC matches by 90–99% (4 vs 41, 2 vs 367, 5 vs 227 hits) | Query is built from concepts only |
| 16 | **Generic overlap passed the 0.34 coverage threshold**: Parkinson's disease, esophageal cancer and GLP-1 papers for coffee or aspirin claims; "aspirin lowers cancer risk" for a heart-attack claim | Concept roles plus the minimum-match rule; generic words ignored |
| 17 | **No synonyms**: "Coffee reduces risk for hepatocellular carcinoma" scored 0.5 coverage for a liver-cancer claim; "heart attack" vs "myocardial infarction" | Curated synonym groups |
| 18 | **Plural-only stemming**: "vaccine" did not match "vaccination" or "vaccinated"; Europe PMC does not stem either | Porter stemmer; `vaccin*` wildcards for Europe PMC |
| 19 | **Dedupe merged two different DOIs**: a third record with another DOI and the same title joined the first group through the title map | Union-find over identifiers; a conflicting identifier blocks any merge (test) |
| 20 | Title-only merging ignored year and author, so generic titles ("Editorial") would merge | Guarded title rule (test) |
| 21 | Preprint status: OpenAlex `type: article` was read as "peer reviewed" and silently overrode a preprint flag | Journal status only from a host source type `journal` or Europe PMC MED/PMC; a disagreement shows as unknown |
| 22 | `article` was labelled "Primary study", treating a document type as a study design | "Study type not reported" |
| 23 | Signal bases named every source, e.g. a retraction flag "from Semantic Scholar", which reports none | Bases list only sources that report the field |
| 24 | Double-encoded markup showed as text (`&lt;i&gt;In vivo&lt;/i&gt;` became "<i>In vivo</i>") | One extra round strips common formatting tags only (`<script>` text stays visible as text) |
| 25 | Relevance shown as a percentage meter (reads as a probability); citation count used as a tie-breaker | Tier plus reasons; citations no longer used for ranking |

Found by testing the new code (live audit rounds and unit/browser tests), all fixed before this report:

| # | Found by | Problem in the new code | Fix |
|---|---|---|---|
| 26 | Live audit, round 1 | False cue readings: "ST-segment **elevation**" (increase), "P2Y12 **inhibitor**" (decrease), "vaccine **hesitancy**" counted as the exposure, aspirin as a **comparator** arm, aspirin **withdrawal**, a retraction note, Linus Pauling's historical claim, "severity" read as "prevention", "**fails** to lower" missed | Explicit word forms, topic-head and comparator guards, reversal list, notice detection, reported-claim rules, a measure guard, and extra negators (regression tests) |
| 27 | Live audit, round 2 | A cue about alcohol read as a coffee finding in a long sentence; "under-vaccination"; "case-control studies suggested…" | Cue proximity (90 characters to both concepts); reversal list; own-study subject rule |
| 28 | Live audit, round 3 | "**Low** vitamin D **levels** are associated with higher risk" read as contradicting; "infections" alone counted as "respiratory infections"; "Epidemiological studies have shown…" and "Despite evidence that…" read as findings | Reversal for low levels and status; all exposure and outcome concepts must be in the sentence; prior-work and framing rules |
| 29 | CPU profile | First version took ~11 ms per 15 records (warm), about 3× the Workers CPU budget at 45 records | Memoised stemming and cached token spans: ~4.5 ms per 45 records (see Performance) |
| 30 | Unit test | Re-ranking an already merged record dropped its recorded conflicts | Conflicts carried through the fold |
| 31 | Unit test | "Retraction note:" titles not recognised as notices | Pattern fixed |
| 32 | Browser test (fixture inspection) | "Retracted: <title>", which is the retracted paper itself, was classed as a notice | Removed from the notice pattern; test |

Test-only mistakes found on the way: an invalid DOI in a fixture (`10.1/p` is not a DOI, so the code correctly
refused to merge on it), a Playwright strict-mode locator, and a record locator using the wrong one of two
merged titles.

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

## Research-quality evaluation status (methodology 0.2.0)

**EvidenceOS has not been benchmark-evaluated.** No accuracy, precision or recall figure exists for relevance,
finding cues or deduplication. The checks below are tests of specified behaviour plus an informal spot-check.

### Representative cases covered by unit tests (`tests/research-quality.test.ts`, 32 tests)

| Case required by Stage 5 | Test |
|---|---|
| Directly relevant supporting evidence | "B: directly relevant supporting evidence…": supports, with a verbatim results-section sentence |
| Directly relevant contradicting evidence | "B: … contradicting evidence (a null finding)": contradicts, cue "not associated" |
| Only loosely related papers | "A: loosely related papers rank below direct ones…" |
| Insufficient evidence | "B: insufficient information is 'unclear'…" (no direction, title only, retracted, notice); "no relevant records" note |
| Similar titles, different identities | "C: similar titles with different DOIs are NOT merged…"; years far apart; different first authors; generic short titles |
| Duplicates from multiple providers | "C: duplicate records from three providers merge on DOI/PMID with provenance kept" |
| Missing DOI, abstract, date, study type | "D: missing … are reported as unknown, not guessed" |
| Conflicting metadata across providers | "D: conflicting metadata … is recorded, never silently resolved" (year and retraction) |
| Generic keyword overlap without relevance | "A: generic keyword overlap without the claim concepts is dropped" |
| Not inferring contradiction from a different population | "B: a different population is indirect evidence, never a contradiction"; animal studies |
| Audit regressions | "B: audit regressions…" (comparators, topic heads, reversals, noun cues, severity, low levels, prior work, beliefs, partial outcomes) |

### Live audit (2026-12-25, no API keys)

Five claims: coffee/liver cancer, vaccines/autism, aspirin/heart attack, vitamin C/common cold and vitamin
D/respiratory infections.
- OpenAlex answered in the last run; Semantic Scholar returned 429 throughout (no key).
- The final rules were applied offline to the same 94 shown records.

| Measure | Result |
|---|---|
| Records shown | 94 (strong/partial/weak tiers: 91/3/0) |
| Directional readings | 24 (16 supports, 8 contradicts) |
| Unclear | 70 (no qualifying finding sentence, mixed, or ruled out) |
| Author's manual check of the 24 directional readings | **23 match the meaning of the quoted sentence; 1 borderline** (a review "arguing that aspirin should be widely used to reduce cardiovascular morbidity") |
| Recall (true findings left unclear) | **Not measured.** Many real findings are left unread by design (see METHODOLOGY §5, blind spots) |

This is one annotator, 5 claims and no blinding. It shows that the rules behave as specified on real text.
It is not an accuracy estimate.

Before and after on the same claims, qualitatively:
- Aspirin: off-topic GLP-1 and "aspirin lowers cancer risk" records are gone, and "heart attack" now
  matches myocardial infarction and acute coronary syndrome. Records where aspirin is only the comparator
  arm are no longer read as findings.
- Vaccines: the vaccine-hesitancy surveys still rank high on topic, as they are about vaccines and autism,
  but are no longer read as findings. The null-result MMR papers are read as "contradicts".
- Vitamin C: the Europe PMC results moved from unrelated 2026 papers to vitamin C and common-cold reviews,
  including the null finding on prevention.

### Performance (ranking, deduplication, relevance and finding cues; network excluded)

Measured on this machine with Node 24, 30 runs each, using unique texts each run so the per-text cache never
hits.

| Input | 0.1.0 (commit `913f04d`) | 0.2.0 |
|---|---|---|
| 45 real records, 75k characters of abstracts, warm median / p95 | 3.2–3.5 ms / 4.0–4.9 ms | 4.3–4.6 ms / 6.4–8.1 ms |
| Same, first call in a fresh process (cold JIT) | ~22 ms | 32–48 ms |
| 30-record live sets (5 claims), warm median / p95 | — | 2.0–6.3 ms / 2.4–8.5 ms |

The cost is about 1.3× on warm runs. Cloudflare's free plan limits a Worker to 10 ms CPU per request. Both
versions are under it when warm, but a cold isolate may exceed it. This is unmeasured on the real platform;
see SECURITY_REVIEW F4.

## Observed evidence-quality issues (not test failures)

From live runs, without API keys:

1. OpenAlex and Semantic Scholar often answered **429** without keys, so results came from one source. This
   is still true; free keys are needed in production.
2. ~~Coffee claim: with only Europe PMC answering, results were all 2025–26 and included other cancers.~~
   **Addressed in 0.2.0** (items 14–16): title/abstract restriction, concept roles and the minimum-match
   rule. Europe PMC's own ordering still favours recent records; our reranker reorders them.
3. ~~Wikipedia returned 0 pages for a 5-keyword query.~~ **Addressed:** the query is limited to three words.
4. When retrieval is good, almost every record is "strong", so tiers say little. Order within a tier then
   comes from the findings and the score.

These are tracked as F13–F15 in `docs/SECURITY_REVIEW.md` and in the roadmap.

## Not tested

- **Benchmark accuracy** of relevance, finding cues and deduplication: no labelled evaluation has been run
  (planned: SciFact; see `eval/README.md`).

- Real AI providers (no key was used; provider CORS behaviour is unverified).
- Real Cloudflare deployment (no account, by design): DO latency and eviction, multi-region behaviour, the
  Rate Limiting binding on the free plan, real Turnstile widget and hostnames.
- Screen readers and colour-contrast audit (keyboard focus only).
- Firefox and Safari (only Chrome desktop + mobile emulation).

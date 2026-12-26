# Security and privacy review

Latest review: **v1.2.0, 2026-12-26** (section below). It is a self-review by the implementing engineer,
not an independent audit or a penetration test. **EvidenceOS is not claimed to be fully secure.** Earlier
reviews (v0.2.0 abuse protection, Stage 7 public beta, v0.11 Crossref) follow and remain valid except
where a later row says otherwise.

## v1.2.0 review (2026-12-26)

Self-review of the changes since 1.1.0. No known open critical or high finding in the static site.

| ID | Severity | Finding | Status |
|---|---|---|---|
| F32 | Medium (harm) | **Text was deleted from Europe PMC abstracts** after a "less than" sign, so a quote or label could rest on an incomplete abstract (1.0.0, 1.1.0). | **Fixed** with tests. Only real tags are removed; the page still inserts text only, never HTML. |
| F33 | Low | **More requests per check** (Europe PMC, up to 3). | **Accepted:** the third is made only when little is found. After a rate-limit reply the database is not asked again until its limit resets. Server budgets count checks, not requests. |
| R5 (raised) | High, server version only | **Short-term limits vanish when the guard is idle.** Measured in local workerd: a used challenge token was refused after 5 idle seconds and accepted after 13, because the Durable Object is unloaded and these limits are in memory only. Slow checks make this more likely. The global daily budget is stored and held. | **Open.** The server version is not deployed. This must be fixed before it is. The static site has no such guard and is not affected. |
| F34 | Low | **AI test script reads a key** from an environment variable. | **Mitigated:** offline by default; the key is never an argument, never printed, and sent only to the chosen provider (tests). |

## v1.1.0 review (2026-12-26)

Scope: the changes since 1.0.0. The static site has **no known open critical or high finding**; this is a review by
the project's own tools and authors, not an independent audit. R1 and R2 (High) still apply to the undeployed server
version only.

| ID | Severity | Finding | Status |
|---|---|---|---|
| F27 | Low | **The Contribute page is now public and fetches abstracts** (it was a local tool, F24). Abstracts arrive as HTML. | **Mitigated:** the PubMed ID must be digits; the HTML is parsed with `DOMParser` into an inert document and only its text is used; browser tests with a hostile task file and a hostile abstract run in Chrome and Firefox. The site CSP applies. |
| F28 | Low | **CSV export** of reviewers' notes could start a spreadsheet formula. | **Fixed before release:** fields are quoted, and leading `=`, `+`, `-`, `@` are defused (unit test). |
| F29 | Low | **Fake or careless labels** could be sent through the public form. | **Accepted:** nothing is merged automatically. Reviewers confirm how they worked, and agreement is reported next to every score. |
| F30 | Info | **Server CSP** now also allows `www.ebi.ac.uk`, for the Contribute page. | Accepted: the static site already allowed it. |
| F31 | Medium (harm) | **Wrong finding labels.** Rules on single sentences misread some papers, and everyday claims get labels more often than benchmarks. | **Accepted, mitigated:** the exact sentence and the reason are always shown, the page says labels are automatic, and the evaluation says accuracy on these claims is unknown. |

Also checked: `npm audit` (0 vulnerabilities), a pattern scan of the tree and the full Git history for keys and private
keys (none), no `innerHTML`, redirects refused, retries only on 5xx and never on 429.

## v1.0.0 review (2026-12-26)

**Method:**
- re-read every input path, every rendering path, and each new surface since v0.9.0 (Crossref check,
  Markdown export, print view, annotation tools, evaluation downloaders);
- ran the full test suite, `npm audit` and a full-history secret and local-path scan;
- checked the repository's security settings through the GitHub API.

**Two modes, reviewed separately:**

| | Static site (GitHub Pages, the public deployment) | Self-hosted server (Cloudflare Worker or Node; optional, not deployed) |
|---|---|---|
| Who calls the research APIs | The visitor's browser, directly | Our server |
| Secrets | None exist | Optional API keys, Turnstile secret, pass secret (environment only; `.env` git-ignored) |
| Abuse budget at risk | None of ours (providers meet visitors directly) | Ours: guard layers 1–6, residual risks R1–R9 |
| Headers | CSP `<meta>` only; no `frame-ancestors`, HSTS or X-Frame-Options (F17: script frame guard) | Full header set (controls 6, 7, 25) |
| CORS | Not applicable (no API of ours) | No CORS headers: other sites cannot use the API (control 16) |
| Turnstile / Durable Object failure | Not applicable | Fails closed with 503 (control 22, `abuse.test.ts`) |

**Checked and passing in this review:**
- **XSS:** no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function`
  anywhere in `web/` (grep). Text goes in only through `textContent` and text nodes, and links pass
  `safeUrl` (http and https only).
- **URLs:** identifier links are built from validated IDs (control 30), and the claim travels only in the
  page's own query string (F6).
- **SSRF:** server-side fetches go only to a fixed HTTPS host allow-list, with redirects refused. This
  covers `api.crossref.org`.
- **Input and size limits:**
  - claims are capped by `CLAIM_MAX_CHARS`, with control characters removed;
  - the server accepts a query of at most 2048 characters;
  - upstream replies are capped at 3 MB, with a 10 s timeout;
  - at most 20 DOIs per Crossref request.
- **Connectors:**
  - 429 and 5xx replies become sanitised errors, without the upstream body or the URL (keys);
  - timeouts are classified;
  - every parser survives malformed payloads (new test);
  - Crossref fails closed: an unexpected reply is "not checked", never "no notices".
- **No false peer-review claims:** the only wordings are "Preprint: not peer reviewed" and "Journal
  publication reported (peer review not verified)".
- **Dependencies:**
  - zero runtime dependencies; dev dependencies pinned;
  - `npm audit`: 0 vulnerabilities (2026-12-26).
- **Git history:** the full-history scan (all branches) for key formats (`sk-`, `gsk_`, `AIza`, `ghp_`,
  generic `key/secret/token = "…"`), local Windows paths and the owner's personal email finds only
  public test values: Cloudflare's published always-pass Turnstile test secret, and test pass secrets
  labelled as such.
- **Repository settings** (GitHub API, 2026-12-26): secret scanning, push protection, Dependabot alerts
  and private vulnerability reporting are all enabled. Dependabot security updates are off, which is
  moot with no runtime dependencies.
- **Privacy claims** (`web/privacy.html`) match the code:
  - no cookies, analytics or third-party scripts;
  - history is off by default;
  - the BYOK key goes only to the chosen provider;
  - the Crossref check and the Markdown download are disclosed.

**Severity in scope:**
- The release's deployment, the static site, has **no open critical or high finding**.
- The High residual risks R1 and R2 belong to the optional self-hosted server, which is marked
  experimental in 1.0.0 and has never been deployed (`docs/DEPLOYMENT.md` §3).

**New findings:**

| ID | Severity | Finding | Status |
|---|---|---|---|
| F22 | Medium (harm) | **BYOK AI:** quote verification proves that the quoted sentence is in the abstract. It does not prove that the sentence supports the stance. Prompt injection inside an abstract can steer the model, and verification cannot catch that if the steered answer quotes a real sentence. | **Accepted, mitigated:**<br>• the AI is optional and off by default;<br>• its output is shown as text, labelled as the AI's reading, and never merged into EvidenceOS's own cues;<br>• a judgement without a verbatim quote of 20 or more characters is discarded;<br>• delimiters are stripped from the data, and the system prompt marks the abstract as untrusted. |
| F23 | Low | **Markdown export** writes untrusted titles and abstracts into a file that the user may open in another Markdown renderer. | **Mitigated:** all text is escaped (CommonMark/GFM specials, line-start list and heading markers), only http(s) links are written (with `()<> ` percent-encoded), and there are 3 unit tests plus a browser download test. **Unverified:** every renderer's extensions (for example autolinking or HTML passthrough in some apps). |
| F24 | Low | **Annotation page** (`eval/annotate/annotate.html`, a local tool in 1.0.0; now public as `web/annotate.html`, see F27) reads task files that contain public paper text. | **Mitigated:**<br>• text-only rendering;<br>• CSP with `connect-src 'none'` and `script-src 'self'` (inline style only);<br>• a browser test with a hostile task file in Chrome and Firefox checks that nothing executes and no requests are made.<br>**Residual:** in Chrome, every `file://` page shares one storage origin, so another local HTML file could read saved annotations. They are labels, not secrets. |
| F25 | Low | **Evaluation downloads** (SciFact, SciFact-Open, HealthVer) are third-party archives. | **Mitigated:** fixed URLs, pinned SHA-256, nothing extracted or parsed before the checksum matches, and nothing executed. They are developer tools, not part of the site. |
| F26 | Info | **Continuous integration:** the checks run locally, and the workflow file needs the owner to grant the `workflow` scope. | Manual task: see the README "Continuous integration". |

**Unverified areas:**
- no manual screen-reader pass;
- no Safari or WebKit;
- the self-hosted Worker has not been deployed, so R1, R2 and F4 are unverified on Cloudflare;
- BYOK has been tested offline only, not against real providers (F11, `docs/AI_TESTING.md`);
- no third-party audit or fuzzing beyond the malformed-payload tests.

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
| 19 | Turnstile verified **server-side** (Siteverify; hostname, action, age); fails closed; malformed tokens refused before any call; tokens single-use (guard + Siteverify) | `guard/turnstile.ts`, `app.ts` | `guard.test.ts`, `abuse.test.ts`, real Siteverify with test keys |
| 20 | Signed pass after a check: HMAC-SHA256, signature checked before parsing, bound to client, TTL + use limit, never stored by the browser | `guard/pass.ts`, `web/challenge.js` | forgery, tampering, wrong-client, expiry and storage tests |
| 21 | Shared guard in one Durable Object: per-client, global and per-provider budgets, identical-claim gate, repeat limit, 429 cooldown. Atomic, global across isolates; denied requests consume no budget | `guard/core.ts`, `guard/do.ts` | unit tests + 2-process workerd test |
| 22 | Fail closed: misconfiguration, Siteverify outage and guard outage give 503, never an unprotected check | `app.ts`, `worker.ts` | `abuse.test.ts` |
| 23 | Strict query: exactly one `claim`, URL at most 2048 chars (no cache-busting parameters) | `app.ts` | bypass tests |
| 24 | Client identity: socket IP / `CF-Connecting-IP` only, IPv6 bucketed per /64; forwarding headers ignored | `guard/client-key.ts` | spoofing and rotation tests |
| 25 | CSP opens only `https://challenges.cloudflare.com` (script + frame) and only when the challenge is on; `frame-src 'none'` otherwise | `server/headers.ts` | header tests, browser CSP test |
| 26 | Guard memory bounded with O(1) worst-case maps (found a CPU-DoS in earlier pruning, see TEST_RESULTS) | `guard/bounded-map.ts` | flood test |
| 27 | Logs never contain claim, IP, token, pass or secrets; guard errors logged as runtime error text only | `app.ts` | privacy test |
| 28 | Europe PMC boolean query built only from tokenizer/lexicon wordings matching `^[letters/digits]+( [letters/digits]+)*$`; quotes, brackets, colons, `*` from input and the words AND/OR/NOT are dropped, so no query syntax can be injected (the only `*` is added by our stemming rule) | `connectors/europepmc.ts` | `Europe PMC: query is restricted … and admits no syntax` |
| 29 | Finding cues quote **verbatim substrings** of provider text; nothing is generated or paraphrased, and quotes render as text nodes | `core/findings.ts`, `web/app.js` | `B: … verbatim sentence`, browser test "quotes verbatim" |
| 30 | Provenance and identifier links are built only from validated ids (OpenAlex `W\d+`, Europe PMC `[A-Z]{3}/[\w.-]+`, Semantic Scholar 40-hex, PMID digits, `PMC\d+`) and pass `safeUrl` | connectors, `web/app.js` | connector tests, browser test |
| 31 | Per-isolate caches added for speed (stems, token spans) are bounded (20,000 and 500 entries) and hold only public paper text, never user data beyond the claim's words | `core/stem.ts`, `core/concepts.ts` | — |

## Findings: open / accepted risks

| ID | Severity | Finding | Plan |
|---|---|---|---|
| F1 | ~~High~~ **Mitigated locally, not yet verified in production** | Rate limit and cache were per process (per isolate on Workers), so not global. A distributed bot could exhaust the free OpenAlex budget and Workers quota. | Implemented layers 1–6 (ARCHITECTURE.md). Global limits now come from one Durable Object, tested with two local Worker processes. Remaining: production configuration and the residual risks R1–R9 below. |
| F2 | Medium | Without API keys, OpenAlex and Semantic Scholar often return 429 (seen in live smoke tests). Results are then partial. | Production needs the free OpenAlex key and a Semantic Scholar key. Partial results are already cached only 5 min. |
| F3 | Medium | ~~Types not compiler-checked.~~ **Closed:** strict `tsc` over all `.ts` and JSDoc-checked browser `.js`, 0 errors (fixed 35). | Run `npm run typecheck` in CI once the repo exists. |
| F4 | Medium | Workers CPU limit (10 ms/request on the free plan). Proxy measurements in Node:<br>• Before Stage 5: median 4.95 ms, p95 6.93 ms for parsing and ranking three real responses, plus about 0.2 ms (p95 0.36 ms) for the guard layer.<br>• **Methodology 0.2.0** (claim analysis, deduplication, relevance and finding cues): ranking 45 real records, warm median 4.3–4.6 ms, p95 6.4–8.1 ms (0.1.0: 3.2–3.5 ms). A cold first call takes 32–48 ms (0.1.0: ~22 ms).<br>Tight; Cloudflare's hardware and cold-start accounting are unknown. | Measure on first deploy. If exceeded: cap the abstract length read for finding cues, lower page sizes, trim `select` fields or drop `resultType=core`. Stemming and token spans are already memoised (that cut CPU about 2.5×). |
| F5 | Medium | Accuracy and harm: users may read relevance-ranked research as a verdict, especially for health claims. | Overview always states ranking is not agreement; no verdicts; disclaimers. Evaluation (eval/) before any aggregate stance is added. |
| F6 | Low | Claims travel in the query string (`GET /api/check?claim=`), so they can appear in host request logs and browser history. Referrers are suppressed. | Accepted for permalinks and caching. Revisit (POST + opaque share IDs) if users report sensitivity. |
| F7 | Low | A stored BYOK key is readable by any script running on our origin. Mitigated by the strict CSP and no third-party scripts. | Accepted. Keep CSP strict; never add third-party scripts. |
| F8 | Low | Retraction detection depends on source metadata. Semantic Scholar exposes none, and coverage is incomplete. Since 0.2.0 the UI says "not flagged (not a guarantee)" or "unknown", never "not retracted". | **Mitigated (methodology 0.5.0):** one Crossref request per check for the shown DOIs, covering Retraction Watch. The reply is parsed defensively (only DOIs asked about, closed set of notice types), it runs through the same host allow-list and size cap, and the server gives it its own daily budget (`EVIDENCEOS_BUDGET_CROSSREF`). Records without a DOI remain unchecked and are labelled as such. |
| F9 | Low | ~~`HEAD /api/check` ran a full check.~~ **Fixed:** HEAD returns headers only (test added). | Closed |
| F10 | Info | Gemini's free tier may use prompts to improve products (outside EEA/UK/CH). | Disclosed on the About page. |
| F11 | Info | BYOK flow tested in the browser against a **mocked** Groq endpoint (key only sent to provider, quote verification, session storage). Real providers (CORS, model names) still untested. | Test with the owner's own free key (entered in the browser by the owner, never shared in chat). |
| F12 | Low | ~~No contrast audit; Chrome only.~~ **Partly closed:** axe WCAG 2.2 AA (contrast included) passes in light and dark; Chrome and Firefox tested. A manual screen-reader pass is still not done. | Screen-reader pass (NVDA is free) when possible. |
| F13 | Fixed | **Workers incompatibility:** `redirect: 'error'` threw on every upstream fetch in workerd. Unit tests on Node could not catch it. | Fixed (`manual` + 3xx refusal); regression test. Lesson: run `worker:dev` checks in CI. |
| F14 | Fixed | Race: a slow earlier check could overwrite a newer result. | Fixed with a request sequence guard; browser test. |
| F15 | ~~Medium~~ **Mitigated (quality), not benchmarked** | Live runs: weak relevance when only one source answers (off-topic cancers passed the 0.34 coverage threshold); Wikipedia returned 0 pages for 5-keyword queries. | Methodology 0.2.0: concept roles and a minimum-match rule, synonyms, Europe PMC title/abstract restriction, a three-word Wikipedia query (TEST_RESULTS items 14–25). Remaining: free API keys in production; SciFact evaluation. |
| F16 | Medium (quality / harm) | **Rule-based finding cues may be over-trusted or wrong.** Agree/disagree counts could be read as a verdict. Keyword rules misread some sentences: in the spot-check 1 of 24 directional readings was borderline, and recall is unmeasured (70 of 94 records were "unclear"). | Mitigations in place:<br>• no verdict, and every count carries a "not a verdict" note;<br>• one colour for both directions;<br>• the verbatim sentence is always shown;<br>• indirect evidence is never counted;<br>• ambiguity gives "unclear";<br>• the method is documented rule by rule (METHODOLOGY §5).<br>Plan: SciFact evaluation before any change that makes the cues more prominent; reconsider the counts if the evaluation is poor. |

## Abuse protection: residual risks

What the v0.2.0 protection does **not** solve, or has not proven:

| ID | Severity | Risk | Notes / plan |
|---|---|---|---|
| R1 | **High** | **Request floods still exhaust free platform quotas.** Every request, even a refused one, counts against Workers' 100k requests/day. Valid-token checks also count against the DO's 100k requests/day. When a quota runs out the service **stops** until the daily reset (free plan: no overage charges, so no cost, but an outage). | No free fix on `workers.dev`: WAF rate-limit rules need a zone (custom domain). Junk is refused before the DO is touched, so the DO quota is spent only by solved challenges. |
| R2 | High | **Verified only locally.** The DO-based guard was tested in workerd with two processes sharing one DO through Wrangler's dev registry. That is the same programming model, but not Cloudflare's network, latency or eviction behaviour. | Verify after the first deploy: two regions, concurrency, DO latency, CPU (F4). |
| R3 | Medium | Human-solving services and captcha farms can obtain real tokens. | Bounded by per-client (500/day), per-pass (20) and global (2000/day) limits. Monitor; lower limits if needed. |
| R4 | Medium → **Reduced** | **Shared IPs (CGNAT, campus and office NAT) share per-client limits.** Common on mobile networks, including in Bangladesh. | Owner decision 2026-12-25: daily limit raised to 500 per IP; 10/min kept; IP limiting kept. Tested: 30 people behind one IP with their own passes (120 checks in ~14 min) all served; 500 steady checks/day allowed. Still refused: more than 10 checks in one minute from one IP (short Retry-After), and more than 500 per IP per day. The raise also lets one abusive IP use up to 25% of the global 2000/day; the global and provider budgets are unchanged. |
| R5 | Medium | DO eviction or restart resets per-client minute/day counts, repeat-claim counts, our token-replay markers and pass use counts. These are in memory only and are **not durable**. Persistent: daily global and provider counters, cooldowns, and pass expiry and client binding (stateless). Verified by a real DO restart in workerd. | After a reset a pass can get up to 20 more uses before it expires, and a client gets a fresh allowance. Siteverify itself rejects reused tokens (Cloudflare's documented behaviour; not testable with test keys). Total upstream use remains capped. Option: persist pass and per-client counters (one storage row each, well within the free write limit). |
| R6 | Low | A flood of more than about 25,000 distinct client identities evicts older per-client entries from memory. | Needs very many IPs or /64s; global and provider budgets still apply. |
| R7 | Low | A single DO instance is a throughput bottleneck and a single point of failure (fails closed: 503). | Ample for a beta. Shard by client key later if needed. |
| R8 | Low | Turnstile's free-plan limits, and the exact token lifetime, were not confirmed from primary documentation during this work. | Lifetime is a setting (`TURNSTILE_MAX_AGE_SECONDS`, default 300). Check both when creating the widget. |
| R9 | Info | Locally, workerd passes a client-supplied `CF-Connecting-IP` through (observed). On Cloudflare the edge sets it, so it cannot be spoofed there. | Do not run `worker.ts` behind anything other than Cloudflare. |

## Static deployment (public beta on GitHub Pages)

The public site is a set of static files. The pipeline runs in the visitor's browser (`src/client/browser.ts`).

| Asset / threat | Status in static mode |
|---|---|
| Our API budgets and abuse (R1–R9) | **Not applicable to the public site.** There is no EvidenceOS server or quota to exhaust: every visitor calls the free APIs from their own IP and meets the provider's own limits. A bot using the page gains nothing over calling the APIs directly. R1–R9 still apply to a self-hosted Worker and are unchanged (table below). |
| Courtesy to providers | Per-tab limit of 6 new checks per minute, plus a 1-hour in-memory result cache (5 minutes when a source failed). This is courtesy only; it does not stop a determined client. |
| Secrets | None in the static build: no API keys, no Turnstile, no pass secret. The fact-check source needs a key, so it is skipped and shown as skipped. Unit test: no custom headers or keys are sent. |
| Headers | GitHub Pages cannot send custom headers. The build adds a CSP `<meta>` (`script-src 'self'`, `connect-src` limited to the four research APIs and the optional BYOK AI hosts, `object-src 'none'`, `base-uri 'none'`) and `<meta name="referrer" content="no-referrer">`. A `<meta>` CSP **cannot** set `frame-ancestors`, and there is no X-Frame-Options or HSTS header from us. |
| Clickjacking | Mitigated in script: the app refuses to run when framed and shows a link to open it directly (browser test). |
| Claims and privacy | Search words go from the browser directly to OpenAlex, Europe PMC, Semantic Scholar and Wikipedia; they see the visitor's IP. GitHub (the host) sees page loads. The claim is in the page URL (shareable permalinks). All of this is stated on the privacy page. |
| XSS | Unchanged controls: text-only rendering (`textContent`), `safeUrl` for links, no `innerHTML`, no third-party scripts. axe and browser tests run against the built site. |
| Supply chain | No runtime dependencies. The site is our own files plus type-stripped modules, built by Node's built-in `stripTypeScriptTypes`. Dev dependencies are pinned; `npm audit`: 0 vulnerabilities. |

### Stage 7 findings and fixes

| ID | Severity | Finding | Status |
|---|---|---|---|
| F17 | Medium | Static hosting cannot send `frame-ancestors` or X-Frame-Options | **Mitigated** by the script frame guard (test `static build refuses to run inside another site's frame`). Residual risk: a framing page with scripts disabled in the frame sees a static, non-working page. |
| F18 | Low | In browsers, a provider's rate-limit reply without CORS headers looks like a network error | **Fixed:** the status text says "no readable reply: offline, blocked, or rate-limiting this network". |
| F19 | Low | Custom User-Agent forced CORS preflights | **Fixed:** no User-Agent is set in browsers (unit test). |
| F20 | Info | OpenAlex's 429 reply body contains instructions addressed to AI agents: create an API key by POSTing a user's email address. | Treated as data, not acted on; no email is ever sent anywhere. Visitors can get their own free key from OpenAlex; a BYOK field for it is a possible future feature. |
| F21 | Medium | A local helper file containing a machine-specific path was swept into two **unpushed** local commits | **Fixed before publication:** removed from those commits with `git filter-branch` (the earlier milestone commits were untouched), and `*.tmp.*` is now git-ignored. A full-history scan finds no local paths, emails or secret patterns. |

### Accessibility and reliability (Stage 7)

See `docs/ACCESSIBILITY.md` and `docs/TEST_RESULTS.md`. Summary:
- axe-core WCAG 2.0–2.2 A/AA audits pass on every page in light and dark schemes and on the fully
  expanded results view;
- keyboard and focus-order tests pass;
- reflow passes at 320 px;
- Chrome and Firefox both pass, desktop and mobile emulation.

Not done:
- manual screen-reader testing with NVDA, JAWS, VoiceOver or TalkBack;
- Safari/WebKit.

## Repository settings

- Commits use the repository-local GitHub noreply address.
- Private vulnerability reporting, Dependabot alerts, secret scanning and push protection are enabled
  (checked 2026-12-26).
- `.gitignore` excludes `.env*` except `.env.example`, and evaluation data and results.

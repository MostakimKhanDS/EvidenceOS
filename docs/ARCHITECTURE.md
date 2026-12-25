# Architecture

## Goals and constraints

- **Zero budget.** Every component must run on free tiers or on the user's own device. No paid APIs.
- **Works without an account or AI.** The core result (retrieval + quality signals) is deterministic and costs nothing to run.
- **Portable.** The request handler is plain web-standard `Request -> Response`, so it is not tied to one host.
- **Small attack surface.** No runtime dependencies, no build step for the frontend.

## Overview

There are two deployment modes. They share the same pipeline code (`src/core`, `src/connectors`).

1. **Static (the public beta on GitHub Pages).** `scripts/build-site.ts` copies `web/` and type-strips the
   pipeline into `site/lib`.
   - The page runs `src/client/browser.ts`, which queries the research databases straight from the
     visitor's browser.
   - There is no EvidenceOS server and no abuse-protection layer. Each visitor's own IP address meets each
     provider's free limits, and a per-tab courtesy limit applies.
   - Fact-check search is skipped, because it needs a server-side key.
2. **Server (self-hosted Node or Cloudflare Worker)**, shown below. It holds the optional API keys and the
   shared abuse protection.

```
Static mode:
Browser ── site/index.html (data-mode="static", CSP <meta>)
 └─ lib/client/browser.js → lib/core/pipeline.js → HTTPS (CORS) ──► OpenAlex · Europe PMC · Semantic Scholar · Wikipedia · Crossref (retraction check)

Server mode:
Browser (static web/, no framework)
 ├─ claim form ──GET /api/check?claim=…──────────────┐
 ├─ local history (localStorage, opt-in)             │
 └─ optional AI (user's own key) ──HTTPS──► Groq / Gemini / OpenRouter / local Ollama
                                                     │   (never via our server)
Server: src/server/app.ts  (Node dev server or Cloudflare Worker)
 ├─ abuse protection (see below): validate → cache → challenge/pass → shared guard
 │     shared guard = GuardCore in ONE Durable Object (Workers) or in-process (Node)
 └─ pipeline (src/core/pipeline.ts), each connector gated by the guard's budget verdict
      ├─ connectors in parallel, each isolated (failure = reported, not fatal)
      │    OpenAlex · Europe PMC · Semantic Scholar · Fact Check Tools · Wikipedia · Crossref (retraction check)
      ├─ claim analysis (concepts.ts): predicate → direction; exposure / outcome / population
      │    concepts with curated synonyms (lexicon.ts) and Porter stems (stem.ts); generic words ignored
      ├─ query: concept words only (no direction or generic words); Europe PMC: TITLE_ABS + OR'd synonyms
      ├─ dedupe (dedupe.ts): DOI / PMID / PMCID, then guarded title match; provenance + conflicts kept
      ├─ relevance (relevance.ts): concept coverage 0.6 + same-sentence 0.1 + BM25 0.3 → tier + reasons;
      │    records failing the minimum match are kept last as 'possibly related'
      ├─ finding cues (findings.ts): rule-based sentence reading → supports / contradicts / unclear,
      │    direct / indirect / related, verbatim sentence + reasons (no AI, no entailment claim)
      ├─ quality signals + metadata facts (signals.ts): deterministic, each with its basis; unknown = unknown
      └─ overview (counts + honest notes, never a verdict)
```

## Runtime targets

| Target | Entry | Status |
|---|---|---|
| **Public beta: static site (GitHub Pages, free)** | `scripts/build-site.ts` → `site/`, `src/client/browser.ts` | Built and tested in Chrome and Firefox (mocked APIs) and live in Chrome; deployment status in README |
| Local development | `src/server/node.ts` (Node 24 runs TypeScript directly by stripping types) | Working, tested |
| Cloudflare Workers + Static Assets + Durable Object (free tier) | `src/server/worker.ts`, `src/guard/do.ts`, `wrangler.jsonc`, generated `web/_headers` | **Tested locally in workerd**, including two Worker processes sharing one DO (`npm run test:worker`); not deployed |

### Why run TypeScript without a build step?

Node 24 executes `.ts` files by stripping type annotations. This keeps the repo dependency-free for now.
TypeScript is a dev-only dependency used purely for checking (`npm run typecheck`, `noEmit`). It also checks the
browser `.js` files through JSDoc types that import `src/core/types.ts`, so the UI and the API response shape cannot drift silently.
Only erasable syntax is allowed (no `enum`, `namespace` or parameter properties), and imports use `.ts` extensions.

### Why no frontend framework (yet)?

The UI is one page. Plain ES modules with a 40-line safe DOM builder (`web/dom.js`) avoid a build step and
an npm supply chain, and make XSS review easy: text is only inserted via text nodes. If the UI grows (evidence
graph, workspaces), migrating to a framework is a decision to record in `docs/DECISIONS.md`.

## Data model (src/core/types.ts)

- `EvidenceItem`: normalised scholarly record:
  - descriptive fields: title, abstract, year, venue, authors, citations, open access, publication types;
  - identifiers: DOI, PMID, PMCID;
  - status: retracted and preprint as tri-state true / false / null (unknown);
  - provenance: `foundIn`, `sourceRecords[]` (provider, native id, link) and `abstractSource` (the provider
    whose abstract is shown and quoted);
  - `conflicts[]` (disagreements between providers) and `similar[]` (same-title records deliberately kept
    separate).
- `RankedEvidence` adds:
  - `relevance` (an ordinal score, not a probability) and `termCoverage`;
  - `match` (tier, per-concept matches with the synonym used, reasons);
  - `finding` (stance, directness, verbatim sentence, section, source, cue, hedged, reasons, method);
  - `design` and its basis, `signals[]`, and `facts` (plain-language status lines, with unknowns stated).
- `CheckResult`: claim, `claimAnalysis` (how the claim was read), query, evidence, fact-checks, context,
  per-source status, overview (including finding-cue counts) and methodology version.

### Research-quality modules (methodology 0.5.0)

| Module | Responsibility | Never does |
|---|---|---|
| `lexicon.ts` | Curated lists: synonyms, generic words, modifiers, populations, predicates | Learn or expand vocabulary at runtime |
| `stem.ts` | Porter stemmer, memoised (bounded cache) | — |
| `client/browser.ts` | Static-mode entry: validation, per-tab courtesy limit, in-memory cache, `runCheck` | Send keys or a custom User-Agent |
| `concepts.ts` | Claim analysis, concept matching, cached token spans | Guess a direction when none is written |
| `dedupe.ts` | Union-find over identifiers, guarded title merge, provenance, conflicts | Merge records with conflicting identifiers |
| `relevance.ts` | Tiers, scores, reasons | Use citations, venue or year as relevance |
| `findings.ts` | Rule-based finding cues with verbatim sentences | Generate or paraphrase text; count indirect evidence |
| `signals.ts` | Signals and metadata facts | Turn missing metadata into a guess |

All of these are pure functions with no I/O. The browser renders the same JSON, so every label on screen
can be traced to a field and a rule.

## Failure handling

Each connector runs in isolation with a 10 s timeout and a 3 MB response cap. A failure becomes a
`SourceStatus` entry with a generic message (`Rate limited by source`, `Timed out`, …) and an overview note.
Results with a failed source are cached for 5 minutes only. Results where every evidence source failed are not cached.

## Abuse protection

Goal: an attacker must not be able to exhaust the free upstream budgets (OpenAlex, Semantic Scholar, ...),
and the service must never fail *open*. Layers run cheapest first, so most junk is refused before any
shared state or upstream call is touched.

| # | Layer | Scope | Code |
|---|---|---|---|
| 1 | Strict request validation: GET/HEAD only, exactly one `claim` parameter, URL at most 2048 chars, claim rules | stateless | `app.ts`, `core/claim.ts` |
| 2 | Cache hits are served without a challenge, limited to 60/min per client | **per isolate** | `app.ts` |
| 3 | Misconfiguration (challenge required but keys missing) gives 503 `misconfigured` for uncached checks | stateless | `config.ts` |
| 4 | Burst limiter (10/min per client) + optional Workers Rate Limiting binding + at most 2 in-flight checks per client | **per isolate** / per Cloudflare location | `app.ts`, `limits.ts`, `worker.ts` |
| 5 | Turnstile server-side verification (Siteverify; hostname, action and age checked; fails closed), then a signed pass (HMAC, bound to the client, 30 min, 20 uses) so people are not challenged on every check. One solved challenge = 1 check + 20 pass checks | stateless + guard | `guard/turnstile.ts`, `guard/pass.ts` |
| 6 | **Shared guard** (`GuardCore`): per-client minute/day limits, global checks/day, per-provider daily budgets, global identical-claim gate, per-client repeat limit, token replay, pass use counts, provider cooldown after a 429 | **global** on Workers (one Durable Object) | `guard/core.ts`, `guard/do.ts` |

Client identity is the connecting IP: IPv4 per address, IPv6 per /64 (so rotating addresses within one
allocation does not reset limits), malformed addresses in one shared bucket. On Cloudflare the IP comes
from `CF-Connecting-IP`, which Cloudflare's edge sets. The Node server uses the socket address and ignores
forwarding headers.

### Why a Durable Object (and not only in-memory limits)

Workers run many isolates in many locations, each with its own memory. Layers 2 and 4 are therefore only
a cheap first filter: N isolates let up to N times the limit through (`tests/abuse.test.ts` demonstrates
this). The shared guard runs in **one** Durable Object instance (`idFromName('evidenceos-guard-v1')`). A DO
processes one request at a time, so admission and budget reservation are atomic, and every isolate sees
the same counters. Each uncached check costs about 2 DO requests (admit + report).

| Option | Free plan | Global? | Used? |
|---|---|---|---|
| In-memory Map | yes | no (per isolate) | yes, as first filter |
| Workers Rate Limiting binding | yes | no (per Cloudflare location, eventually consistent) | yes, optional burst filter |
| Durable Objects (SQLite-backed) | yes, 100k requests/day and 100k rows written/day, hard stop (no charge) | **yes**, strongly consistent | **yes, the shared guard** |
| D1 | yes | yes, but no atomic read-modify-write across concurrent requests without extra care; higher latency | no |
| KV | yes | eventually consistent (up to 60 s), 1k writes/day | no: unsafe for counters |
| WAF rate-limiting rules | yes on a zone | yes | **not available on `workers.dev`** (needs a custom domain) |

### Default limits (shared-IP policy, approved 2026-12-25)

| Limit | Default | Variable |
|---|---|---|
| Checks per client per minute | 10 | `EVIDENCEOS_CLIENT_PER_MINUTE` |
| Checks per client per day | **500** (raised from 100: mobile carrier NAT and university networks put many people behind one IP) | `EVIDENCEOS_CLIENT_PER_DAY` |
| Uses per pass | 20 (after the challenged check) | `EVIDENCEOS_PASS_MAX_USES` |
| Checks per day, all clients | 2,000 | `EVIDENCEOS_GLOBAL_CHECKS_PER_DAY` |
| Upstream requests per day | OpenAlex 500, Europe PMC 3,000, Semantic Scholar 1,000, Wikipedia 3,000, Fact Check 1,000, Crossref 2,000 | `EVIDENCEOS_BUDGET_*` |

A "client" is still an IP address (IPv6: a /64). IP-based limiting is kept on purpose; the higher daily
limit trades a little per-client strictness for fewer false refusals, while the global and per-provider
budgets, which are what protect the free upstream quotas, are unchanged.

### What is persisted, and what resets

Verified by a unit test (`persistence: EXACTLY which protections survive…`) and by a real Durable Object
restart in local workerd (`npm run test:worker`, phase 4).

| Protection | Where it lives | After DO eviction or restart |
|---|---|---|
| Global checks today | DO storage | **Persists** (verified) |
| Per-provider requests today | DO storage | **Persists** (verified) |
| Provider cooldowns after a 429 | DO storage | **Persists** (verified) |
| Pass signature, client binding, 30-minute expiry | Inside the pass (HMAC), no state | **Persists**: a pass can never outlive its expiry or move to another client |
| Pass use count (20) | DO memory | **Resets** (verified: 18 uses left became 19 after one more use) |
| Our token-replay marker | DO memory | **Resets** (verified). Cloudflare's Siteverify also refuses a token validated before (`timeout-or-duplicate`, per Cloudflare's docs); that cannot be shown with test keys, which accept duplicates |
| Per-client minute and day counts | DO memory | **Resets** (verified for the minute count) |
| Per-client repeat-claim count, global identical-claim gate | DO memory | **Resets** |
| Per-isolate burst limit, in-flight cap, cache | Worker isolate memory | Per isolate, never global |

These in-memory counters are **not durable protection**. Worst case after a reset: a pass gets up to 20 more
uses (still only until it expires), and a client gets a fresh minute and day allowance. Total upstream use stays
capped by the persisted global and provider budgets. Cloudflare decides when a DO is evicted (after inactivity,
deploys, runtime restarts); we cannot trigger or prevent it. Storage writes: one per admitted check plus one
when a report changes state (about 4,000 per day at the default 2,000 checks; free limit 100,000 rows/day).
Persisting the per-client and pass counters is possible (one storage row each) and is listed in the roadmap.
In-memory maps are bounded (`guard/bounded-map.ts`, O(1) worst case, at most 50,000 entries each).

### Graceful degradation

Each source is gated by the guard's verdict. A source over its daily budget, or cooling down after a 429
(60 s, doubling to 15 min, shared by all isolates), is **skipped with a stated reason** and the check runs on
the remaining sources. If no evidence source (OpenAlex, Europe PMC, Semantic Scholar) is available, the
check is refused with 503 `capacity` and a Retry-After. Cached claims are still served.

### Failure behaviour (fail closed)

| Failure | Response |
|---|---|
| Turnstile keys or pass secret missing in required mode | 503 `misconfigured` (cache hits still served) |
| Siteverify unreachable, 5xx, junk, or reports our secret invalid | 503 `challenge_unavailable` |
| Durable Object unavailable or throws | 503 `guard_unavailable` (logged for operators, without request data) |
| Guard `report` fails after a check | Response still sent; error logged |

### Error codes

`challenge_required`, `challenge_failed`, `challenge_expired`, `pass_invalid` (403) ·
`challenge_replayed`, `pass_exhausted` (403) · `rate_limited`, `too_many_concurrent`, `client_rate`,
`client_daily`, `repeat_claim`, `duplicate_recent` (429) · `global_daily`, `capacity`,
`challenge_unavailable`, `guard_unavailable`, `misconfigured` (503). The browser retries once with a
fresh challenge on a 403 challenge/pass code.

### Production configuration still required (needs the owner's Cloudflare account; not done)

1. Create a Turnstile widget (free) for the production hostname(s), Managed mode. Note the site key.
2. Set `TURNSTILE_SITE_KEY` and `TURNSTILE_EXPECTED_HOSTNAMES` as vars in `wrangler.jsonc`.
3. Set secrets with `wrangler secret put`: `TURNSTILE_SECRET_KEY`, `EVIDENCEOS_PASS_SECRET` (32+ random
   bytes), `OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, optionally `FACTCHECK_API_KEY`.
4. Deploy: the `v1` migration creates the SQLite-backed `GuardDurableObject` (`new_sqlite_classes`, required on the free plan).
5. Check that the `ratelimits` binding deploys on the free plan. If it is refused, remove it: it is optional.
6. Measure CPU per request on the real platform (F4) and DO latency.
7. Set budgets from the real provider limits once API keys exist (`EVIDENCEOS_BUDGET_*`).
8. Optional: a custom domain makes WAF rate-limiting rules available in front of the Worker.

## Planned components (not built)

- Further benchmarks (Climate-FEVER, a labelled set of everyday health claims, deduplication pairs): see `eval/README.md`. SciFact is done (`docs/EVALUATION.md`).
- Accounts + synced workspaces (OAuth via GitHub/Google; Cloudflare D1). Deferred: local-first first.
- In-browser stance model (NLI) as a no-key alternative to the BYOK LLM, to be compared against the
  rule-based finding cues on the same benchmark before it is shown to users.
- Evidence graph and contradiction views.

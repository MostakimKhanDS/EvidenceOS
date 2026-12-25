# Architecture

## Goals and constraints

- **Zero budget.** Every component must run on free tiers or on the user's own device. No paid APIs.
- **Works without an account or AI.** The core result (retrieval + quality signals) is deterministic and costs nothing to run.
- **Portable.** The request handler is plain web-standard `Request -> Response`, so it is not tied to one host.
- **Small attack surface.** No runtime dependencies, no build step for the frontend.

## Overview

```
Browser (static web/, no framework)
 ├─ claim form ──GET /api/check?claim=…──────────────┐
 ├─ local history (localStorage, opt-in)             │
 └─ optional AI (user's own key) ──HTTPS──► Groq / Gemini / OpenRouter / local Ollama
                                                     │   (never via our server)
Server: src/server/app.ts  (Node dev server or Cloudflare Worker)
 ├─ validate claim → rate limit (per IP) → cache (TTL/LRU) → coalesce duplicates
 └─ pipeline (src/core/pipeline.ts)
      ├─ connectors in parallel, each isolated (failure = reported, not fatal)
      │    OpenAlex · Europe PMC · Semantic Scholar · Fact Check Tools · Wikipedia
      ├─ dedupe (DOI, then normalised title)
      ├─ rank (0.6·term coverage + 0.4·BM25), drop records with coverage < 0.34
      ├─ quality signals (deterministic, each with its basis)
      └─ overview (counts + honest notes, never a verdict)
```

## Runtime targets

| Target | Entry | Status |
|---|---|---|
| Local development | `src/server/node.ts` (Node 24 runs TypeScript directly by stripping types) | Working, tested |
| Cloudflare Workers + Static Assets (free tier) | `src/server/worker.ts`, `wrangler.jsonc`, generated `web/_headers` | **Tested locally in workerd** (`npm run worker:dev`); not deployed |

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

- `EvidenceItem`: normalised scholarly record (title, abstract, DOI, year, venue, authors, citations, OA,
  publication types, retracted, preprint, `foundIn` sources).
- `RankedEvidence`: adds `relevance`, `termCoverage`, `design` (+ its basis) and `signals[]`.
- `CheckResult`: claim, query, evidence, fact-checks, context, per-source status, overview, method version.

## Failure handling

Each connector runs in isolation with a 10 s timeout and a 3 MB response cap. A failure becomes a
`SourceStatus` entry with a generic message (`Rate limited by source`, `Timed out`, …) and an overview note.
Results with a failed source are cached for 5 minutes only. Results where every evidence source failed are not cached.

## Planned components (not built)

- Evaluation harness (Python) on SciFact / Climate-FEVER: see `eval/README.md`.
- Accounts + synced workspaces (OAuth via GitHub/Google; Cloudflare D1). Deferred: local-first first.
- In-browser stance model (NLI) as a no-key alternative to the BYOK LLM.
- Evidence graph and contradiction views.

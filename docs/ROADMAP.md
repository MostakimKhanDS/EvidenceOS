# Roadmap

Durations are rough estimates for part-time work.

## Phase 0: Local foundation ✅ (2026-12-25)
Project skeleton, retrieval from 5 sources, ranking, quality signals, BYOK AI reading with quote
verification, static UI, 54 unit tests, live smoke test, security review.

## Phase 1: Hardening
- [x] Dev tooling: TypeScript (strict type check), Playwright (28 browser tests), Wrangler (local Worker), 2026-12-25
- [x] Local Cloudflare Worker test (found and fixed the redirect-mode bug), 2026-12-25
- [x] Abuse protection, local implementation (F1): Turnstile verification + signed pass, shared Durable
      Object guard (per-client, global and per-provider budgets, replay, cooldowns), graceful degradation,
      fail-closed behaviour; 114 unit, 36 browser and 19 multi-process Worker checks, 2026-12-25
- [ ] Abuse protection, production configuration (needs owner's Cloudflare account): Turnstile widget,
      secrets, deploy and measure (checklist in ARCHITECTURE.md)
- [x] Shared-IP policy (R4): 500/day per IP, 10/min, 20 per pass, IP limiting kept, 2026-12-25
- [ ] Optional: persist pass use counts and per-client counters in DO storage so they survive eviction (R5)
- [ ] Improve relevance (F15): stricter term coverage, shorter Wikipedia query, investigate Europe PMC ordering
- [ ] Add Crossref retraction check by DOI (F8)
- [ ] Screen-reader/contrast pass, Firefox (F12); test BYOK with owner's own key (F11)
- [ ] CI on GitHub Actions: typecheck + unit + browser tests (needs public repo and `workflow` scope)

## Phase 2: Evaluation (≈1–2 weeks)
- [ ] Python harness (eval/) on SciFact and Climate-FEVER: retrieval recall@k, stance accuracy of BYOK
      models with and without quote verification
- [ ] Publish results on the About page with the methodology version

## Phase 3: Public alpha (≈1 week), needs approvals
- [ ] Public GitHub repo, CONTRIBUTING, issue templates, good-first-issues
- [ ] Cloudflare deploy to `*.pages.dev` / `*.workers.dev` (free, no card)
- [ ] Configure abuse protection on Cloudflare and verify it on the real platform (see Phase 1)

## Phase 4: Better evidence (≈2–4 weeks)
- [ ] Synonym-aware retrieval (embeddings, in-browser or offline index)
- [ ] In-browser NLI stance model as a no-key option
- [ ] Contradiction view: supporting vs refuting records side by side
- [ ] Export: Markdown / print-to-PDF with citations

## Later
Optional accounts + synced workspaces, evidence graph, monitoring for new evidence, multilingual claims.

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
- [ ] **Before any server deployment:** persist replay markers, pass use counts and per-client counters in DO storage. They
      are lost when the object is idle for about 10 seconds in local workerd (R5, measured 2026-12-26)
- [x] Research quality, methodology 0.2.0 (F15), 2026-12-25 (awaiting owner review):
      - claim analysis (direction, exposure, outcome, population), curated synonyms and Porter stemming;
      - concept-only queries; Europe PMC title/abstract restriction with OR'd synonyms and stem wildcards;
      - relevance tiers with written reasons;
      - rule-based finding cues with verbatim sentences (no AI);
      - DOI/PMID/PMCID deduplication with provenance and conflict records;
      - unknown metadata shown as unknown.
      150 unit and 38 browser tests. **Not benchmark-evaluated.**
- [x] Add Crossref retraction check by DOI (F8), including Retraction Watch (methodology 0.5.0)
- [x] Firefox and automated accessibility (axe WCAG 2.2 A/AA, light and dark) (F12), 2026-12-25.
      Manual screen-reader pass still open. Test BYOK with the owner's own key (F11): open.
- [x] CI on GitHub Actions (`.github/workflows/ci.yml`)

## Phase 2: Evaluation ✅ (2026-12-25)
- [x] SciFact harness in TypeScript:
      - finding cues vs keyword and majority baselines;
      - reranking vs BM25;
      - train for development, dev held out;
      - metrics unit-tested;
      - results published by script (`docs/EVALUATION.md`, the site's Evaluation page).
- [x] One development round on train (methodology 0.3.0)
- [x] Second round: rank fusion (methodology 0.4.0). Ahead of BM25 on train, level with it on dev
- [x] A second held-out ranking test: SciFact-Open (SciFact test-split claims, larger corpus; not independent), held out (ahead of BM25; recall@10 significant, nDCG@10 not)
- [ ] Hand-label ~100 merged/unmerged record pairs from live runs to measure deduplication precision
- [x] Everyday health claims: 50 claims and 200 papers ready to label on the Contribute page (1.1.0; set 2.0, batches,
      reviewer guide and progress table in 1.2.0)
- [ ] **Human labels for them** (at least two independent reviewers), then agreement and scores
- [ ] One live AI test with the owner's own free key (docs/AI_TESTING.md)
- [ ] Climate-FEVER; BYOK model stance accuracy (needs keys)

## Phase 3: Public beta ✅ (2026-12-25)
- [x] Public GitHub repository, issue forms, PR template, CONTRIBUTING, security policy
- [x] Static build deployed free on GitHub Pages (no server, no account beyond GitHub)
- [x] Landing, methodology, evaluation, privacy, terms and security pages; result feedback link
- [ ] Server version on Cloudflare (optional, needs the owner's account): Turnstile, secrets, deploy,
      measure (R2, F4)

## Phase 4: Better evidence (≈2–4 weeks)
- [x] Recover SciFact ranking loss (0.4.0: possibly related records keep their place; rank fusion)
      (evaluate on train only)
- [x] Negation after the cue and absence of evidence (rules-v2, 1.1.0); known misreadings silenced (rules-v3, 1.2.0)
- [ ] Optional bring-your-own OpenAlex key field in the static build
- [ ] Synonym-aware retrieval beyond the curated list (MeSH: design in D18, needs the owner to accept NLM's terms; or embeddings)
- [ ] Finding-cue blind spots: coreference across sentences, outcome-first comparisons, tables
- [x] Crossref notices by DOI for retraction, concern and correction (F8)
- [ ] Crossref journal/preprint relations (`is-preprint-of`)
- [ ] In-browser NLI stance model as a no-key option
- [x] Filter records by finding: agree, disagree, unclear (1.1.0)
- [x] Better Europe PMC search: reviews searched separately, looser fallback (1.2.0). 23 of 100 known references shown, was 5
- [ ] The other 77: older landmark papers, everyday words the papers do not use (needs MeSH or similar, D18)
- [ ] Measure OpenAlex and Semantic Scholar search (daily limits make this slow)
- [x] Export: Markdown with citations (0.11.0)
- [x] Export: print stylesheet for print-to-PDF (0.11.1)

## v1.0.0 evaluation work
- [x] HealthVer held-out finding-cue benchmark (D17)
- [x] Human annotation workflow (eval/annotate); **labels still to be collected by people**
- [x] Continuous integration on GitHub Actions

## Later
Optional accounts + synced workspaces, evidence graph, monitoring for new evidence, multilingual claims.

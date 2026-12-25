# EvidenceOS

**Check a claim against published research. See the evidence, not just a verdict.**

EvidenceOS is an open-source claim-to-evidence checker. You type a claim; it searches open scholarly
databases and published fact-checks, and merges duplicate records while keeping every source. Records are
ranked by topical relevance, and each one explains why it matched. Each record also gets transparent
quality signals: retracted, preprint, study design, age, citations, open access. Anything the sources
don't report is shown as unknown.

Without any AI, fixed keyword rules quote the sentence where a paper states its result about the claim,
and say whether its wording points the same way. Anything ambiguous or indirect is marked unclear.
An optional AI step, using your own free API key, can also label abstracts. A label is kept only if the AI
quotes the abstract word for word. Neither is a verdict, and neither has been benchmark-evaluated yet.

> **Status: pre-alpha, local only.** Not deployed. No public repository yet. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Why another research tool?

Commercial tools (Scite, Consensus, Elicit, Perplexity) each cover part of this job, are closed, and mostly
paywalled. EvidenceOS aims to be:

- **Auditable.** Every signal states its basis. There are no opaque "credibility scores" for people, outlets or journals.
- **Honest about uncertainty.** "No evidence found" is never presented as "false".
- **Free and private.** No account, no cookies, no trackers. History stays in your browser and is off by default.
- **Measured.** Accuracy will be benchmarked on public datasets and published ([eval/](eval/README.md)).

## Quick start

Requirements: **Node.js 24.2 or later** and Google Chrome (for browser tests). The app itself has **zero runtime
dependencies**. `npm install` adds dev-only tooling: TypeScript, Wrangler and Playwright.

```bash
npm install         # dev tools only
npm run check       # type check + 150 unit tests + 38 browser tests
npm run dev         # Node dev server: http://127.0.0.1:8787
npm run worker:dev  # Cloudflare Worker locally in workerd: http://127.0.0.1:8789 (no account needed)
npm run test:worker # abuse protection in local workerd: 2 Worker processes sharing one Durable Object
npm run smoke -- "Microplastics are found in human blood"   # live API check
npm run test:live   # live browser test against real APIs
```

Latest results: [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md).

Optional free API keys go in `.env` (copy `.env.example`). Without keys it still works, but OpenAlex
and Semantic Scholar rate-limit anonymous use heavily.

## Sources

| Source | Used for | Key |
|---|---|---|
| [OpenAlex](https://openalex.org) | Scholarly works across all fields; retraction flag | Free key recommended |
| [Europe PMC](https://europepmc.org) | Biomedical literature; publication types; preprints | None |
| [Semantic Scholar](https://www.semanticscholar.org) | Scholarly works; publication types | Optional free key |
| [Google Fact Check Tools](https://toolbox.google.com/factcheck/apis) | Published fact-checks (ClaimReview) | Free key; skipped if absent |
| [Wikipedia](https://en.wikipedia.org) | Background context only, never counted as evidence | None |

## Project layout

```
src/core/        claim parsing, relevance (BM25), dedupe, quality signals, pipeline
src/connectors/  one file per source + hardened HTTP client
src/server/      web-standard handler (app.ts), Node dev server, Cloudflare Worker entry
e2e/             Playwright browser tests
web/             static frontend (no build step, no innerHTML)
tests/           node:test suites with fixtures, including hostile inputs
docs/            architecture, methodology, security review, decisions, roadmap
eval/            evaluation plan (benchmarks)
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Methodology](docs/METHODOLOGY.md)
- [Security review](docs/SECURITY_REVIEW.md) · [Test results](docs/TEST_RESULTS.md)
- [Decision records](docs/DECISIONS.md)
- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md)

## Disclaimer

EvidenceOS shows research related to a claim. It is not medical, legal or financial advice, it can miss
evidence, and its AI labels can be wrong.

## License

Proposed: [Apache License 2.0](LICENSE). Not final until the project owner's review.

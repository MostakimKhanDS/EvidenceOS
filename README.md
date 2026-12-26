# EvidenceOS

**Check a claim against published research. See the evidence and its limits, not a verdict.**

**Live:** https://mostakimkhands.github.io/EvidenceOS/ (v1.2.0; free, no account, no tracking)

EvidenceOS is an open-source claim-to-evidence checker. You type a claim, for example *"Coffee drinking
reduces the risk of liver cancer"*. EvidenceOS:

1. **Reads the claim:** finds the exposure, the outcome, the direction and any population, adds listed
   synonyms, and shows you how it read the claim.
2. **Searches open research databases** (OpenAlex, Europe PMC, Semantic Scholar) and merges duplicate
   records across them, keeping track of where each record came from.
3. **Ranks records** by blending topical relevance with each database's own search order, and explains
   each match. Records that miss a key concept are labelled "possibly related"; retracted papers are
   flagged and listed after valid records.
4. **Quotes the sentence where a study states its result** and says whether its wording appears to agree
   with the claim. This uses fixed keyword rules, not AI; anything ambiguous or indirect is "unclear".
5. **Shows quality signals and unknowns:** retraction, preprint or journal status, study design, year, open
   access. Missing metadata is shown as unknown, never guessed.
6. **Checks for retractions in Crossref**, including the Retraction Watch database: retraction,
   expression-of-concern and correction notices for the records shown.
7. **Downloads as Markdown**, with citations and the quoted sentences, made in your browser, or prints to PDF. Records can be filtered by finding.

An optional AI reading, using **your own** free API key, can label abstracts too. A label is kept only if the
AI's quote is found word for word in the abstract.

> **EvidenceOS helps you explore evidence. It does not decide what is true**, and it is not medical, legal
> or financial advice. It can miss studies and misread them. See the [evaluation](docs/EVALUATION.md).

## How good is it?

EvidenceOS was measured on the public [SciFact](https://github.com/allenai/scifact) benchmark, with
baselines and separate development and test splits. Its ranking was also tested on
[SciFact-Open](https://github.com/dwadden/scifact-open): SciFact's own test-split claims, never used for
development, searched against a much larger corpus of 500,000 abstracts. This is a second held-out test from
the same claim set, not an independent benchmark. The full numbers are in [docs/EVALUATION.md](docs/EVALUATION.md), generated
from the run files. Retrieval, finding cues and source-quality checks are measured separately; there is no
single "accuracy".

- **No human evaluation yet.** Accuracy on everyday health claims is **unknown**. 200 papers are ready to label on the
  [Contribute page](https://mostakimkhands.github.io/EvidenceOS/annotate.html), with a
  [reviewer guide](https://mostakimkhands.github.io/EvidenceOS/reviewer-guide.html). No labels have been collected.
- **It misses many well-known papers.** For 50 everyday claims with two known references each, 23 of the 100 references
  are among the 20 records shown when searching Europe PMC alone (5 in version 1.1.0). OpenAlex and Semantic Scholar
  were not measured.
- **Finding cues are rare on benchmarks, and the samples are tiny.** SciFact dev: 6 of 340 claim–abstract pairs labelled,
  all 6 correctly. [HealthVer](https://github.com/sarrouti/HealthVer): 4 of 1,823, 3 correctly. These are not clean
  tests: some error types were first seen on these sets.
- **On our own everyday claims about 9% of the records shown get a label,** and nobody has checked how many are right.
  Rely on the records and quoted sentences, not on agree/disagree cues.
- **Ranking is about as good as plain BM25, not better.** SciFact dev nDCG@10 0.824 vs 0.828. SciFact-Open 0.613 vs
  0.598 (p = 0.19); recall@10 0.710 vs 0.678 (p = 0.005). In live search BM25 orders the same records equally well.

## Use it

- **Online:** open the link above, type a claim and press **Check evidence**.
- **Locally**, with Node.js 24.2 or later and no install:

```bash
git clone https://github.com/MostakimKhanDS/EvidenceOS.git && cd EvidenceOS
npm run dev      # server version: http://127.0.0.1:8787
```

More options, including the static build, GitHub Pages and Cloudflare Workers, are in
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Develop

The app has **zero runtime dependencies**. `npm install` adds dev-only tools: TypeScript, Playwright,
axe-core and Wrangler.

```bash
npm install
npm run check          # type check + unit tests + browser tests (Chrome, Firefox, mobile, static build, accessibility)
npm run test:worker    # abuse protection in local Cloudflare workerd
npm run eval:fetch && npm run eval:train && npm run eval:dev   # SciFact evaluation
npm run eval:open:fetch && npm run eval:open                 # SciFact-Open ranking (287 MB download)
npm run eval:healthver:fetch && npm run eval:healthver       # HealthVer finding cues
npm run eval:retrieval # live search on known papers (first run fetches a few thousand Europe PMC replies)
npm run build:site     # static site in ./site
```

Test results: [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## Sources

| Source | Used for | Key |
|---|---|---|
| [OpenAlex](https://openalex.org) | Scholarly works across all fields; retraction flag | Optional free key (server version) |
| [Europe PMC](https://europepmc.org) | Biomedical literature; publication types; preprints | None |
| [Semantic Scholar](https://www.semanticscholar.org) | Scholarly works; publication types | Optional free key (server version) |
| [Google Fact Check Tools](https://toolbox.google.com/factcheck/apis) | Published fact-checks | Free key, server version only |
| [Wikipedia](https://en.wikipedia.org) | Background context only, never counted as evidence | None |

## Project layout

```
src/core/        claim analysis, lexicon, stemming, relevance, finding cues, dedupe, signals, pipeline
src/connectors/  one file per source + hardened HTTP client
src/client/      browser entry for the static build
src/server/      web-standard handler, Node dev server, Cloudflare Worker entry
src/guard/       shared abuse protection (server version)
web/             the user interface (no framework, no innerHTML)
eval/            SciFact, SciFact-Open and HealthVer evaluation, everyday health claims, agreement tools
tests/ e2e/      node:test suites and Playwright browser tests
docs/            methodology, evaluation, architecture, security, accessibility, deployment, decisions
```

## Documentation

[Methodology](docs/METHODOLOGY.md) · [Evaluation](docs/EVALUATION.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Security review](docs/SECURITY_REVIEW.md) · [Accessibility](docs/ACCESSIBILITY.md) ·
[Deployment](docs/DEPLOYMENT.md) · [Decisions](docs/DECISIONS.md) · [Roadmap](docs/ROADMAP.md) ·
[AI testing](docs/AI_TESTING.md) · [Privacy](docs/PRIVACY.md) · [Changelog](CHANGELOG.md) · [Security policy](SECURITY.md)

## License

[Apache License 2.0](LICENSE): permissive, with an explicit patent grant. See `docs/DECISIONS.md` (D8)
for the reasoning, and [NOTICE](NOTICE) for third-party data attributions.

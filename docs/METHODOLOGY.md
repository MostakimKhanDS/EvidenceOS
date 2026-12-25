# Methodology (version 0.1.0)

This document is the contract for what EvidenceOS results mean. Any change to scoring or signals must bump
`METHODOLOGY_VERSION` in `src/core/pipeline.ts` and be recorded here.

## 1. Claim to query

1. The claim is validated: 8–500 characters, control characters removed, at least two topical terms.
2. Tokens are lower-cased words/numbers. Stop-words and claim-framing words (`true`, `proven`, `study`,
   `evidence`, `cause`, …) are removed for retrieval only. Single letters and digits are kept ("vitamin D", "type 2").
3. The first 8 topical words form the search query. Light stemming (plural `-s`/`-ies`) produces the
   terms used for local scoring.

The full claim text is always kept for display and is given unchanged to the optional AI step.

## 2. Retrieval

Up to 15 records per source from OpenAlex, Europe PMC and Semantic Scholar, plus up to 5 published
fact-checks (if a key is configured) and 3 Wikipedia pages for background.

## 3. De-duplication

Records are merged when they share a DOI or a normalised title (letters and digits only). On merge, the
longest abstract and highest citation count are kept. **A retraction flag from any source wins.** A
peer-reviewed status from any source overrides a preprint flag from another.

## 4. Relevance (topical, not agreement)

For each record, document terms are title (counted twice) + abstract.

- `coverage` = share of distinct claim terms present in the record.
- `bm25` = Okapi BM25 (k1 = 1.2, b = 0.75) over the retrieved candidates, normalised by the maximum.
- `relevance = 0.6 × coverage + 0.4 × bm25_normalised`.
- Records with `coverage < 0.34` are dropped. At most 20 are shown.

Known weakness: synonyms and paraphrases are missed (e.g. "heart attack" vs "myocardial infarction").
Planned fix: embedding-based reranking evaluated against the lexical baseline.

## 5. Quality signals

Signals are facts reported by sources, each shown with its basis. None of them is a credibility judgement.

| Signal | Tone | Basis |
|---|---|---|
| Retracted | warning | OpenAlex `is_retracted`; Europe PMC publication type "Retracted Publication" |
| Preprint | caution | OpenAlex `type = preprint`; Europe PMC source `PPR`; arXiv-only Semantic Scholar record |
| Meta-analysis / systematic review / RCT / clinical trial | positive | Publication-type metadata; otherwise title keywords (labelled "may be wrong") |
| Case report | caution | As above |
| Review article | neutral | As above |
| Published > 15 years ago | neutral | Publication year |
| Cited N× | neutral | Source citation count ("attention, not correctness") |
| Open access | neutral | Source OA flag |
| No abstract | caution | No abstract returned |

Deliberately **not** included: journal impact factors, publisher reputation, author reputation, or any
single "credibility score". They are proxies that encode bias and create legal and defamation risk.

## 6. Overview notes

The overview counts records by type and adds plain-language notes: failed sources, few or no results,
retracted records present, mostly preprints, no evidence syntheses found, matching fact-checks. It always states
that ranking is by topical relevance. **It never states that a claim is true or false.**

## 7. Optional AI reading (bring your own key)

For the top 5 records with abstracts, the browser asks the chosen model for
`{stance, quote, rationale}` with stance ∈ {supports, refutes, mixed, unrelated, insufficient}.

- The abstract is wrapped in delimiters, delimiter sequences inside it are removed, and the system prompt
  marks it as untrusted data.
- **Quote verification:** a directional stance (supports/refutes/mixed) is kept only if the quote is
  ≥ 20 characters and appears in the abstract after normalising case, whitespace, quotes and dashes.
  Otherwise it is shown as "unverified" with the model's claim noted.
- Labels are shown per abstract. They are not aggregated into a verdict.

## 8. Evaluation (planned)

See `eval/README.md`. Results will be published with the methodology version they apply to.

## Skipped and degraded sources

To protect free API budgets, a source can be skipped for a check. Each skip is shown under "Sources" with
its reason: **"Free daily budget for this source reached"** or **"Paused after the source rate-limited
us"**. A skipped source is not evidence of absence: records it would have returned are simply missing, and
the overview's counts cover only the sources that answered. If no scholarly source is available, EvidenceOS
refuses the check rather than show a misleading, near-empty result.

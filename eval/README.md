# Evaluation plan (not yet implemented)

> **Status (methodology 0.2.0):** EvidenceOS has **not** been benchmark-evaluated. The rule-based finding cues,
> relevance tiers and deduplication have only been tested on specified cases and one informal live
> spot-check (docs/TEST_RESULTS.md). No accuracy figure should be quoted.

Goal: publish honest, reproducible numbers for what EvidenceOS gets right and wrong.

## Datasets (public, free)

| Dataset | What it tests | Notes |
|---|---|---|
| SciFact | Scientific claims with supporting/refuting abstracts | Small; good first target |
| Climate-FEVER | Real-world climate claims with evidence sentences | Wikipedia-sourced evidence |
| AVeriTeC | Real-world claims with web evidence and QA justifications | Harder; later |

Licenses must be checked before download. Data goes in `eval/data/` (git-ignored).

## Metrics

1. **Retrieval:** recall@k of gold evidence documents (when the gold doc is in our sources).
2. **Stance (BYOK models):** accuracy / macro-F1 on supports vs refutes vs not-enough-info,
   with and without quote verification, and the share of labels discarded as unverified.
3. **Calibration of the overview notes:** how often "few results" or "no synthesis" notes match reality.

## Rules

- Never tune on the test split.
- Report the methodology version, model name and date with every number.
- Publish failures and examples, not only aggregates.

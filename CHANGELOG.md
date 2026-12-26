# Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org/). Methodology versions
(`METHODOLOGY_VERSION`) are tracked separately because they change what results mean.

## 1.2.0 (2026-12-26)

**Methodology 0.7.0:** the search and the finding rules (`rules-v3`) changed, so results differ from 1.1.0. The ranking
formula is unchanged. No human labels exist yet, and nothing here is a claim about accuracy on everyday health claims.

### Fixed
- **Text was missing from Europe PMC abstracts** (1.0.0 and 1.1.0): everything between a "less than" sign, as in
  "p < 0.05", and the next formatting mark was deleted. 18% of 22,016 abstracts checked were affected. Results could be
  missing from the abstract, from quoted sentences and from what the rules read.
- **Wrong finding labels.** The 28 labels given on the 1.1.0 task set were read one by one by the project's automated
  assistant (not a human evaluation); about 12 looked wrong and one was reversed ("did not floss"). The rules now stay
  silent in those situations: negated exposures, speculation, dose and "or equal" comparisons, advice, purposes,
  disagreement between studies, and point estimates that conflict with the wording.
- When the Crossref retraction check failed, the summary only said that results may be incomplete. It now says that a
  retracted paper may be shown without a flag.
- The summary said only "Network error" when a database's reply could not be read; it now says what that usually means.

### Added
- **Reviewer guide** with a decision table and six invented practice papers.
- **Contribute page:** ten batches of 20 papers, and a progress table with your own and the project's counts.
- **Label report:** how often reviewers agree with EvidenceOS's labels, with reversed and unfounded labels apart, and
  a 95% interval.
- **Live search evaluation** on known papers, with a held-out half, a comparison with 1.1.0 and with BM25.
- **AI test procedure** (`docs/AI_TESTING.md`), with an offline test. No real provider has been tested.
- A note when every record shown is from the last few years, because older landmark studies may be missing.

### Changed
- **Europe PMC search:** reviews and meta-analyses are also searched for on their own, and part of a long claim is dropped
  when little is found. Up to three requests per check instead of one.
- **Limits of free databases:** after a rate-limit reply the site stops asking that database until it is available again,
  and says so with the time.
- **Server version (not deployed):** measured that its short-term abuse limits are lost after about 10 idle seconds. It must
  not be deployed publicly before this is fixed (R5). The public site is not affected.
- **Task set 2.0:** 200 new pairs whose readings the rules' author has not seen. It holds more labelled pairs on purpose
  (47), to measure how often labels are right. References were checked again (100 of 100).

## 1.1.0 (2026-12-26)

**Methodology 0.6.0:** claims are read differently and finding rules are new (`rules-v2`), so results can differ
from 1.0.0. The ranking formula is unchanged.

### Added
- **Everyday health claims set** (`eval/health-claims/`): 50 claims, each with a rationale and two references
  checked against PubMed records, and 200 claim–paper pairs to label. **It contains no labels.**
- **Contribute page** (`annotate.html`): people can label papers on the site. EvidenceOS's own reading is not
  in the file, abstracts load from Europe PMC, reviewers sharing a browser stay separate, and labels are sent
  through a GitHub issue form.
- **Agreement tool:** lists disagreements with reviewers' notes, scores each pair of reviewers, exports a CSV
  with a column for adjudication, and refuses two files from one reviewer.
- **Results page:** filter by finding (agree, disagree, unclear), a progress line per source, placeholders while
  searching, buttons to copy the link and print, and suggestions when nothing is found.
- The static site tries once more after a server error (5xx) from a database.

### Changed
- **Finding rules v2**, developed on the SciFact train split:
  - negation after the cue ("was not observed") and "does not appear to be associated" are null results;
  - "evidence is insufficient" is absence of evidence and never counts as disagreement;
  - an interval around 1 means "no effect" only when it is narrow (0.8 to 1.25); a wide one is inconclusive;
  - changes in the control arm, loss or avoidance of the exposure, reported claims and advice are not findings;
  - long lists of concepts may match in part, if the record names the rest; short ones must match in full;
  - causal claims note when the sentence reports only an association.
- Results: SciFact dev 7 of 8 labels correct (was 3 of 4); HealthVer 5 of 6 (was 3 of 6). **This does not show better
  accuracy:** there are very few labels, and the three earlier wrong-direction errors had been seen before the rules
  that now handle such sentences were written. Ranking is unchanged within noise.
- Everyday phrases stay together ("birth control pills", "heart disease", "weight gain"), and "makes … worse",
  "is linked to a higher risk of" and "helps prevent" are understood.
- "Processed meat" is no longer a synonym of "red meat", "Alzheimer's disease" of "dementia", or "acute coronary
  syndrome" of "heart attack": they are related, not the same.
- AI reading: the prompt separates missing evidence from refutation and association from cause; replies with
  thinking text or stray braces are handled; errors say what went wrong.

### Fixed
- An abstract sentence starting with an ordinary word such as "Participants" was taken for a section heading, and
  the rest of the abstract was ignored.

## Between 1.0.0 and 1.1.0

### Added
- GitHub Actions CI (`.github/workflows/ci.yml`). It runs on free hosted runners, needs no secrets, and
  has read-only permissions.

### Fixed
- Accessibility: wide tables on the evaluation page, and its command block, scrolled horizontally without
  keyboard access (axe `scrollable-region-focusable`). This happened at small widths, and with Linux fonts
  at the default width. It was found by the first CI run. They are now labelled, focusable regions; a new
  test checks every page at 320 px. Evaluation numbers are unchanged.

## 1.0.0 (2026-12-26)

First stable release. **Methodology unchanged (0.5.0):** ranking, matching, finding rules and signals are
exactly as in 0.11.1, so earlier results keep their meaning.

### Added
- **HealthVer evaluation** (`npm run eval:healthver:fetch && npm run eval:healthver`): finding cues on
  1,823 held-out claim–passage pairs of real-world health claims (CC BY 4.0, pinned and checksummed),
  with the same baselines as SciFact and 95% bootstrap intervals over claims. Run once and published
  as measured: the cues labelled 0.3% of pairs.
- **Human annotation workflow** (`eval/annotate/`): task generator from live checks, an offline labelling
  page (EvidenceOS's reading hidden by default; text-only rendering; no network), Cohen's and Fleiss' κ,
  and a comparison against the human majority. No labels are included or invented.
- The evaluation page reports retrieval, finding cues and source quality separately.
- `docs/PRIVACY.md`, a v1.0.0 security review, and browser tests for history navigation, Unicode and
  maximum-length claims, empty and partial results, and keyboard focus.
- Connector tests for 5xx replies and malformed payloads from every source.

### Changed
- SciFact-Open is described as a second held-out test from SciFact's own test-split claims, not an
  independent benchmark.
- The keyword baseline is shared by all evaluations (`eval/baselines.ts`).

### Not included
- MeSH synonym expansion: deferred, because downloading NLM's MeSH files means accepting NLM's terms,
  which is the project owner's decision (DECISIONS D18). The curated synonym list is unchanged.

## 0.11.1 (2026-12-26)

### Added
- Print stylesheet for print-to-PDF: controls hidden, collapsed details opened while printing (and closed
  again afterwards), link targets printed after record titles.

### Fixed
- The overview note and the landing page still described the pre-0.4.0 ranking ("by topical relevance"
  only).

## 0.11.0 (2026-12-26)

### Added
- **Download as Markdown:** the result, with citations (DOI links), quoted finding sentences, signals,
  retraction status, the sources searched and the disclaimer. The file is made in the browser and nothing
  is uploaded. Text from the databases is escaped, and only http(s) links are written.
- **Crossref retraction check** (methodology 0.5.0): one request per check looks up retraction,
  expression-of-concern and correction notices for the shown records' DOIs in Crossref, which includes
  Retraction Watch. Retractions flag the record (disagreements with other databases are shown), concerns
  and corrections get badges, and the details list the notices. Records whose Crossref check found nothing
  are now labelled "checked" rather than just "not flagged". On the server version it has its own daily
  budget (`EVIDENCEOS_BUDGET_CROSSREF`, default 2000). The privacy page says which identifiers go to Crossref.
- **Second held-out ranking test: SciFact-Open** (`npm run eval:open:fetch`, `npm run eval:open`). Its
  claims are SciFact's own test-split claims (so it is not an independent benchmark); the corpus is 500,000 abstracts, searched with a streaming BM25
  that keeps postings for query terms only (unit-tested to match the in-memory index). The results are
  generated onto the Evaluation page.
  - Methodology 0.4.0 is ahead of BM25 on every metric.
  - Recall@10 is significantly better: 0.711 vs 0.678, p = 0.004.
  - nDCG@10 is not: 0.616 vs 0.598, p = 0.11.

### Fixed
- README still described the 0.3.0 ranking result.

## 0.10.0 (2026-12-25)

### Changed (methodology 0.4.0, from the SciFact train split)
- The order blends topical relevance with each database's own search order (reciprocal-rank fusion,
  weight 0.5, constant 60).
- "Possibly related" records keep their place and are labelled inline, no longer in a separate list at the
  end.
- Records with no abstract count 0.9 of their topical score; correction and retraction notices rank after
  retracted papers.

### Measured (SciFact, `docs/EVALUATION.md`)
- Train: nDCG@10 0.863 vs 0.850 for BM25 (p = 0.019).
- Dev (held out): 0.821 vs 0.828. Level with BM25 (p = 0.47), up from 0.784 in 0.3.0; recall@10 0.935 vs
  0.934, up from 0.886.

### Added
- A paired randomization significance test in the evaluation; the ranking wording on the Evaluation page
  is generated from it.

### Fixed
- The evaluation's synthetic records had no source record, so a provider-order signal could not be
  measured.

## 0.9.0: public beta (2026-12-25)

First public release.

### Added
- **Static, serverless build** (`npm run build:site`) for free static hosting. The pipeline runs in the
  visitor's browser against OpenAlex, Europe PMC, Semantic Scholar and Wikipedia. Deployed on GitHub Pages.
- **SciFact evaluation** (`eval/`):
  - finding-cue and ranking tasks, with keyword and majority baselines;
  - train used for development, dev held out;
  - metrics are unit-tested, and the numbers are published only by script (`docs/EVALUATION.md`, the site's
    Evaluation page).
- Pages: landing explanation, evaluation, privacy, terms of use, security, 404.
- A "Report a problem with these results" link that opens a prefilled public GitHub issue form; issue forms
  and a PR template.
- Accessibility test suite (axe-core, WCAG 2.2 A/AA, light and dark); Firefox test projects; a frame guard
  for static hosting.

### Changed (methodology 0.3.0, from the SciFact train split)
- Claim-filler words are ignored, and more causal and passive predicates are recognised.
- Relevance blend changed from 0.75/0.15/0.10 to 0.60/0.10/0.30 (coverage / same sentence / BM25).
- Records missing a key concept are listed last as "possibly related" instead of being hidden. Records with
  no claim concept are still dropped.
- Retracted records and notices are still shown and flagged, but ranked after valid records.

## 0.2.0: research quality (methodology 0.2.0)
- Concept-level claim analysis with a synonym lexicon and a Porter stemmer.
- Rule-based finding cues with verbatim quotes.
- Identifier-based deduplication with provenance.
- Unknown metadata shown as unknown.

## 0.1.x: MVP and abuse protection
- Claim-to-evidence pipeline, quality signals, BYOK AI reading with quote verification.
- Shared abuse protection for the Cloudflare Worker deployment (Turnstile, passes, Durable Object budgets).

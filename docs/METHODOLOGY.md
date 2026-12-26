# Methodology (version 0.7.0)

This document is the contract for what EvidenceOS results mean. Any change to scoring, matching, finding
cues or signals must bump `METHODOLOGY_VERSION` in `src/core/pipeline.ts` and be recorded here.

**Status: evaluated on public benchmarks (SciFact, SciFact-Open, HealthVer), with very few finding labels. Accuracy on
everyday health claims is unknown until people label them.** All numbers, baselines and limits are generated into
`docs/EVALUATION.md`. Live search is measured on known papers in Europe PMC only. Deduplication is
covered by tests only, not by a benchmark.

What changed in 0.7.0 (search and finding rules `rules-v3`; ranking formula unchanged):
- Europe PMC is asked up to three times: the strict query, the same query for reviews only, and a looser one when little
  was found (section 2);
- text after a "less than" sign is no longer lost from Europe PMC abstracts;
- the finding rules at the end of section 5, written after reading the 28 labels given on the 1.1.0 task set.

What changed in 0.6.0 (finding rules `rules-v2`, claim reading; ranking formula unchanged):
- the finding rules in section 5, developed on the SciFact train split, plus one error type known from earlier SciFact
  dev and HealthVer runs (so those sets are no longer clean tests of these rules);
- phrases are kept together before the predicate is looked for, and more everyday predicates are recognised;
- three pairs that were related but not equivalent were removed from the synonym list, and common
  lay and clinical pairs were added by hand.

What changed in 0.5.0 (signals only; ranking unchanged, so the 0.4.0 benchmark numbers still apply):
- the shown records' DOIs are checked in Crossref, which includes Retraction Watch, for retraction,
  expression-of-concern and correction notices (section 3a).

What changed in 0.4.0, chosen on the SciFact train split only:
- the order blends topical relevance with each database's own search order (reciprocal-rank fusion,
  weight 0.5, constant 60);
- "possibly related" records keep their place in that order and are labelled, instead of being forced last;
- records without an abstract count 0.9 of their topical score; notices rank after retracted papers.

What changed in 0.3.0, informed by the SciFact train split only:
- claim-filler words are ignored;
- more causal and passive predicates are recognised;
- relevance blend 0.60 / 0.10 / 0.30;
- records that fail the minimum match are listed last as "possibly related" instead of being dropped;
- retracted records and notices rank after valid records.

What changed from 0.1.0 to 0.2.0: concept-level claim analysis with a curated synonym list and Porter stemming;
direction words removed from search queries; Europe PMC restricted to title and abstract; relevance tiers
with written reasons; rule-based finding cues with verbatim sentences; identifier-based deduplication with
provenance and conflict records; unknown metadata shown as unknown.

## 1. Claim analysis (`src/core/concepts.ts`, `src/core/lexicon.ts`)

1. The claim is validated: 8–500 characters, control characters removed, at least two topical terms.
2. The first **predicate** found gives the claim's direction. Examples: "reduces", "inhibits",
   "causes", "enhances", "improves", "is linked to", "regulates", "is required for", or passive forms such
   as "inhibited by". The full list is in `lexicon.ts`. The predicate gives the claim's **direction**: decrease, increase, benefit, association. A negator up to
   three words before it ("does **not** cause") makes it a **no-effect** claim and records the denied
   direction. Without a predicate the claim has no direction, and only topic matching is done.
3. Words before the predicate are the **exposure**, words after it the **outcome**. Passive voice ("is
   lowered **by** aspirin") swaps them; "link between X and Y" splits at "and".
4. Each side is split into **concepts**:
   - Phrases in the synonym list are found first, using stems ("mobile phones" matches "mobile phone").
   - Population words (children, adults, pregnancy, animal and laboratory terms) become **population**
     concepts.
   - Generic words ("risk", "effect", "people", …) and claim-filler words that name no topic
     ("possess", "involved", "plays a role", "important", "directly", …) are **ignored** and listed as
     ignored.
   - Exposure modifiers ("drinking", "intake", "supplements") are **modifier** concepts with a small weight.
   - A single letter or digit binds to the word before it: "vitamin d", "type 2", "hepatitis b".
5. If fewer than two topical concepts remain, the generic words are put back, so that the search is not
   absurdly broad.
6. The result page shows the reading ("How EvidenceOS read this claim"), so a misreading is visible.

**Synonym list.** About 35 hand-curated groups of exact or near-equivalent wordings (lay term, clinical
term, abbreviation), based on MeSH entry terms. Broader or narrower terms are deliberately excluded:
"cancer" is not a synonym of "liver cancer". One ambiguous abbreviation is kept on purpose: "ASD" (autism
spectrum disorder) also means atrial septal defect. Many autism abstracts use only "ASD", and a record still
needs the claim's other concepts, so a cardiology paper would match only for claims that also name its
exposure. This is a known risk.

**Stemming.** Porter (1980), implemented from the published algorithm, so "vaccine", "vaccines",
"vaccination" and "vaccinated" all match. Known over-stemming cases ("university"/"universe") are accepted.

## 2. Retrieval

On the public site (static build) the visitor's browser sends these queries directly to the databases. The
self-hosted server sends the same queries. The method is identical.

- **Query words:** topical concepts only. Direction words, generic words and modifiers are left out. In
  live tests Europe PMC, which requires every query word, matched 4 records for "coffee drinking reduces
  risk liver cancer" but 41 for "coffee drinking liver cancer". The same pattern held for other claims:
  2 vs 367, and 5 vs 227.
- **Europe PMC:** `TITLE_ABS:(…)`, with each concept's wordings joined by OR and the concepts joined by AND.
  Single words get their Porter stem plus `*` when that stem is at least 5 letters (`vaccin*`), because
  Europe PMC does not stem. Without the restriction, its search matched full text and returned mostly
  off-topic 2026 papers. `TITLE_ABS` was verified empirically: it gave the same hit counts as the
  documented `(TITLE:x OR ABSTRACT:x)` form. A search did not find it on the official syntax page.
- **Europe PMC, three searches.** (1) The strict query above. (2) The same query limited to reviews, systematic reviews
  and meta-analyses. Each reads up to 25 records. (3) Only if these give fewer than 20 records: any 60% of the main
  concepts (at least two, with one from the exposure and one from the outcome). The lists are merged and a record keeps
  its best place. If one search fails, the others are used and the page says so.
- **Why:** of 100 known references for the everyday claims, 38 did not match the strict query and most others were
  below the 15 records that were read, because Europe PMC's order favours recent papers. Measured effect:
  `docs/EVALUATION.md`, "Live search".
- **Known weakness:** many landmark papers are still missed. Results often come from the last few years only (the summary
  then says so), and a review that matches only part of the claim can be listed first.
- **OpenAlex and Semantic Scholar:** the plain keyword query (up to 8 words), up to 15 records each.
- **Wikipedia:** the first three query words. Longer queries returned no pages. Wikipedia is background
  only and never counted as evidence.

## 3. Deduplication (`src/core/dedupe.ts`)

The rules are conservative: a wrong merge hides a paper, while a missed merge only shows it twice. This
follows the multi-field approach of systematic-review deduplicators (ASySD).

1. Records sharing a **DOI, PMID or PMCID** are the same work, unless another identifier of the same kind
   conflicts. Two different DOIs never merge.
2. Without a shared identifier, records merge on an **identical normalised title** (letters and digits,
   accents folded, leading article removed) only if nothing contradicts the match:
   - no conflicting identifier;
   - years within one year of each other, when both are known;
   - the same first-author surname, when both are known ("Martineau AR" matches "Adrian R. Martineau").

   Titles shorter than 4 words ("Editorial") need a matching year **and** first author.
3. Same-title records that fail rule 2 stay separate and point to each other, with the reason, for example
   a preprint and its journal version with different DOIs.
4. **Provenance:** every source record (provider, native id, link) is kept and shown.
5. **Combined fields:**
   - Abstract: the longest one, with the provider that supplied it recorded.
   - Year: the earliest.
   - Retraction: any "retracted" flag wins.
   - Open access: any source reporting a free copy.
   - Citations: the highest count.
   - Preprint status: if the sources disagree, it is shown as unknown.

   Disagreements on year, retraction and preprint status are recorded and shown as "Sources disagree".

## 3a. Editorial notices (`src/connectors/crossref.ts`, `applyEditorialCheck`)

After ranking, the DOIs of the shown records (at most 20; DOIs containing a comma are skipped) are sent to
Crossref in one request (`filter=updates:<doi>,…`).
- **Notice types** are mapped to a closed set:
  - retraction: retraction, withdrawal, removal;
  - concern: expression of concern, partial retraction;
  - correction: correction, erratum, corrigendum.

  Other update types are ignored.
- **Retraction:** a retraction notice marks the record retracted. If OpenAlex or Europe PMC said "not
  retracted", the disagreement is recorded ("Treated as retracted"). The record then moves after valid
  records, keeping the order otherwise.
- **Badges:** "Expression of concern" (caution) and "Corrected" (neutral) are shown unless the record is
  retracted. The record's details list the notices, most serious first, with the notice DOI, date and who
  recorded the link (Retraction Watch or the publisher).
- **What absence means:** a checked record with no notice says "No retraction, concern or correction notice
  in Crossref … (not a guarantee)". Records without a DOI, or when Crossref fails, are labelled unchecked as
  before. Crossref's failure never hides records.

## 4. Relevance (`src/core/relevance.ts`): topical, not agreement

```
coverage  = Σ weight × field / Σ weight
            weight: exposure, outcome, topic 1 · population 0.5 · modifier 0.2
            field:  title 1 · abstract only 0.85 · absent 0
together  = 1 if exposure and outcome (or all matched topic concepts) appear in one sentence or the title
bm25      = Okapi BM25 (k1 = 1.2, b = 0.75) over concept stems, normalised by the candidate maximum
relevance = 0.60 × coverage + 0.10 × together + 0.30 × bm25
```

The weights were 0.75 / 0.15 / 0.10 in 0.2.0. They were changed after measuring candidate blends on the
SciFact train split (`docs/EVALUATION.md`, development history).

- **Minimum match:** with exposure and outcome, at least one concept of each must be found. Otherwise at
  least half of the topic concepts must be found (at least two, when the claim has two).
  - A record that fails this rule is **not hidden**. It is tiered "weak", marked "possibly related" with the
    reason (e.g. "it does not mention the outcome"), and listed after every record that passes. Such records
    only fill places left among the 20 shown.
  - A record matching **no** claim concept at all is dropped.
  - This replaces the 0.34 term-coverage threshold, which let generic overlap rank among real matches (e.g.
    "coffee and Parkinson's disease" for a liver-cancer claim).
- **Tier:**
  - strong: every core concept is found, and they appear together;
  - partial: at least 60% of core concepts are found;
  - weak: anything else that passes the minimum match.
- **Order** (0.4.0):
  1. Valid records first; then retracted papers; then correction or retraction notices (all still shown,
     and flagged).
  2. Within each group, by the blend
     `0.5 × topical + 0.5 × (61 / (60 + best position))`. Here "topical" is the relevance score above,
     multiplied by 0.9 when the record has no abstract, and "best position" is the record's 1-based position
     in the result list of the database that ranked it highest. This is reciprocal-rank fusion (Cormack,
     Clarke and Büttcher, 2009) with the usual constant 60. The databases' own search engines carry
     information the concept rules lack (phrase matching, their own field weighting). The concept score
     adds the claim structure the search engines do not see.
  3. Ties by title.

  Records that fail the minimum match keep their place in this order and are labelled "possibly related
  only" with the reason. In 0.3.0 they were forced after every passing record; on SciFact train that cost
  more relevant abstracts than it protected against.

  **Citation counts are not used.** Measured and rejected on SciFact train: ordering by tier first;
  higher BM25 weights; forcing "possibly related" records last under fusion; softer penalties for them
  (0.5–0.85). The weight was chosen from a flat plateau (nDCG@10 0.861–0.864 for weights 0.4–0.8 and
  constants 20–100). The title-only factor and the notice order are product rules that SciFact cannot
  measure (every SciFact record has an abstract, and none is a notice).
- **What users see:** the tier and written reasons: concepts found in the title, concepts found only in the
  abstract (with the synonym used), concepts not found, whether exposure and outcome appear together, and
  whether the judgement was made from the title only. The number is an ordinal ranking score, not a
  probability, and is never shown as a percentage.
- **Publication year** is not part of relevance. Newer is not more relevant. Year is shown, the overview
  notes the year span, and records older than 15 years get a neutral signal.

## 5. Finding cues (`src/core/findings.ts`): rule-based, not semantic

For each record EvidenceOS looks for a **finding sentence**: a sentence in the title or abstract that states
a result about the claimed exposure and outcome. It then compares the sentence's wording with the claim's
direction. This is keyword matching. **It does not establish entailment and does not understand the
paper.** The output shape (a label plus a rationale sentence) follows SciFact (Wadden et al. 2020). The
labels come from fixed rules, not a model.

**Sentence selection.** A sentence qualifies only if all of the following hold:
- It mentions the exposure and the outcome, with each mention naming the exposure itself:
  - not "vaccine **hesitancy**", "vaccine **safety**" or similar;
  - not a comparator such as "**versus** aspirin", "**plus** aspirin" or "aspirin **alone**".
- It is not in a background, objective or methods section of a structured abstract.
- It is not an aim, a hypothesis, a question, or a report of earlier studies, beliefs, misinformation or a
  named person's claim.
- It is not about stopping or lacking the exposure ("discontinuation", "non-drinkers",
  "under-vaccination", "deficiency"). Such comparisons reverse the meaning and are left unread.
- If it is a title, it states a result with a verb ("reduces", "was not associated"). "X for the
  prevention of Y" is a topic.
- It is at most 600 characters.

**Reading a sentence:**
1. The sentence is split into clauses at contrast words ("but", "however", "whereas", …) and at coordinated
   predicates (", and was …"). Only clauses that name the outcome are read.
2. The cue must lie within 90 characters of both an exposure mention and an outcome mention. Direction
   words placed before the exposure ("**higher** coffee intake") describe the exposure and are skipped.
3. Cues are read in this order:
   - A ratio with a confidence interval (RR, OR, HR, …): upper bound below 1 is a decrease, lower bound
     above 1 is an increase; an interval that includes 1 is null only if it is narrow (see below), otherwise
     inconclusive.
   - A null phrase ("no association", "not associated", "did not reduce", "fails to lower", "no
     significant").
   - Direction words. A negator up to four words before one turns it into null, in a NegEx-style window
     (Chapman et al. 2001). Forms are explicit, so that "ST-segment **elevation**", "P2Y12 **inhibitor**" and
     "**lower** respiratory tract" are not read as directions.
   - Undirected association.
4. An effect on severity, duration or symptoms does not count as an effect on occurrence, unless the claim
   is about severity.
5. Increase and decrease cues together in one clause, or clauses that disagree, are **mixed**: unclear.

**Comparison with the claim:**

| Claim direction | Sentence: decrease | increase | benefit | association | null |
|---|---|---|---|---|---|
| decrease ("reduces") | supports | contradicts | unclear | unclear | contradicts |
| increase ("causes") | contradicts | supports | unclear | unclear | contradicts |
| benefit ("improves") | unclear | unclear | supports | unclear | contradicts |
| association ("linked to") | supports | supports | unclear | supports | contradicts |
| no effect ("does not cause") | unclear, or contradicts if it matches the denied direction | (same) | (same) | unclear | supports |

"Reduces" alone cannot tell whether a change is a benefit, so benefit claims need benefit words.

**The record's label:**
- **supports** or **contradicts**: every directional finding sentence agrees, the record is direct
  evidence, and it is not retracted.
- **unclear** in every other case:
  - no qualifying sentence ("related");
  - sentences pointing different ways;
  - a claim with no direction;
  - a retracted record;
  - a correction or retraction notice;
  - indirect evidence.
- **Indirect** evidence (GRADE indirectness, Guyatt et al. 2011) is never counted as agreeing or
  disagreeing, in either direction. This covers:
  - an animal or laboratory study with no mention of people, when the claim is about people;
  - a claim that names a population (e.g. children) the record does not mention.
- The label always carries the **verbatim sentence**, from where it came (title or abstract, and section),
  the provider that supplied the text, the cue words, a "tentatively worded" flag (may, suggest, …) and the
  reasons. Sentences are substrings of the source text. Nothing is generated or paraphrased.

**Known blind spots:**
- Coreference: "Infections did not differ between groups" after a sentence naming vitamin D is not read.
- Comparisons phrased from the outcome side ("risk was lower among drinkers") are read only when the cue
  follows the exposure.
- Results reported only in tables.
- Non-English abstracts.
- Sarcasm and unusual phrasing.
- Reverse relationships ("parents of autistic children vaccinate less"), which are only partly caught by
  the topic-word and reversal rules.

### Rules added in `rules-v2`

- **Part of a list.** With three or more exposure (or outcome) concepts, a sentence must name at least half of them,
  and the title and abstract together at least 80% of all concepts. With one or two, all must be in the sentence:
  "bladder cancer" says nothing about "prostate cancer". Comparative claims ("more than") always need everything.
- **Absence of evidence.** "Insufficient evidence", "evidence was lacking", "there is no evidence that" and similar
  sentences are quoted, but are always unclear. A study's own "we found no association" is a null finding.
- **Intervals.** A ratio interval that includes 1 is a null result only if it lies within 0.8 to 1.25. A wider one is
  inconclusive, which is unclear.
- **Negation after the cue** ("a reduction was not observed") counts, as does "does not appear to be associated".
- **Not the exposure's effect:** changes in the placebo or control arm; deletion, blocking or avoidance of the exposure
  (unless the claim is about that); changes to the exposure itself.
- **Not findings:** reported claims, controversies, protocols, strategies and advice.
- **Not cues:** "all-cause", "a leading cause of death", "cognitive decline", hyphenated compounds.
- **Notes shown to the reader:** an association does not show cause; a null result can come from a small study.

### Rules added in `rules-v3`

All of them make the rules say less. Each has a regression test in `tests/findings-v3.test.ts`.
- **Not findings:** "might" or "could" statements, purposes ("to reduce …"), advice, disagreement between studies, and
  standing opinion.
- **Negated exposure** ("adults who did not floss") is not the exposure's effect.
- **Comparisons:** "equal to or less than" and dose comparisons are not directions. An outcome used to describe a group of
  people is not a result.
- **Numbers against words:** if a ratio points the other way than the wording, the sentence is mixed, so unclear.
- **Abstracts without headings:** opening sentences count only if they report the study's own result.

Known mistake that remains: a study of light therapy given through glasses is read as being about "blue light glasses".

## 6. Quality signals (`src/core/signals.ts`)

Signals are facts reported by sources, each shown with its basis. None of them is a credibility judgement.
Unknown values are shown as unknown in "Record details".

| Signal / fact | Tone | Basis |
|---|---|---|
| Retracted | warning | OpenAlex `is_retracted`; Europe PMC "Retracted Publication" type |
| Retraction status | fact | "Flagged as retracted", "Not flagged by OpenAlex / Europe PMC (not a guarantee)", or "unknown". A PubMed (MED) record without the retracted type is "not flagged". Semantic Scholar's search reports nothing, so a record only from it shows "unknown". |
| Preprint | caution | OpenAlex `type = preprint`; Europe PMC source `PPR`; arXiv-only Semantic Scholar record |
| Publication status | fact | "Journal publication reported (peer review not verified)" only from OpenAlex host source type `journal` or Europe PMC source MED/PMC; otherwise "unknown". A generic "article" type is **not** taken as journal publication. |
| Notice, not a study | caution | Title "Retraction note:", "Correction:", "Erratum", … or such a publication type. "Retracted: …" marks the paper itself and is not a notice. |
| Study design | positive, neutral or caution | Publication-type metadata. Otherwise title keywords, or animal/laboratory words in the abstract, labelled "may be wrong". "Article" is a document type, so the design is "not reported", not "primary study". |
| Observational study | neutral | Publication type or title words (cohort, case-control, cross-sectional, Mendelian randomisation) |
| Sources disagree | caution | Recorded merge conflicts |
| Published > 15 years ago | neutral | Publication year |
| Cited N× | neutral | Highest source citation count: "attention, not correctness", not used for ranking |
| Open access | neutral | Any source reporting a free copy |
| No abstract | caution | Relevance and findings judged from the title only |

Deliberately **not** included: journal impact factors, publisher or author reputation, and any single
"credibility score".

## 7. Overview notes

The overview:
- counts records by type and counts finding cues ("agree" and "disagree" among direct findings);
- adds plain-language notes:
  - failed or skipped sources;
  - few or no results, with the note that absence is not evidence;
  - retracted records;
  - mostly preprints;
  - no syntheses found;
  - no comparable finding sentences;
  - finding sentences pointing in different directions;
  - how many records are indirect evidence;
  - a claim with no recognisable direction;
  - matching fact-checks.
- always states that ranking is by topical relevance, and whenever cues exist, that they come from keyword
  rules, are not weighted by study size or quality, and are not a verdict.

**It never states that a claim is true or false.**

## 8. Optional AI reading (bring your own key)

For the top 5 records with abstracts, the browser asks the chosen model for `{stance, quote, rationale}`,
with stance ∈ {supports, refutes, mixed, unrelated, insufficient}.

- The abstract is wrapped in delimiters, delimiter sequences inside it are removed, and the system prompt
  marks it as untrusted data.
- **Quote verification:** a directional stance (supports, refutes or mixed) is kept only if the quote is at
  least 20 characters and appears in the abstract after normalising case, whitespace, quotes and dashes.
  Otherwise it is shown as "unverified", with the model's label noted.
- Labels are shown per abstract. They are not aggregated into a verdict. The rule-based cues of §5 work
  without AI.
- **Tested offline only,** against a fake provider. See `docs/AI_TESTING.md`.

## 9. Evaluation

SciFact (Wadden et al. 2020): finding cues on gold-cited abstracts and reranking of a BM25 candidate pool,
with keyword and majority baselines, train for development and dev held out. Protocol, verified numbers and
error analysis are in `docs/EVALUATION.md`, and the harness is in `eval/`. Not yet evaluated:
- live retrieval from OpenAlex and Semantic Scholar;
- deduplication against labelled pairs;
- everyday health claims;
- the optional AI reading.

Treat every label as a reading aid.

## 10. References and the decisions they informed

| Reference | Informed |
|---|---|
| Porter, M. F. (1980). An algorithm for suffix stripping. *Program* 14(3), 130–137. | Stemming (§1) |
| Robertson, S. & Zaragoza, H. (2009). The Probabilistic Relevance Framework: BM25 and Beyond. *Foundations and Trends in IR* 3(4). | BM25 kept only as a minor tie-breaking term; concept coverage dominates (§4) |
| U.S. National Library of Medicine, Medical Subject Headings (MeSH), entry terms (public domain). | Synonym groups (§1) |
| Chapman, W. W. et al. (2001). A simple algorithm for identifying negated findings and diseases in discharge summaries. *J Biomed Inform* 34, 301–310. | Negation trigger window for null findings (§5) |
| Wadden, D. et al. (2020). Fact or Fiction: Verifying Scientific Claims. *EMNLP 2020*, 7534–7550. (SciFact) | Output as label plus rationale sentence, abstract-level labels; SciFact is the benchmark used (§5, §9, docs/EVALUATION.md) |
| Guyatt, G. H. et al. (2011). GRADE guidelines: 8. Rating the quality of evidence: indirectness. *J Clin Epidemiol* 64, 1303–1310. | Direct vs indirect evidence; indirect findings never counted as agreement or disagreement (§5) |
| Hair, K. et al. (2023). The Automated Systematic Search Deduplicator (ASySD). *BMC Biology*. doi:10.1186/s12915-023-01686-z | Multi-field, conservative deduplication with provenance (§3) |
| Hauschke, C. & Nazarovets, S. (2024). (Non-)retracted academic papers in OpenAlex. arXiv:2403.13339 | Retraction flags are not a guarantee: "not flagged", never "not retracted"; any retraction flag wins (§3, §6) |
| Europe PMC REST API and search syntax (europepmc.org/RestfulWebService) | Title/abstract restriction, OR/AND query building (§2) |
| EvidenceOS live audit, 2026-12-25 (`docs/TEST_RESULTS.md`) | Removing direction words from queries; Europe PMC full-text problem; every cue-rule exclusion in §5 |

No code was copied from any of these. The publications describing the open-source tools named above
(ASySD, NegEx, SciFact) were consulted. Their source code was not read or reused.

## Skipped and degraded sources

To protect free API budgets, a source can be skipped for a check. Each skip is shown under "Sources" with
its reason: **"Free daily budget for this source reached"** or **"Paused after the source rate-limited
us"**. A skipped source is not evidence of absence: records it would have returned are simply missing, and
the overview's counts cover only the sources that answered. If no scholarly source is available,
EvidenceOS refuses the check rather than show a misleading, near-empty result.

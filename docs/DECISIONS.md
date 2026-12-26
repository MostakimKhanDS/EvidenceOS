# Decision records

Short records of significant decisions. Add new ones at the bottom; do not rewrite history. Mark a
superseded record as such.

## D1: MVP is a claim-to-evidence checker (2026-12-25, accepted by owner)
A narrow workflow (claim → scholarly evidence + fact-checks + quality signals) instead of a general
"AI research assistant", which would compete head-on with funded closed products.

## D2: No verdicts, no credibility scores (2026-12-25)
Show evidence and factual signals with their basis. Aggregate true/false verdicts and
publisher/author credibility scores are excluded: they are opaque, encode bias and carry legal risk.
Revisit an aggregate stance only after evaluation shows acceptable accuracy.

## D3: AI is optional and bring-your-own-key, browser-side (2026-12-25)
Zero budget means we cannot pay for inference. Keys go from the browser straight to the provider and
never through our server. Directional AI labels need a verbatim quote from the abstract.

## D4: Zero runtime dependencies; TypeScript via Node type stripping (2026-12-25)
Package installs were not yet approved, and fewer dependencies mean a smaller attack surface. Trade-off: no
compiler type-checking (see SECURITY_REVIEW F3). Adding dev-only tooling (typescript, wrangler, Playwright)
is expected and needs approval.

## D5: Web-standard handler, Cloudflare Workers as first host (2026-12-25, tentative)
Free static hosting with unlimited static requests plus a free API tier, without card details. The
handler is host-agnostic, so we can move if free terms change (as OpenAlex's did in Feb 2026).

## D6: Local-first user data (2026-12-25)
History lives in the browser and is off by default. Accounts and sync are deferred until there is demand.

## D7: Crossref not used for search (2026-12-25)
Crossref rarely includes abstracts, which makes relevance scoring weak. It is planned for DOI-level
retraction and update checks instead.

## D8: License: Apache-2.0 (adopted for the 0.9.0 public release under the owner's full-autonomy authorization)

## D9: Dev-only tooling added; runtime stays dependency-free (2026-12-25, approved by owner)
TypeScript (type check only), Wrangler (local Worker runtime), Playwright (browser tests, using the installed
Chrome so no browser download), @types/node. All pinned to exact versions, no global installs. The shipped
code still has zero runtime dependencies.

## D10: Rule-based finding cues before any model (2026-12-25, Stage 5; awaiting owner review)
Each record gets a keyword-rule reading (supports / contradicts / unclear) with the verbatim sentence it
came from. It is computed on the server, without AI or keys, and documented rule by rule in METHODOLOGY §5.
It is consistent with D2: no aggregate verdict, cues are not weighted, and indirect evidence is never
counted. The counts are shown with a "not a verdict" note. Rules were preferred over an NLI model because
they are inspectable, free, run within Workers CPU limits, and fail towards "unclear". The trade-off is
lower recall: many real findings are left unread. Revisit after the SciFact evaluation (ROADMAP Phase 2).

## D11: Conservative deduplication (2026-12-25, Stage 5)
Merge only on shared identifiers, or on identical titles with nothing contradicting them. A same-title pair
with different DOIs (typically a preprint and its journal version) stays separate and is cross-linked.
Rationale: a wrong merge hides a paper and mixes metadata; a missed merge only shows two entries.

## D12: Public beta as a static site on GitHub Pages (2026-12-25)
The browser runs the pipeline and calls the open research APIs directly. Reasons:
- zero cost, and no new account: the owner's existing GitHub account hosts it;
- no server that sees claims;
- no shared API quota to abuse, because each visitor uses their own IP's free allowance.

Trade-offs:
- no fact-check source, because it needs a server key;
- no server-side cache;
- a CSP `<meta>` instead of headers, plus a script frame guard.

The Cloudflare Worker version stays supported for self-hosting. It was not deployed: that would need an
account the owner must create, and `wrangler deploy --temporary` was rejected because it creates an
account on the owner's behalf.

## D13: Evaluation protocol (2026-12-25)
SciFact train is used for development and dev is held out; no rule changes are made after looking at dev.
Numbers are published only by `eval/publish.ts` from committed-code runs. A known dev error (a negation
after the cue) was left unfixed on purpose, to keep dev clean.

## D14: Licence check of what is shipped (2026-12-25)
The repository ships only original code and documentation, under Apache-2.0.
- Runtime third-party content (API records) is fetched by the visitor's browser and attributed.
- SciFact is downloaded by script and never committed.
- Dev tools are not distributed. axe-core's MPL-2.0 applies only to the axe files themselves, which stay
  in `node_modules`.


## D15. Rank fusion with the providers' own order (2026-12-25)

**Decision:** order records by `0.5 × topical + 0.5 × RRF(provider position)`, with k = 60. Records that fail the
minimum match are labelled inline, not forced last.

**Why:**
- On SciFact train, the concept score alone was below BM25. Fusion was above it (nDCG@10 0.863 vs 0.850,
  p = 0.019), and the result was stable across weights 0.4–0.8.
- On held-out dev, fusion is level with BM25 (0.821 vs 0.828, p = 0.47). That is a clear improvement on
  0.3.0 (0.784), but it does not beat BM25.

**Trade-off:** a record missing a key concept can now appear above a full match when a database ranks it
much higher. The inline label and the reason keep this visible.

**Not done:** further tuning against dev. The next step is another held-out test, not more rounds on
SciFact.

## D16. SciFact-Open as a second held-out ranking test; NFCorpus not used (2026-12-26)

SciFact-Open re-uses SciFact's test-split claims (same authoring process), with a 500K-abstract corpus and pooled
judgements. It is held out from development but **not independent** of SciFact's claim distribution.

**Decision:** use SciFact-Open (the SciFact test-split claims, 500K S2ORC abstracts) as a second held-out
ranking test. Its protocol and primary metric were fixed before the run.

**Why not NFCorpus:** its everyday nutrition questions fit EvidenceOS better, but it is "free to use for
academic purposes" only. That does not clearly cover a public open-source product.

**Licence status:** the claims are CC BY 4.0 and the abstracts ODC-By 1.0. The repository adds annotations
with no stated licence, so the data is used only to compute metrics and is never committed or redistributed.

## D17. HealthVer as a held-out test of finding cues on everyday claims (2026-12-26)

HealthVer (Sarrouti et al., 2021) has real-world COVID-19 claims taken from web search snippets, paired
with evidence passages from papers and labelled Supports, Refutes or Neutral by annotators. The authors'
repository states CC BY 4.0. A Hugging Face mirror tags it "cc-by-nc-2.0"; that is not the authors'
statement, and we follow the authors' licence.

**Decision:**
- Use the test split only, once, with the protocol fixed before the run.
- EvidenceOS reads each passage as an abstract.
- Use the same keyword and always-neutral baselines as SciFact.
- Report 95% bootstrap intervals that resample whole claims.

Train and dev are not used, so the result stays usable for a fair comparison after any future rule
change.

**Scope:** stance on given passages only. HealthVer has no corpus, so it says nothing about retrieval.

**Result:** coverage 0.3%. This is published as measured, and the README now says to rely on the records
and quotes, not the cues.

## D18. MeSH synonym expansion deferred (2026-12-26)

**Licence:**
- NLM provides MeSH free of charge.
- Its terms say that downloading the files indicates acceptance. They require:
  - acknowledging NLM;
  - not implying endorsement;
  - stating the MeSH version when redistributing.

**Decision:** accepting those terms is the project owner's decision, so EvidenceOS does not download MeSH,
and no MeSH data or code is shipped. The curated synonym list stays.

**Design if adopted later:**
- Match only on equivalent (EQV) entry terms.
- Keep narrower (NRW) terms for display only.
- Drop terms that are ambiguous across descriptors, very short, or generic.
- Record which expansion matched, and show the MeSH version.
- Measure on SciFact train before adoption, and keep the current list unless the measurement shows a gain.

**Update for 1.1.0:** still deferred. The hand-written list grew by common lay and clinical pairs instead. In a live
comparison on 48 everyday claims this did not show better search (docs/EVALUATION.md); it was kept because it fixes how
claims are read ("birth control pills", "heart disease").

## D19. Everyday health claims set, and who may tune on it (2026-12-26)

- The 50 claims carry a curator's expectation only to balance the set. It is not a label and is never scored.
- Abstracts are not republished. EvidenceOS's readings are kept in a separate file from the public tasks.
- `rules-v2` handles negation after the cue and "no evidence that", error types already seen on SciFact dev and
  HealthVer. Being right on such sentences matters more to users than keeping those sets pristine; the cost is that
  neither is a clean test of the finding rules any more, and the published results say so.
- The rules' authors read live output for these claims before `rules-v2` was final, and corrected only error types that
  also occur in SciFact text. So labels on this set measure the current rules with that caveat; a fully independent
  test needs new claims. Do not tune on the labels when they arrive.

## D20. Search Europe PMC up to three times (2026-12-26)

- **Problem:** well-known reviews were missing. The diagnosis on 100 references showed a search problem, not a ranking or
  merging problem.
- **Decision:** add a reviews-only search and a looser fallback (METHODOLOGY section 2). Chosen on the development half of
  the known reviews and SciFact train; the held-out half was used only for the final comparison.
- **Not done:** the ranking formula stays. BM25 orders the same records as well or slightly better, so a claim of better
  ranking would be unfounded, and changing it on this small set would be tuning.
- **Cost:** more requests to Europe PMC. Quota-limited databases are not asked more often.

## D21. Task set 2.0 replaces 1.0 (2026-12-26)

- The 28 labelled pairs of set 1.0 were read to find mistakes, so that set can no longer test the rules. No human label had
  been sent, so nothing was lost.
- The new pairs exclude all old ones, and nobody has looked at EvidenceOS's readings of them.
- Labelled pairs are over-sampled because precision is the main question. So the share of labels in the set (47 of 200)
  says nothing about how often EvidenceOS gives one.
- Batches of 20 with five whole claims each, always in the same order, so that two busy reviewers overlap early.
- Do not change the finding rules by looking at this set before the labels are in.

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

## D8: License: Apache-2.0 (proposed, pending owner's final review)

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

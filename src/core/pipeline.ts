import { buildQuery } from './claim.ts';
import { analyzeClaim, type ClaimAnalysis } from './concepts.ts';
import { dedupe } from './dedupe.ts';
import { assessFinding } from './findings.ts';
import { buildOverview } from './overview.ts';
import { scoreRecords, type Scored } from './relevance.ts';
import { computeSignals, inferDesign, isNotice, metadataFacts } from './signals.ts';
import type {
  ClaimSummary,
  CheckResult,
  Connector,
  ConnectorContext,
  ContextItem,
  EvidenceItem,
  FactCheckItem,
  RankedEvidence,
  SourceStatus,
} from './types.ts';

export const METHODOLOGY_VERSION = '0.3.0';
export const PER_SOURCE_LIMIT = 15;
export const MAX_EVIDENCE = 20;

export interface PipelineDeps {
  evidence: Connector<EvidenceItem>[];
  factChecks: Connector<FactCheckItem>[];
  context: Connector<ContextItem>[];
  ctx: ConnectorContext;
  now?: () => Date;
}

async function runConnector<T>(c: Connector<T>, q: Parameters<Connector<T>['search']>[0], ctx: ConnectorContext): Promise<{ items: T[]; status: SourceStatus }> {
  const skip = c.skipReason?.(ctx) ?? null;
  if (skip) return { items: [], status: { source: c.id, ok: false, count: 0, ms: 0, skipped: skip } };
  const t0 = Date.now();
  try {
    const items = await c.search(q, ctx);
    return { items, status: { source: c.id, ok: true, count: items.length, ms: Date.now() - t0 } };
  } catch (err) {
    // Error messages are generic on purpose: no URLs, keys or stack traces leak to clients.
    const msg = err instanceof Error && err.name === 'HttpError' ? err.message : 'Source unavailable';
    return { items: [], status: { source: c.id, ok: false, count: 0, ms: Date.now() - t0, error: msg } };
  }
}


/** Records that state a finding about the relationship come first, whichever way it points. */
const DIRECTNESS_ORDER = { direct: 0, indirect: 1, related: 2 } as const;

/**
 * Merges, scores and annotates candidate records. Ranking: records that pass the
 * minimum-match rule first; retracted records and notices after the other passing
 * records (still shown and flagged); then records with a finding sentence about the
 * relationship (stance-neutral: either direction ranks alike); then relevance score.
 * Records with no claim concept at all are dropped. Records that fail it are kept only to fill the remaining
 * places, labelled "possibly related". Citation counts are deliberately not used.
 * The order was chosen on the SciFact train split (eval/README.md).
 * `claim` may be a claim string or an existing analysis.
 */
export function rankEvidence(items: EvidenceItem[], claim: string | ClaimAnalysis, currentYear: number): RankedEvidence[] {
  const analysis = typeof claim === 'string' ? analyzeClaim(claim) : claim;
  const merged = dedupe(items);
  const scores = scoreRecords(analysis, merged);
  const byScore = (a: { e: EvidenceItem; s: Scored }, b: { e: EvidenceItem; s: Scored }) => b.s.relevance - a.s.relevance || a.e.title.localeCompare(b.e.title);
  const candidates = merged.map((e, i) => ({ e, s: scores[i] })).filter(({ s }) => s.related);
  const passing = candidates.filter(({ s }) => s.keep);
  // Records that fail the minimum match only fill the places left; read findings only for those shown.
  const filler = candidates.filter(({ s }) => !s.keep).sort(byScore).slice(0, Math.max(0, MAX_EVIDENCE - passing.length));
  const annotate = ({ e, s }: { e: EvidenceItem; s: Scored }): RankedEvidence => {
    const { design, basis } = inferDesign(e);
    return {
      ...e,
      relevance: s.relevance,
      termCoverage: s.coverage,
      match: s.match,
      finding: assessFinding(analysis, { ...e, isNotice: isNotice(e) }),
      design,
      designBasis: basis,
      signals: computeSignals(e, design, basis, currentYear),
      facts: metadataFacts(e),
    };
  };
  // Retracted papers and correction/retraction notices stay visible and flagged, but after valid records.
  const withdrawn = (e: RankedEvidence) => (e.isRetracted === true || isNotice(e) ? 1 : 0);
  const order = (a: RankedEvidence, b: RankedEvidence) =>
    withdrawn(a) - withdrawn(b) ||
    DIRECTNESS_ORDER[a.finding.directness] - DIRECTNESS_ORDER[b.finding.directness] || b.relevance - a.relevance || a.title.localeCompare(b.title);
  return [...passing.map(annotate).sort(order), ...filler.map(annotate)].slice(0, MAX_EVIDENCE);
}

export function summarizeClaim(a: ClaimAnalysis): ClaimSummary {
  return {
    direction: a.direction,
    predicate: a.predicate,
    concepts: a.concepts.map((c) => ({ label: c.label, role: c.role, synonyms: c.wordings.filter((w) => w !== c.label) })),
    ignored: a.ignored,
    populations: a.populations,
  };
}

/** Runs one claim check. `claim` must already be validated. */
export async function runCheck(claim: string, deps: PipelineDeps): Promise<CheckResult> {
  const now = deps.now?.() ?? new Date();
  const { query, terms, analysis, concepts } = buildQuery(claim);
  const q = { claim, query, terms, concepts, limit: PER_SOURCE_LIMIT };

  const [ev, fc, cx] = await Promise.all([
    Promise.all(deps.evidence.map((c) => runConnector(c, q, deps.ctx))),
    Promise.all(deps.factChecks.map((c) => runConnector(c, q, deps.ctx))),
    Promise.all(deps.context.map((c) => runConnector(c, q, deps.ctx))),
  ]);

  const evidence = rankEvidence(ev.flatMap((r) => r.items), analysis, now.getUTCFullYear());
  const factChecks = fc.flatMap((r) => r.items).slice(0, 10);
  const context = cx.flatMap((r) => r.items).slice(0, 3);
  const sources = [...ev, ...fc, ...cx].map((r) => r.status);

  const claimAnalysis = summarizeClaim(analysis);
  return {
    claim,
    query,
    terms,
    claimAnalysis,
    evidence,
    factChecks,
    context,
    sources,
    overview: buildOverview(evidence, factChecks, sources, claimAnalysis),
    generatedAt: now.toISOString(),
    methodologyVersion: METHODOLOGY_VERSION,
  };
}

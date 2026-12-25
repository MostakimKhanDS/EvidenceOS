import { buildQuery } from './claim.ts';
import { dedupe } from './dedupe.ts';
import { buildOverview } from './overview.ts';
import { scoreAll } from './relevance.ts';
import { computeSignals, inferDesign } from './signals.ts';
import { docTerms } from './text.ts';
import type {
  CheckResult,
  Connector,
  ConnectorContext,
  ContextItem,
  EvidenceItem,
  FactCheckItem,
  RankedEvidence,
  SourceStatus,
} from './types.ts';

export const METHODOLOGY_VERSION = '0.1.0';
export const PER_SOURCE_LIMIT = 15;
export const MAX_EVIDENCE = 20;
/** Records covering fewer than this share of claim terms are dropped. */
export const MIN_COVERAGE = 0.34;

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

export function rankEvidence(items: EvidenceItem[], terms: string[], currentYear: number): RankedEvidence[] {
  const merged = dedupe(items);
  // Title counted twice: titles are short and highly informative.
  const docs = merged.map((e) => [...docTerms(e.title), ...docTerms(e.title), ...docTerms(e.abstract ?? '')]);
  const scores = scoreAll(terms, docs);
  return merged
    .map((e, i): RankedEvidence => {
      const { design, basis } = inferDesign(e);
      return {
        ...e,
        relevance: scores[i].relevance,
        termCoverage: scores[i].coverage,
        design,
        designBasis: basis,
        signals: computeSignals(e, design, basis, currentYear),
      };
    })
    .filter((e) => e.termCoverage >= MIN_COVERAGE)
    .sort((a, b) => b.relevance - a.relevance || (b.citationCount ?? 0) - (a.citationCount ?? 0))
    .slice(0, MAX_EVIDENCE);
}

/** Runs one claim check. `claim` must already be validated. */
export async function runCheck(claim: string, deps: PipelineDeps): Promise<CheckResult> {
  const now = deps.now?.() ?? new Date();
  const { query, terms } = buildQuery(claim);
  const q = { claim, query, terms, limit: PER_SOURCE_LIMIT };

  const [ev, fc, cx] = await Promise.all([
    Promise.all(deps.evidence.map((c) => runConnector(c, q, deps.ctx))),
    Promise.all(deps.factChecks.map((c) => runConnector(c, q, deps.ctx))),
    Promise.all(deps.context.map((c) => runConnector(c, q, deps.ctx))),
  ]);

  const evidence = rankEvidence(ev.flatMap((r) => r.items), terms, now.getUTCFullYear());
  const factChecks = fc.flatMap((r) => r.items).slice(0, 10);
  const context = cx.flatMap((r) => r.items).slice(0, 3);
  const sources = [...ev, ...fc, ...cx].map((r) => r.status);

  return {
    claim,
    query,
    terms,
    evidence,
    factChecks,
    context,
    sources,
    overview: buildOverview(evidence, factChecks, sources),
    generatedAt: now.toISOString(),
    methodologyVersion: METHODOLOGY_VERSION,
  };
}

import { buildQuery } from './claim.js';
import { askableDois, lookupEditorialNotices } from '../connectors/crossref.js';
import { analyzeClaim,                    } from './concepts.js';
import { dedupe, normalizeDoi } from './dedupe.js';
import { assessFinding } from './findings.js';
import { buildOverview } from './overview.js';
import { scoreRecords } from './relevance.js';
import { computeSignals, inferDesign, isNotice, metadataFacts } from './signals.js';
             
               
              
            
                   
              
                  
               
                
                 
               
                    

export const METHODOLOGY_VERSION = '0.7.0';
export const PER_SOURCE_LIMIT = 15;
export const MAX_EVIDENCE = 20;

                               
                                      
                                         
                                    
                        
                   
                                                                                                       
                           
                                                                                               
                                            
 

/**
 * Adds Crossref editorial notices to the shown records. A retraction notice marks the record retracted
 * (a disagreement with a database that said "not retracted" is recorded as a conflict); signals and facts
 * are recomputed, and newly retracted records move after the valid ones, keeping the order otherwise.
 * On failure the records are returned unchanged, with the failure in the status line.
 */
export async function applyEditorialCheck(evidence                  , ctx                  , currentYear        )                                                                {
  const dois = askableDois(evidence.map((e) => e.doi));
  if (!dois.length) return { evidence, status: { source: 'crossref', ok: false, count: 0, ms: 0, skipped: 'no DOIs to check' } };
  const t0 = Date.now();
  let found                                ;
  try {
    found = await lookupEditorialNotices(dois, ctx);
  } catch (err) {
    const msg = err instanceof Error && err.name === 'HttpError' ? err.message : 'Source unavailable';
    return { evidence, status: { source: 'crossref', ok: false, count: 0, ms: Date.now() - t0, error: msg } };
  }
  const updated = evidence.map((e) => {
    const doi = normalizeDoi(e.doi);
    const notices = doi ? found.get(doi) : undefined;
    if (!notices) return e;
    const retracted = notices.some((n) => n.kind === 'retraction');
    const conflicts = [...e.conflicts];
    if (retracted && e.isRetracted === false) {
      conflicts.push({
        field: 'retraction',
        values: [...e.foundIn.filter((f) => f === 'openalex' || f === 'europepmc').map((f) => ({ source: f, value: 'not flagged' })), { source: 'crossref'         , value: 'retraction notice' }],
        resolution: 'Treated as retracted.',
      });
    }
    const next                 = { ...e, editorialNotices: notices, isRetracted: retracted ? true : e.isRetracted, conflicts };
    next.signals = computeSignals(next, next.design, next.designBasis, currentYear);
    next.facts = metadataFacts(next);
    return next;
  });
  const group = (e                ) => (isNotice(e) ? 2 : e.isRetracted === true ? 1 : 0);
  const ordered = updated.map((e, i) => ({ e, i })).sort((a, b) => group(a.e) - group(b.e) || a.i - b.i).map((x) => x.e);
  return { evidence: ordered, status: { source: 'crossref', ok: true, count: dois.length, ms: Date.now() - t0 } };
}

async function runConnector   (c              , q                                       , ctx                  )                                                {
  const skip = c.skipReason?.(ctx) ?? null;
  if (skip) return { items: [], status: { source: c.id, ok: false, count: 0, ms: 0, skipped: skip } };
  const t0 = Date.now();
  try {
    const found = await c.search(q, ctx);
    const { items, note } = Array.isArray(found) ? { items: found, note: undefined } : found;
    return { items, status: { source: c.id, ok: true, count: items.length, ms: Date.now() - t0, ...(note ? { note } : {}) } };
  } catch (err) {
    // Error messages are generic on purpose: no URLs, keys or stack traces leak to clients.
    const msg = err instanceof Error && err.name === 'HttpError' ? err.message : 'Source unavailable';
    return { items: [], status: { source: c.id, ok: false, count: 0, ms: Date.now() - t0, error: msg } };
  }
}


/** Weight of the providers' own search order in the final order (reciprocal-rank fusion); chosen on SciFact train. */
export const W_PROVIDER = 0.5;
/** Reciprocal-rank-fusion constant (the usual default, Cormack et al. 2009). */
export const RRF_K = 60;

/**
 * Multiplier on the topical score of a record with no abstract: its match rests on the title
 * alone and no finding can be read from it. A product rule; SciFact cannot measure it (every
 * SciFact record has an abstract).
 */
export const TITLE_ONLY_FACTOR = 0.9;

/** Records each provider's position in its own result list, so the order can use the provider's search ranking. A connector that runs several searches sets the positions itself. */
export function withProviderRank(items                )                 {
  return items.map((e, i) => ({ ...e, sourceRecords: e.sourceRecords.map((r) => ({ ...r, rank: r.rank ?? i + 1 })) }));
}

/** 1 for a provider's first result, falling slowly with position; the best position among the providers counts. 0 when unknown. */
export function providerSignal(e              )         {
  const ranks = e.sourceRecords.map((r) => r.rank).filter((r)              => typeof r === 'number' && r >= 1);
  return ranks.length ? (RRF_K + 1) / (RRF_K + Math.min(...ranks)) : 0;
}

/**
 * Merges, scores and annotates candidate records. Order: retracted papers, then correction
 * and retraction notices, after valid records (still shown and flagged); then a blend of the topical relevance
 * score (scaled by TITLE_ONLY_FACTOR when there is no abstract) and the providers' own search order (reciprocal-rank fusion, weight W_PROVIDER).
 * Records with no claim concept at all are dropped. Records that fail the minimum-match
 * rule stay in place in that order and are labelled "possibly related". Citation counts
 * are deliberately not used. The order was chosen on the SciFact train split (eval/README.md).
 * `claim` may be a claim string or an existing analysis.
 */
export function rankEvidence(items                , claim                        , currentYear        )                   {
  const analysis = typeof claim === 'string' ? analyzeClaim(claim) : claim;
  const merged = dedupe(items);
  const scores = scoreRecords(analysis, merged);
  // Valid records, then retracted papers (the evidence itself, flagged), then correction or retraction notices.
  const withdrawn = (e              ) => (isNotice(e) ? 2 : e.isRetracted === true ? 1 : 0);
  const topical = (e              , relevance        ) => relevance * (e.abstract ? 1 : TITLE_ONLY_FACTOR);
  const candidates = merged
    .map((e, i) => ({ e, s: scores[i], order: (1 - W_PROVIDER) * topical(e, scores[i].relevance) + W_PROVIDER * providerSignal(e) }))
    .filter(({ s }) => s.related)
    .sort((a, b) => withdrawn(a.e) - withdrawn(b.e) || b.order - a.order || a.e.title.localeCompare(b.e.title))
    .slice(0, MAX_EVIDENCE);
  // Findings are read only for the records shown.
  return candidates.map(({ e, s })                 => {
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
  });
}

export function summarizeClaim(a               )               {
  return {
    direction: a.direction,
    predicate: a.predicate,
    concepts: a.concepts.map((c) => ({ label: c.label, role: c.role, synonyms: c.wordings.filter((w) => w !== c.label) })),
    ignored: a.ignored,
    populations: a.populations,
  };
}

/** Runs one claim check. `claim` must already be validated. */
export async function runCheck(claim        , deps              )                       {
  const now = deps.now?.() ?? new Date();
  const { query, terms, analysis, concepts } = buildQuery(claim);
  const q = { claim, query, terms, concepts, limit: PER_SOURCE_LIMIT };

  const report =                                     (r   )    => {
    try { deps.onSource?.(r.status); } catch { /* progress is cosmetic */ }
    return r;
  };
  const [ev, fc, cx] = await Promise.all([
    Promise.all(deps.evidence.map((c) => runConnector(c, q, deps.ctx).then(report))),
    Promise.all(deps.factChecks.map((c) => runConnector(c, q, deps.ctx).then(report))),
    Promise.all(deps.context.map((c) => runConnector(c, q, deps.ctx).then(report))),
  ]);

  let evidence = rankEvidence(ev.flatMap((r) => withProviderRank(r.items)), analysis, now.getUTCFullYear());
  const factChecks = fc.flatMap((r) => r.items).slice(0, 10);
  const context = cx.flatMap((r) => r.items).slice(0, 3);
  const sources = [...ev, ...fc, ...cx].map((r) => r.status);
  if (deps.editorialCheck && evidence.length) {
    const checked = await applyEditorialCheck(evidence, deps.ctx, now.getUTCFullYear());
    evidence = checked.evidence;
    sources.push(report(checked).status);
  }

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


//# sourceURL=core/pipeline.ts
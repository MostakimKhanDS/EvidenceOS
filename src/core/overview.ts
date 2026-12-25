import type { EvidenceOverview, FactCheckItem, RankedEvidence, SourceStatus } from './types.ts';

/** Describes the evidence base honestly. It never states a verdict. */
export function buildOverview(evidence: RankedEvidence[], factChecks: FactCheckItem[], sources: SourceStatus[]): EvidenceOverview {
  const years = evidence.map((e) => e.year).filter((y): y is number => y !== null);
  const o: EvidenceOverview = {
    total: evidence.length,
    retracted: evidence.filter((e) => e.isRetracted).length,
    preprints: evidence.filter((e) => e.isPreprint).length,
    synthesis: evidence.filter((e) => e.design === 'meta-analysis' || e.design === 'systematic-review').length,
    trials: evidence.filter((e) => e.design === 'rct' || e.design === 'clinical-trial').length,
    withAbstract: evidence.filter((e) => e.abstract).length,
    oldestYear: years.length ? Math.min(...years) : null,
    newestYear: years.length ? Math.max(...years) : null,
    notes: [],
  };

  const failed = sources.filter((s) => !s.ok && !s.skipped);
  if (failed.length) o.notes.push(`Some sources did not respond (${failed.map((s) => s.source).join(', ')}). Results may be incomplete.`);
  if (o.total === 0) o.notes.push('No relevant scholarly records were found. Absence of results is not evidence that the claim is false.');
  else if (o.total < 3) o.notes.push('Very few relevant records were found. Treat any conclusion as tentative.');
  if (o.retracted) o.notes.push(`${o.retracted} retracted record(s) are included and flagged. Do not rely on them.`);
  if (o.total > 0 && o.preprints / o.total > 0.5) o.notes.push('Most records are preprints that have not been peer reviewed.');
  if (o.total >= 3 && o.synthesis === 0) o.notes.push('No systematic reviews or meta-analyses were found among the results.');
  if (factChecks.length) o.notes.push(`${factChecks.length} published fact-check(s) match this claim. Read them alongside the research.`);
  o.notes.push('Results are ranked by topical relevance, not by whether they support the claim.');
  return o;
}

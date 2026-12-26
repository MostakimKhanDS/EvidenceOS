                                                                                                              

/** A list this narrow in years gets a note. */
const RECENT_SPAN_YEARS = 3;
const SOURCE_LABEL                         = { openalex: 'OpenAlex', europepmc: 'Europe PMC', semanticscholar: 'Semantic Scholar', wikipedia: 'Wikipedia', factcheck: 'Google Fact Check Tools', crossref: 'Crossref' };

/** Describes the evidence base honestly. It never states a verdict. */
export function buildOverview(evidence                  , factChecks                 , sources                , claim               )                   {
  const direct = evidence.filter((e) => e.finding.directness === 'direct');
  const years = evidence.map((e) => e.year).filter((y)              => y !== null);
  const o                   = {
    total: evidence.length,
    retracted: evidence.filter((e) => e.isRetracted).length,
    preprints: evidence.filter((e) => e.isPreprint).length,
    synthesis: evidence.filter((e) => e.design === 'meta-analysis' || e.design === 'systematic-review').length,
    trials: evidence.filter((e) => e.design === 'rct' || e.design === 'clinical-trial').length,
    withAbstract: evidence.filter((e) => e.abstract).length,
    possiblyRelated: evidence.filter((e) => e.match.meetsMinimum === false).length,
    findings: {
      supports: direct.filter((e) => e.finding.stance === 'supports').length,
      contradicts: direct.filter((e) => e.finding.stance === 'contradicts').length,
      unclear: evidence.filter((e) => e.finding.stance === 'unclear').length,
      direct: direct.length,
      indirect: evidence.filter((e) => e.finding.directness === 'indirect').length,
    },
    oldestYear: years.length ? Math.min(...years) : null,
    newestYear: years.length ? Math.max(...years) : null,
    notes: [],
  };

  const failed = sources.filter((s) => !s.ok && !s.skipped && s.source !== 'crossref');
  const unchecked = sources.find((s) => s.source === 'crossref' && !s.ok && !s.skipped);
  // Europe PMC's order favours recent papers, so on busy topics older landmark studies can be missing entirely.
  if (o.total >= 10 && o.oldestYear !== null && o.newestYear !== null && o.newestYear - o.oldestYear <= RECENT_SPAN_YEARS) {
    o.notes.push(`Every record shown is from ${o.oldestYear === o.newestYear ? o.oldestYear : `${o.oldestYear} to ${o.newestYear}`}. Older, well-known studies may exist that this search did not show.`);
  }
  if (failed.length) o.notes.push(`Not searched: ${failed.map((s) => `${SOURCE_LABEL[s.source] ?? s.source} (${s.error ?? 'no answer'})`).join('; ')}. Results may be incomplete.`);
  // Not a gap in the search but in safety information, so it gets its own sentence.
  if (unchecked && o.total > 0) o.notes.push(`The retraction check in Crossref did not finish (${unchecked.error ?? 'no answer'}). A retracted paper may be shown without a flag. Try again later, or check the papers you rely on.`);
  if (o.total === 0) o.notes.push('No relevant scholarly records were found. Absence of results is not evidence that the claim is false.');
  else if (o.total < 3) o.notes.push('Very few relevant records were found. Treat any conclusion as tentative.');
  if (o.total > 0 && o.possiblyRelated === o.total) {
    o.notes.push('No record mentions all the key concepts of the claim. The records shown are only possibly related.');
  } else if (o.possiblyRelated > 0) {
    o.notes.push(`${o.possiblyRelated} record(s) miss key concepts of the claim and are labelled "possibly related only".`);
  }
  if (o.retracted) o.notes.push(`${o.retracted} retracted record(s) are included and flagged. Do not rely on them.`);
  if (o.total > 0 && o.preprints / o.total > 0.5) o.notes.push('Most records are preprints that have not been peer reviewed.');
  if (o.total >= 3 && o.synthesis === 0) o.notes.push('No systematic reviews or meta-analyses were found among the results.');
  const f = o.findings;
  if (claim && claim.direction === null && o.total > 0) {
    o.notes.push('The claim has no recognisable direction (such as "reduces" or "causes"), so records were matched by topic only and no finding cues were read.');
  } else if (o.total > 0) {
    if (f.supports + f.contradicts === 0) o.notes.push('No record has a finding sentence that these rules could compare with the claim. Read the abstracts directly.');
    else if (f.supports > 0 && f.contradicts > 0) o.notes.push('Finding sentences point in different directions. Compare the study designs and populations before drawing a conclusion.');
    if (f.supports + f.contradicts > 0) {
      o.notes.push('Finding cues come from keyword rules applied to single sentences. They are not weighted by study size or quality, can be wrong, and are not a verdict.');
    }
    if (f.indirect > 0) o.notes.push(`${f.indirect} record(s) are indirect evidence (animal or laboratory studies, or a different population) and are not counted as agreeing or disagreeing.`);
  }
  if (factChecks.length) o.notes.push(`${factChecks.length} published fact-check(s) match this claim. Read them alongside the research.`);
  o.notes.push("Results are ordered by topical relevance and the databases' own search order, not by whether they support the claim.");
  return o;
}


//# sourceURL=core/overview.ts
// Deterministic quality signals. No AI, no venue or publisher "credibility"
// scores: only facts reported by the sources, each with its basis stated.
// Missing metadata is reported as unknown, never guessed.

import { mentionsHumans, populationsIn } from './concepts.js';
                                                                                     

const DESIGN_LABELS                              = {
  'meta-analysis': 'Meta-analysis',
  'systematic-review': 'Systematic review',
  rct: 'Randomised controlled trial',
  'clinical-trial': 'Clinical trial',
  review: 'Review article',
  'case-report': 'Case report',
  observational: 'Observational study',
  'animal-or-lab': 'Animal or laboratory study',
  'primary-study': 'Primary study',
  unknown: 'Study type not reported',
};

export const SOURCE_NAMES                           = {
  openalex: 'OpenAlex',
  europepmc: 'Europe PMC',
  semanticscholar: 'Semantic Scholar',
  wikipedia: 'Wikipedia',
  factcheck: 'Google Fact Check Tools',
  crossref: 'Crossref',
};

export function designLabel(d             )         {
  return DESIGN_LABELS[d];
}

// Ordered from most to least specific; first match wins.
const TYPE_RULES                               = [
  [/meta-?analysis/, 'meta-analysis'],
  [/systematic[- ]?review/, 'systematic-review'],
  [/randomi[sz]ed controlled trial/, 'rct'],
  [/clinical ?trial/, 'clinical-trial'],
  [/case reports?|casereport/, 'case-report'],
  [/observational study/, 'observational'],
  [/^review$/, 'review'],
];

const TITLE_RULES                               = [
  [/meta-?analy/i, 'meta-analysis'],
  [/systematic review/i, 'systematic-review'],
  [/randomi[sz]ed\b.*\btrial/i, 'rct'],
  [/\bcase report\b/i, 'case-report'],
  [/\b(cohort|case-control|case control|cross-sectional|mendelian randomi[sz]ation)\b/i, 'observational'],
];

/** Titles of notices about another paper, not studies. */
// "Retracted: <title>" is how journals mark the retracted paper itself, so it is NOT a notice.
const NOTICE_TITLE = /^\s*(retraction( note| notice)?|notice of retraction|correction|corrigendum|erratum|expression of concern)\b\s*[:.-]/i;
const NOTICE_TYPES = /^(retraction of publication|published erratum|erratum|correction|expression of concern|retraction)$/;

                                                                                               

/** Sources whose metadata can say whether a record is retracted. Semantic Scholar's search does not. */
const RETRACTION_SOURCES             = ['openalex', 'europepmc'];

export function isAnimalOrLabOnly(item                                            )          {
  const text = `${item.title} ${item.abstract ?? ''}`;
  const pops = populationsIn(text);
  if (!pops.has('animals') && !pops.has('laboratory')) return false;
  return !mentionsHumans(text);
}

export function isNotice(item              )          {
  return NOTICE_TITLE.test(item.title) || item.publicationTypes.some((t) => NOTICE_TYPES.test(t));
}

export function inferDesign(item              )                                              {
  for (const [re, design] of TYPE_RULES) {
    if (item.publicationTypes.some((t) => re.test(t))) return { design, basis: 'publication-type' };
  }
  for (const [re, design] of TITLE_RULES) {
    if (re.test(item.title)) return { design, basis: 'title-keywords' };
  }
  if (isAnimalOrLabOnly(item)) return { design: 'animal-or-lab', basis: 'abstract-keywords' };
  // A generic "article" type is a document type, not a study design: report it as unknown.
  return { design: 'unknown', basis: 'none' };
}

function names(sources            )         {
  return sources.map((s) => SOURCE_NAMES[s]).join(', ');
}

export function computeSignals(item              , design             , designBasis             , currentYear        )                  {
  const s                  = [];
  const sources = names(item.foundIn);

  const notices = item.editorialNotices ?? [];
  const retractions = notices.filter((n) => n.kind === 'retraction');
  if (item.isRetracted) {
    const flaggers = item.foundIn.filter((x) => RETRACTION_SOURCES.includes(x));
    const basis = [
      flaggers.length ? `Retraction flag from ${names(flaggers)}` : null,
      retractions.length ? `${retractions[0].label} notice ${retractions[0].noticeDoi} (Crossref, recorded by ${retractions[0].via})` : null,
    ].filter(Boolean).join('; ');
    s.push({
      key: 'retracted',
      label: 'Retracted',
      tone: 'warning',
      detail: 'A source reports this work as retracted. Do not rely on its findings.',
      basis: basis || 'Retraction flag from a source',
    });
  }
  const concern = notices.find((n) => n.kind === 'concern');
  if (concern && !item.isRetracted) {
    s.push({
      key: 'concern',
      label: concern.label,
      tone: 'caution',
      detail: 'The journal or a database has published a notice questioning this work. Read the notice before relying on it.',
      basis: `Notice ${concern.noticeDoi} (Crossref, recorded by ${concern.via})`,
    });
  }
  const correction = notices.find((n) => n.kind === 'correction');
  if (correction && !item.isRetracted) {
    s.push({
      key: 'corrected',
      label: 'Corrected',
      tone: 'neutral',
      detail: 'A correction to this work has been published. Check whether it affects the result you are reading.',
      basis: `Notice ${correction.noticeDoi} (Crossref, recorded by ${correction.via})`,
    });
  }
  if (isNotice(item)) {
    s.push({
      key: 'notice',
      label: 'Notice, not a study',
      tone: 'caution',
      detail: 'A correction, retraction or concern notice about another paper.',
      basis: 'Title or publication type',
    });
  }
  if (item.isPreprint) {
    s.push({
      key: 'preprint',
      label: 'Preprint',
      tone: 'caution',
      detail: 'Not yet peer reviewed. Findings may change.',
      basis: `Publication type reported by ${sources}`,
    });
  }
  if (design !== 'unknown' && design !== 'primary-study') {
    const tone = design === 'case-report' || design === 'animal-or-lab' ? 'caution' : design === 'review' || design === 'observational' ? 'neutral' : 'positive';
    const detail                         = {
      'case-report': 'Describes individual cases. Useful as a signal, weak as general evidence.',
      review: 'Summarises other work; check whether it is systematic.',
      'meta-analysis': 'Synthesises multiple studies. Usually stronger than a single study, if well conducted.',
      'systematic-review': 'Synthesises multiple studies. Usually stronger than a single study, if well conducted.',
      observational: 'Shows associations; on its own it cannot establish cause and effect.',
      'animal-or-lab': 'Animal or laboratory evidence is indirect evidence for effects in people.',
    };
    s.push({
      key: `design:${design}`,
      label: designLabel(design),
      tone,
      detail: detail[design] ?? 'Experimental design. Usually stronger than observational studies, if well conducted.',
      basis:
        designBasis === 'title-keywords'
          ? 'Inferred from title keywords (may be wrong)'
          : designBasis === 'abstract-keywords'
            ? 'Inferred from animal or laboratory words in the abstract, with no mention of people (may be wrong)'
            : `Publication type reported by ${sources}`,
    });
  }
  if (item.conflicts.length) {
    s.push({
      key: 'conflict',
      label: 'Sources disagree',
      tone: 'caution',
      detail: item.conflicts.map((c) => `${c.field}: ${c.values.map((v) => `${v.value} (${SOURCE_NAMES[v.source]})`).join(' vs ')}. ${c.resolution}`).join(' '),
      basis: 'Metadata from the merged source records',
    });
  }
  if (item.year !== null && currentYear - item.year > 15) {
    s.push({
      key: 'older',
      label: `Published ${item.year}`,
      tone: 'neutral',
      detail: 'Older evidence. Newer research may have superseded it.',
      basis: 'Publication year',
    });
  }
  if (item.citationCount !== null) {
    s.push({
      key: 'citations',
      label: `Cited ${String(item.citationCount).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}×`,
      tone: 'neutral',
      detail: 'Citation count measures attention, not correctness. It is not used for ranking.',
      basis: `Highest citation count among ${sources}`,
    });
  }
  if (item.isOpenAccess) {
    s.push({ key: 'oa', label: 'Open access', tone: 'neutral', detail: 'A free full-text copy is reported.', basis: `Reported by ${sources}` });
  }
  if (!item.abstract) {
    s.push({
      key: 'no-abstract',
      label: 'No abstract',
      tone: 'caution',
      detail: 'Relevance and findings judged from the title only.',
      basis: 'No abstract returned by sources',
    });
  }
  return s;
}

const NOTICE_ORDER = { retraction: 0, concern: 1, correction: 2 }         ;
/** Most serious notices first, at most three listed. */
function noticeList(notices                                               )         {
  const sorted = [...notices].sort((a, b) => NOTICE_ORDER[a.kind] - NOTICE_ORDER[b.kind]);
  const shown = sorted.slice(0, 3).map((n) => `${n.label.toLowerCase()} ${n.noticeDoi}${n.date ? ` (${n.date})` : ''}, recorded by ${n.via}`);
  return shown.join('; ') + (sorted.length > 3 ? `; and ${sorted.length - 3} more` : '');
}

/** Plain-language status lines for the record's metadata. Unknowns are stated as unknown. */
export function metadataFacts(item              )                                                                                {
  const tracking = item.foundIn.filter((x) => RETRACTION_SOURCES.includes(x));
  const notices = item.editorialNotices;
  const crossref =
    notices === undefined
      ? ''
      : notices.length
        ? `. Crossref notices: ${noticeList(notices)}`
        : '. No retraction, concern or correction notice in Crossref, which includes Retraction Watch (not a guarantee)';
  const fromCrossref = (notices ?? []).some((n) => n.kind === 'retraction');
  return {
    retraction:
      (item.isRetracted === true
        ? `Flagged as retracted (${names(fromCrossref ? [...tracking, 'crossref'] : tracking) || 'a source'})`
        : item.isRetracted === false
          ? `Not flagged as retracted by ${names(tracking)} (not a guarantee)`
          : 'Retraction status unknown (not reported by these sources)') + crossref,
    publication:
      item.isPreprint === true
        ? 'Preprint: not peer reviewed'
        : item.isPreprint === false
          ? 'Journal publication reported (peer review not verified)'
          : 'Publication status unknown',
    openAccess: item.isOpenAccess === true ? 'Free full text reported' : item.isOpenAccess === false ? 'Not reported as open access' : 'Open-access status unknown',
    year: item.year !== null ? String(item.year) : 'Year unknown',
  };
}


//# sourceURL=core/signals.ts
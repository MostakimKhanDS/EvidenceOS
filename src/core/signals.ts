// Deterministic quality signals. No AI, no venue or publisher "credibility"
// scores: only facts reported by the sources, each with its basis stated.

import type { EvidenceItem, QualitySignal, StudyDesign } from './types.ts';

const DESIGN_LABELS: Record<StudyDesign, string> = {
  'meta-analysis': 'Meta-analysis',
  'systematic-review': 'Systematic review',
  rct: 'Randomised controlled trial',
  'clinical-trial': 'Clinical trial',
  review: 'Review article',
  'case-report': 'Case report',
  'primary-study': 'Primary study',
  unknown: 'Study type unknown',
};

export function designLabel(d: StudyDesign): string {
  return DESIGN_LABELS[d];
}

// Ordered from most to least specific; first match wins.
const TYPE_RULES: Array<[RegExp, StudyDesign]> = [
  [/meta-?analysis/, 'meta-analysis'],
  [/systematic[- ]?review/, 'systematic-review'],
  [/randomi[sz]ed controlled trial/, 'rct'],
  [/clinical ?trial/, 'clinical-trial'],
  [/case reports?|casereport/, 'case-report'],
  [/^review$/, 'review'],
];

const TITLE_RULES: Array<[RegExp, StudyDesign]> = [
  [/meta-?analy/i, 'meta-analysis'],
  [/systematic review/i, 'systematic-review'],
  [/randomi[sz]ed\b.*\btrial/i, 'rct'],
  [/\bcase report\b/i, 'case-report'],
];

export function inferDesign(item: EvidenceItem): { design: StudyDesign; basis: 'publication-type' | 'title-keywords' | 'none' } {
  for (const [re, design] of TYPE_RULES) {
    if (item.publicationTypes.some((t) => re.test(t))) return { design, basis: 'publication-type' };
  }
  for (const [re, design] of TITLE_RULES) {
    if (re.test(item.title)) return { design, basis: 'title-keywords' };
  }
  if (item.publicationTypes.some((t) => /^(article|journal-article|journalarticle|research-article)$/.test(t))) {
    return { design: 'primary-study', basis: 'publication-type' };
  }
  return { design: 'unknown', basis: 'none' };
}

export function computeSignals(item: EvidenceItem, design: StudyDesign, designBasis: string, currentYear: number): QualitySignal[] {
  const s: QualitySignal[] = [];
  const sources = item.foundIn.join(', ');

  if (item.isRetracted) {
    s.push({
      key: 'retracted',
      label: 'Retracted',
      tone: 'warning',
      detail: 'A source reports this work as retracted. Do not rely on its findings.',
      basis: `Retraction flag from ${sources}`,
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
    const tone = design === 'case-report' ? 'caution' : design === 'review' ? 'neutral' : 'positive';
    const detail =
      design === 'case-report'
        ? 'Describes individual cases. Useful as a signal, weak as general evidence.'
        : design === 'review'
          ? 'Summarises other work; check whether it is systematic.'
          : design === 'meta-analysis' || design === 'systematic-review'
            ? 'Synthesises multiple studies. Usually stronger than a single study, if well conducted.'
            : 'Experimental design. Usually stronger than observational studies, if well conducted.';
    s.push({
      key: `design:${design}`,
      label: designLabel(design),
      tone,
      detail,
      basis: designBasis === 'title-keywords' ? 'Inferred from title keywords (may be wrong)' : `Publication type reported by ${sources}`,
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
      label: `Cited ${item.citationCount.toLocaleString('en-US')}×`,
      tone: 'neutral',
      detail: 'Citation count measures attention, not correctness.',
      basis: `Citation count from ${sources}`,
    });
  }
  if (item.isOpenAccess) {
    s.push({ key: 'oa', label: 'Open access', tone: 'neutral', detail: 'Full text is freely available.', basis: `Reported by ${sources}` });
  }
  if (!item.abstract) {
    s.push({
      key: 'no-abstract',
      label: 'No abstract',
      tone: 'caution',
      detail: 'Relevance judged from the title only.',
      basis: 'No abstract returned by sources',
    });
  }
  return s;
}

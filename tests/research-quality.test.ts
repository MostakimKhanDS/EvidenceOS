// Research-quality tests (Stage 5): claim analysis, relevance, finding cues,
// deduplication and metadata honesty. Every record below is hand-written for the
// test; sentences that imitate real abstracts are paraphrased, not quoted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeClaim } from '../src/core/concepts.ts';
import { dedupe } from '../src/core/dedupe.ts';
import { assessFinding, splitSentences } from '../src/core/findings.ts';
import { buildOverview } from '../src/core/overview.ts';
import { rankEvidence, summarizeClaim } from '../src/core/pipeline.ts';
import { metadataFacts } from '../src/core/signals.ts';
import { porterStem } from '../src/core/stem.ts';
import type { EvidenceItem, RankedEvidence } from '../src/core/types.ts';

let n = 0;
function rec(p: Partial<EvidenceItem>): EvidenceItem {
  const id = p.id ?? `openalex:W${++n}`;
  const src = p.foundIn?.[0] ?? 'openalex';
  return {
    id, title: 'Untitled', abstract: null, abstractSource: p.abstract ? src : null, year: 2020, doi: null, pmid: null, pmcid: null,
    url: null, venue: null, authors: [], citationCount: null, isOpenAccess: null, publicationTypes: [], isRetracted: null,
    isPreprint: null, foundIn: [src], sourceRecords: [{ source: src, id, url: null }], conflicts: [], similar: [], ...p,
  };
}

const rank = (claim: string, items: EvidenceItem[]) => rankEvidence(items, claim, 2026);
const finding = (claim: string, p: Partial<EvidenceItem>) => assessFinding(analyzeClaim(claim), rec(p));

// ---------- stemming and claim analysis ----------

test('Porter stemmer matches the published algorithm on standard examples', () => {
  const cases: Record<string, string> = {
    caresses: 'caress', ponies: 'poni', cats: 'cat', feed: 'feed', agreed: 'agre', plastered: 'plaster', motoring: 'motor',
    sing: 'sing', conflated: 'conflat', hopping: 'hop', filing: 'file', happy: 'happi', relational: 'relat',
    conditional: 'condit', rational: 'ration', generalization: 'gener', hopeful: 'hope', goodness: 'good', adjustment: 'adjust',
    vaccines: 'vaccin', vaccination: 'vaccin', vaccinated: 'vaccin', infections: 'infect', infected: 'infect',
  };
  for (const [w, s] of Object.entries(cases)) assert.equal(porterStem(w), s, w);
});

test('claim analysis finds direction, exposure, outcome, population and ignored generic words', () => {
  const a = analyzeClaim('Is it true that vaccines cause autism in children?');
  assert.equal(a.direction, 'increase');
  assert.deepEqual(a.concepts.map((c) => [c.role, c.label]), [['exposure', 'vaccines'], ['outcome', 'autism'], ['population', 'children']]);
  assert.deepEqual(a.populations, ['children']);

  const b = analyzeClaim('Coffee drinking reduces the risk of liver cancer');
  assert.equal(b.direction, 'decrease');
  assert.deepEqual(b.ignored, ['risk']);
  assert.ok(b.concepts.find((c) => c.label === 'liver cancer')?.wordings.includes('hepatocellular carcinoma'));
  assert.equal(b.concepts.find((c) => c.label === 'drinking')?.role, 'modifier');
});

test('claim analysis: passive voice, negation, "link between", and claims with no direction', () => {
  const passive = analyzeClaim('Heart attack risk is lowered by aspirin');
  assert.equal(passive.concepts.find((c) => c.role === 'exposure')?.label, 'aspirin');
  assert.equal(passive.concepts.find((c) => c.role === 'outcome')?.label, 'heart attack');

  const neg = analyzeClaim('Vaccines do not cause autism');
  assert.equal(neg.direction, 'no-effect');
  assert.equal(neg.deniedDirection, 'increase');

  const link = analyzeClaim('There is a link between sugar and hyperactivity');
  assert.equal(link.direction, 'association');
  assert.equal(link.concepts.find((c) => c.role === 'exposure')?.label, 'sugar');

  const none = analyzeClaim('Mobile phones and brain tumours');
  assert.equal(none.direction, null);
  assert.ok(none.concepts.every((c) => c.role === 'topic'));
  assert.equal(none.concepts[0].label, 'mobile phones'); // synonym phrase found through stems
});

// ---------- A. relevance ----------

test('A: synonyms count ("heart attack" matches "myocardial infarction") and the reason says so', () => {
  const [r] = rank('Aspirin lowers the risk of heart attack', [
    rec({ title: 'Low-dose aspirin and myocardial infarction in older adults', abstract: 'Aspirin reduced myocardial infarction.' }),
  ]);
  assert.equal(r.match.tier, 'strong');
  const mi = r.match.concepts.find((c) => c.label === 'heart attack');
  assert.equal(mi?.via, 'myocardial infarction');
  assert.ok(r.match.reasons.some((x) => x.includes('as “myocardial infarction”')));
});

test('A: generic keyword overlap is dropped; a record missing the outcome is only "possibly related"', () => {
  const ranked = rank('Coffee drinking reduces the risk of liver cancer', [
    rec({ id: 'generic', title: 'Risk factors and reduced risk of disease in people', abstract: 'Risk was reduced in many people with cancer.' }),
    rec({ id: 'park', title: 'Coffee and the risk of Parkinson disease', abstract: 'Coffee drinking reduced risk.' }),
    rec({ id: 'real', title: 'Coffee and hepatocellular carcinoma', abstract: 'Coffee intake was inversely associated with hepatocellular carcinoma.' }),
  ]);
  // "generic" shares only generic words ("risk", "reduced", "people", "cancer" without "liver"): dropped.
  // "park" names the exposure but not the outcome: listed last, tier weak, marked possibly related.
  assert.deepEqual(ranked.map((r) => r.id), ['real', 'park']);
  assert.equal(ranked[1].match.meetsMinimum, false);
  assert.equal(ranked[1].match.tier, 'weak');
  assert.match(ranked[1].match.reasons[0], /does not mention the outcome/);
  assert.equal(ranked[1].finding.stance, 'unclear');
  const o = buildOverview(ranked, [], []);
  assert.equal(o.possiblyRelated, 1);
  assert.ok(o.notes.some((n) => /1 record\(s\) miss key concepts/.test(n)));
});

test('A: loosely related papers rank below direct ones and are labelled partial or weak', () => {
  const ranked = rank('Vitamin D supplements reduce respiratory infections in children', [
    rec({ id: 'loose', title: 'Vitamin D status in hospital staff', abstract: 'We measured vitamin D. Some staff had respiratory symptoms.' }),
    rec({ id: 'direct', title: 'Vitamin D supplementation and respiratory infections in children: a randomised trial', abstract: 'In 300 children, vitamin D supplementation reduced respiratory infections.' }),
  ]);
  assert.equal(ranked[0].id, 'direct');
  assert.equal(ranked[0].match.tier, 'strong');
  const loose = ranked.find((r) => r.id === 'loose');
  assert.ok(!loose || loose.match.tier !== 'strong');
});

test('A: relevance is an ordinal score with reasons, never a percentage, and citations do not rank', () => {
  const ranked = rank('Coffee reduces liver cancer', [
    rec({ id: 'cited', title: 'Coffee and liver cancer: an overview', citationCount: 100000 }),
    rec({ id: 'better', title: 'Coffee and liver cancer in a cohort', abstract: 'Coffee consumption reduced liver cancer incidence in a cohort.' }),
  ]);
  for (const r of ranked) {
    assert.ok(r.relevance >= 0 && r.relevance <= 1);
    assert.ok(r.match.reasons.length > 0);
  }
  assert.equal(ranked[0].id, 'better');
  assert.equal(ranked.find((r) => r.id === 'cited')?.match.titleOnly, true);
});

// ---------- B. finding cues ----------

test('B: directly relevant supporting evidence is read as "supports", with a verbatim sentence', () => {
  const abstract = 'Background: Coffee is widely consumed. Results: In 90,000 adults, coffee consumption was associated with a lower risk of liver cancer (HR 0.71, 95% CI 0.60-0.84).';
  const f = finding('Coffee drinking reduces the risk of liver cancer', { title: 'Coffee and liver cancer: a cohort study', abstract });
  assert.equal(f.stance, 'supports');
  assert.equal(f.directness, 'direct');
  assert.equal(f.section, 'results');
  assert.ok(f.sentence && abstract.includes(f.sentence), 'the sentence must be a verbatim substring of the abstract');
  assert.equal(f.source, 'openalex');
});

test('B: directly relevant contradicting evidence (a null finding) is read as "contradicts"', () => {
  const f = finding('Vaccines cause autism in children', {
    title: 'MMR vaccination and autism: a nationwide cohort study',
    abstract: 'We followed 650,000 children. Conclusions: MMR vaccination was not associated with an increased risk of autism in children.',
  });
  assert.equal(f.stance, 'contradicts');
  assert.match(f.cue ?? '', /not associated/);
});

test('B: a negated claim is supported by a null finding', () => {
  const f = finding('Vaccines do not cause autism', { title: 'Vaccines and autism', abstract: 'Vaccination was not associated with autism in this cohort of children.' });
  assert.equal(f.stance, 'supports');
});

test('B: a different population is indirect evidence, never a contradiction', () => {
  const f = finding('Vitamin D reduces respiratory infections in children', {
    title: 'Vitamin D in older adults',
    abstract: 'Among 5,000 older adults, vitamin D did not reduce respiratory infections.',
  });
  assert.equal(f.stance, 'unclear');
  assert.equal(f.directness, 'indirect');
  assert.match(f.reasons[0], /population/);
});

test('B: animal or laboratory studies are indirect evidence', () => {
  const f = finding('Coffee reduces liver cancer', { title: 'Coffee extract in mice', abstract: 'In mice, coffee extract reduced liver cancer growth.' });
  assert.equal(f.stance, 'unclear');
  assert.equal(f.directness, 'indirect');
});

test('B: background, aims, hypotheses and reported beliefs are not findings', () => {
  for (const abstract of [
    'Objective: To assess whether coffee reduces liver cancer.',
    'It has been suggested that coffee reduces liver cancer.',
    'Previous studies reported that coffee reduces liver cancer.',
    'Misinformation that coffee reduces liver cancer is common.',
    'Does coffee reduce liver cancer?',
  ]) {
    const f = finding('Coffee reduces liver cancer', { title: 'A paper', abstract });
    assert.equal(f.stance, 'unclear', abstract);
  }
});

test('B: titles count only when they state a result ("for the prevention of" is a topic)', () => {
  assert.equal(finding('Vitamin C prevents the common cold', { title: 'Vitamin C for the prevention of the common cold' }).stance, 'unclear');
  assert.equal(finding('Vitamin C prevents the common cold', { title: 'Vitamin C prevented the common cold in marathon runners' }).stance, 'supports');
});

test('B: mixed directions within one sentence stay unclear', () => {
  const f = finding('Coffee reduces liver cancer', { title: 'x', abstract: 'Coffee reduced liver cancer in men but increased liver cancer in women.' });
  assert.equal(f.stance, 'unclear');
});

test('B: different sentences pointing different ways stay unclear', () => {
  const f = finding('Coffee reduces liver cancer', {
    title: 'x',
    abstract: 'Results: Coffee reduced liver cancer in cohort A. Conclusions: Coffee was not associated with liver cancer overall.',
  });
  assert.equal(f.stance, 'unclear');
  assert.match(f.reasons[0], /different directions/);
});

test('B: audit regressions: comparator arms, topic heads, reversals, noun cues and severity', () => {
  const aspirin = 'Aspirin lowers the risk of heart attack';
  // Aspirin only as the comparator arm.
  assert.equal(finding(aspirin, { title: 'x', abstract: 'Ticagrelor did not reduce myocardial infarction compared with aspirin alone.' }).stance, 'unclear');
  // Stopping the exposure flips the meaning.
  assert.equal(finding(aspirin, { title: 'x', abstract: 'Aspirin discontinuation was associated with a higher risk of myocardial infarction.' }).stance, 'unclear');
  // "ST-segment elevation" and "inhibitor" are not direction words.
  assert.equal(finding(aspirin, { title: 'Aspirin in non-ST-segment elevation acute coronary syndrome: a case report' }).stance, 'unclear');
  assert.equal(finding(aspirin, { title: 'x', abstract: 'Aspirin and a P2Y12 inhibitor are standard after acute coronary syndrome.' }).stance, 'unclear');
  // "vaccine hesitancy" is not the exposure "vaccines".
  assert.equal(finding('Vaccines cause autism', { title: 'x', abstract: 'Parents of children with autism showed higher vaccine hesitancy.' }).stance, 'unclear');
  // Severity is not occurrence.
  assert.equal(finding('Vitamin C prevents the common cold', { title: 'x', abstract: 'Vitamin C reduced the severity of the common cold.' }).stance, 'unclear');
  // Low levels of the exposure reverse the comparison; earlier work, beliefs and "despite" framing are not findings.
  assert.equal(finding('Vitamin D supplements reduce respiratory infections', { title: 'x', abstract: 'Low vitamin D levels are associated with an increased incidence of respiratory infections.' }).stance, 'unclear');
  assert.equal(finding('Vitamin D reduces respiratory infections', { title: 'x', abstract: 'Epidemiological studies have shown that vitamin D reduces respiratory infections.' }).stance, 'unclear');
  assert.equal(finding('Vaccines cause autism', { title: 'x', abstract: 'Parents were more likely to agree with vaccines as a cause of autism.' }).stance, 'unclear');
  assert.equal(finding('Vaccines cause autism', { title: 'x', abstract: 'Despite evidence that vaccines do not cause autism, some parents refuse them.' }).stance, 'unclear');
  // A multi-word outcome must be named in full: "infections" alone is not "respiratory infections".
  assert.equal(finding('Vitamin D reduces respiratory infections', { title: 'x', abstract: 'Vitamin D supplementation may reduce fracture risk and postoperative infections.' }).stance, 'unclear');
  // But this study's own pooled studies are fine.
  assert.equal(finding('Vitamin D reduces respiratory infections', { title: 'x', abstract: 'The included studies showed that vitamin D reduced respiratory infections.' }).stance, 'supports');
  // "fails to lower" is a null finding.
  assert.equal(finding('Vitamin C prevents the common cold', { title: 'x', abstract: 'Regular vitamin C fails to lower the incidence of the common cold.' }).stance, 'contradicts');
});

test('B: ratios with confidence intervals are read by whether the interval excludes 1', () => {
  const claim = 'Smoking increases lung cancer';
  assert.equal(finding(claim, { title: 'x', abstract: 'Smoking and lung cancer: OR 2.1 (95% CI 1.5-2.9).' }).stance, 'supports');
  assert.equal(finding(claim, { title: 'x', abstract: 'Smoking and lung cancer: OR 1.1 (95% CI 0.9-1.4).' }).stance, 'unclear'); // too wide to say "no effect" (rules-v2)
  assert.equal(finding(claim, { title: 'x', abstract: 'Smoking and lung cancer: OR 1.0 (95% CI 0.9-1.1).' }).stance, 'contradicts');
});

test('B: insufficient information is "unclear": no direction in the claim, no abstract, retracted, notices', () => {
  assert.equal(finding('Mobile phones and brain tumours', { title: 'Mobile phones reduce brain tumours' }).stance, 'unclear');
  const titleOnly = finding('Coffee reduces liver cancer', { title: 'Coffee and liver cancer' });
  assert.equal(titleOnly.stance, 'unclear');
  assert.equal(titleOnly.directness, 'related');
  const retracted = finding('Coffee reduces liver cancer', { title: 'x', abstract: 'Coffee reduced liver cancer.', isRetracted: true });
  assert.equal(retracted.stance, 'unclear');
  const ranked = rank('Vitamin C prevents the common cold', [rec({ title: 'Retraction note: vitamin C prevented the common cold', abstract: 'Vitamin C prevented the common cold.' })]);
  assert.equal(ranked[0].finding.stance, 'unclear');
  assert.ok(ranked[0].signals.some((s) => s.key === 'notice'));
  // "Retracted: <title>" marks the retracted paper itself, not a notice.
  const [paper] = rank('Vitamin C prevents the common cold', [rec({ title: 'Retracted: vitamin C prevented the common cold', isRetracted: true })]);
  assert.ok(!paper.signals.some((s) => s.key === 'notice'));
  assert.ok(paper.signals.some((s) => s.key === 'retracted'));
});

test('B: the overview counts cues, never states a verdict, and flags disagreement', () => {
  const ranked = rank('Coffee reduces liver cancer', [
    rec({ title: 'Coffee and liver cancer A', abstract: 'Coffee consumption reduced liver cancer incidence in adults.' }),
    rec({ title: 'Coffee and liver cancer B', abstract: 'Coffee was not associated with liver cancer in adults.' }),
  ]);
  const o = buildOverview(ranked as RankedEvidence[], [], [], summarizeClaim(analyzeClaim('Coffee reduces liver cancer')));
  assert.deepEqual([o.findings.supports, o.findings.contradicts], [1, 1]);
  const notes = o.notes.join(' ');
  assert.match(notes, /different directions/);
  assert.match(notes, /not a verdict/);
  assert.doesNotMatch(notes, /\b(claim is (true|false)|proven|debunked)\b/i);
});

test('B: no relevant records gives the "absence is not evidence" note', () => {
  const o = buildOverview([], [], [], summarizeClaim(analyzeClaim('Coffee reduces liver cancer')));
  assert.match(o.notes.join(' '), /Absence of results is not evidence/);
});

test('sentence splitter tags structured-abstract sections and drops background sections', () => {
  const s = splitSentences('Background: Coffee is common. Methods: We pooled 9 cohorts. Results: Coffee lowered risk. Conclusions: Coffee may help.');
  assert.deepEqual(s.map((x) => [x.section, x.text]), [['results', 'Coffee lowered risk.'], ['conclusion', 'Coffee may help.']]);
});

// ---------- C. deduplication ----------

const T = 'Coffee consumption and the risk of hepatocellular carcinoma';

test('C: duplicate records from three providers merge on DOI/PMID with provenance kept', () => {
  const merged = dedupe([
    rec({ id: 'doi:10.1000/c1', doi: '10.1000/c1', title: T, foundIn: ['openalex'], citationCount: 50 }),
    rec({ id: 'europepmc:MED/1', pmid: '1', doi: '10.1000/C1', title: `${T}.`, foundIn: ['europepmc'], abstract: 'Longer abstract text here.' }),
    rec({ id: 'semanticscholar:abc', pmid: '1', title: T.toUpperCase(), foundIn: ['semanticscholar'], citationCount: 70 }),
  ]);
  assert.equal(merged.length, 1);
  const m = merged[0];
  assert.deepEqual(m.foundIn, ['openalex', 'europepmc', 'semanticscholar']);
  assert.deepEqual(m.sourceRecords.map((r) => r.source), ['openalex', 'europepmc', 'semanticscholar']);
  assert.equal(m.pmid, '1');
  assert.equal(m.citationCount, 70);
  assert.equal(m.abstractSource, 'europepmc');
});

test('C: similar titles with different DOIs are NOT merged and point at each other', () => {
  const merged = dedupe([
    rec({ doi: '10.1101/2020.01.01.1', title: T, isPreprint: true }),
    rec({ doi: '10.1000/journal.1', title: T, isPreprint: false, foundIn: ['europepmc'] }),
  ]);
  assert.equal(merged.length, 2);
  assert.match(merged[0].similar[0].reason, /different identifiers/);
  assert.equal(merged[1].similar[0].id, merged[0].id);
});

test('C: same title, years far apart or different first authors: not merged', () => {
  assert.equal(dedupe([rec({ title: T, year: 1999 }), rec({ title: T, year: 2019 })]).length, 2);
  assert.equal(dedupe([rec({ title: T, authors: ['Smith J'] }), rec({ title: T, authors: ['Maria Garcia'] })]).length, 2);
  // Same surname in two formats, compatible years: merged.
  assert.equal(dedupe([rec({ title: T, authors: ['Martineau AR'], year: 2017 }), rec({ title: T, authors: ['Adrian R. Martineau'], year: 2016 })]).length, 1);
});

test('C: short generic titles never merge on title alone', () => {
  assert.equal(dedupe([rec({ title: 'Editorial', year: null }), rec({ title: 'Editorial', year: null })]).length, 2);
  assert.equal(dedupe([rec({ title: 'Editorial', year: 2020, authors: ['Lee K'] }), rec({ title: 'Editorial', year: 2020, authors: ['Lee K'] })]).length, 1);
});

test('C: a shared DOI does not merge records whose PMIDs conflict, and ids stay unique', () => {
  const merged = dedupe([rec({ doi: '10.1000/x', pmid: '11', title: 'A study of coffee' }), rec({ doi: '10.1000/x', pmid: '22', title: 'A study of tea', foundIn: ['europepmc'] })]);
  assert.equal(merged.length, 2);
  assert.notEqual(merged[0].id, merged[1].id);
});

// ---------- D. metadata honesty ----------

test('D: conflicting metadata across providers is recorded, never silently resolved', () => {
  const [m] = dedupe([
    rec({ doi: '10.1000/y', title: T, year: 2019, isRetracted: false, foundIn: ['openalex'] }),
    rec({ doi: '10.1000/y', title: T, year: 2020, isRetracted: true, foundIn: ['europepmc'] }),
  ]);
  assert.equal(m.year, 2019);
  assert.equal(m.isRetracted, true);
  assert.deepEqual(m.conflicts.map((c) => c.field), ['year', 'retraction']);
  const ranked = rankEvidence([m], 'Coffee reduces hepatocellular carcinoma', 2026);
  assert.ok(ranked[0].signals.some((s) => s.key === 'conflict' && /2019 \(OpenAlex\) vs 2020 \(Europe PMC\)/.test(s.detail)));
});

test('D: missing DOI, abstract, year and study type are reported as unknown, not guessed', () => {
  const [r] = rank('Coffee reduces liver cancer', [rec({ title: 'Coffee and liver cancer', year: null, foundIn: ['semanticscholar'] })]);
  assert.equal(r.doi, null);
  assert.equal(r.design, 'unknown');
  assert.equal(r.facts.year, 'Year unknown');
  assert.match(r.facts.retraction, /unknown/);
  assert.match(r.facts.publication, /unknown/);
  assert.match(r.facts.openAccess, /unknown/);
  assert.ok(r.signals.some((s) => s.key === 'no-abstract'));
});

test('D: "not flagged" is never worded as "not retracted", and journal status is not "peer reviewed"', () => {
  const f = metadataFacts(rec({ isRetracted: false, isPreprint: false }));
  assert.match(f.retraction, /^Not flagged as retracted by OpenAlex \(not a guarantee\)$/);
  assert.match(f.publication, /peer review not verified/);
});

test('D: observational and animal designs are labelled with their basis', () => {
  const [cohort] = rank('Coffee reduces liver cancer', [rec({ title: 'Coffee and liver cancer: a prospective cohort study', abstract: 'Coffee reduced liver cancer.' })]);
  assert.equal(cohort.design, 'observational');
  assert.equal(cohort.designBasis, 'title-keywords');
  const [mice] = rank('Coffee reduces liver cancer', [rec({ title: 'Coffee and liver cancer', abstract: 'In rats, coffee reduced liver cancer.' })]);
  assert.equal(mice.design, 'animal-or-lab');
});

// ---------- performance ----------

test('ranking 45 candidates with long abstracts stays fast', () => {
  const abstract = 'Results: Coffee consumption was associated with a lower risk of liver cancer among adults. '.repeat(25);
  const items = Array.from({ length: 45 }, (_, i) => rec({ title: `Coffee and liver cancer cohort ${i}`, abstract }));
  const t0 = performance.now();
  rank('Coffee drinking reduces the risk of liver cancer', items);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms`);
});

test('A: retracted records and notices are kept and flagged but ranked after valid records', () => {
  const ranked = rank('Coffee reduces liver cancer', [
    rec({ id: 'retracted', title: 'Coffee reduces liver cancer risk', abstract: 'Coffee consumption reduced liver cancer incidence.', isRetracted: true }),
    rec({ id: 'notice', title: 'Correction: coffee and liver cancer', abstract: 'A table on coffee and liver cancer was corrected.' }),
    rec({ id: 'valid', title: 'Coffee and liver cancer in a cohort', abstract: 'In this cohort, liver cancer was studied alongside coffee intake.' }),
  ]);
  assert.deepEqual(ranked.map((r) => r.id), ['valid', 'retracted', 'notice']);
  assert.ok(ranked[1].signals.some((s) => s.key === 'retracted'));
});

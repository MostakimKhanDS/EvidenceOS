// Regression tests for finding rules v2: one per failure found on the SciFact train split, plus the
// "absence of evidence" rules. Sentences are hand-written or paraphrased, never quoted from the dataset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeClaim } from '../src/core/concepts.ts';
import { assessFinding } from '../src/core/findings.ts';

const read = (claim: string, abstract: string, title = 'x') =>
  assessFinding(analyzeClaim(claim), { title, abstract, abstractSource: 'europepmc', foundIn: ['europepmc'], isRetracted: null });
const COFFEE = 'Coffee reduces the risk of liver cancer';

test('negation after the cue is a null result', () => {
  for (const s of [
    'An association between coffee and reduced liver cancer was not observed.',
    'A reduction in liver cancer with coffee was not statistically significant.',
  ]) assert.equal(read(COFFEE, s).stance, 'contradicts', s);
});

test('absence of evidence is never read as evidence of absence', () => {
  for (const s of [
    'There is insufficient evidence that coffee reduces liver cancer.',
    'Evidence that coffee reduces liver cancer was lacking.',
    'There is currently no evidence that coffee reduces liver cancer.',
    'We could not determine an effect of coffee on liver cancer because of the paucity of trials.',
    'It cannot be concluded that coffee reduces liver cancer.',
  ]) {
    const f = read(COFFEE, s);
    assert.equal(f.stance, 'unclear', s);
    assert.equal(f.sentence, s);
    assert.match(f.reasons[0], /absence of evidence, not evidence that there is no effect/);
  }
  // A study reporting its own null result is a finding.
  assert.equal(read(COFFEE, 'We found no association between coffee and liver cancer.').stance, 'contradicts');
});

test('a wide interval around 1 is inconclusive; a narrow one is little or no effect', () => {
  assert.equal(read(COFFEE, 'For coffee and liver cancer the estimate was RR 0.80 (95% CI 0.45-1.42).').stance, 'unclear');
  assert.match(read(COFFEE, 'For coffee and liver cancer the estimate was RR 0.80 (95% CI 0.45-1.42).').reasons[0], /inconclusive/);
  assert.equal(read(COFFEE, 'For coffee and liver cancer the estimate was RR 1.01 (95% CI 0.95-1.07).').stance, 'contradicts');
  assert.equal(read(COFFEE, 'For coffee and liver cancer the estimate was RR 0.60 (95% CI 0.50-0.72).').stance, 'supports');
});

test('a change in the control arm is not the effect of the exposure', () => {
  assert.equal(read(COFFEE, 'In this coffee trial liver cancer increased in the placebo group.').stance, 'unclear');
});

test('losing or blocking the exposure does not count as the exposure', () => {
  assert.equal(read('Leptin increases appetite', 'Deletion of leptin increased appetite.').stance, 'unclear');
  assert.equal(read('Loss of leptin increases appetite', 'Deletion of leptin increased appetite.').stance, 'supports');
  // "weight loss" is an outcome, not a loss of the exposure.
  assert.equal(read('Exercise increases weight loss', 'Exercise increased weight loss.').stance, 'supports');
});

test('a change to the exposure itself is not a change to the outcome', () => {
  assert.equal(read('Leptin increases appetite', 'In monocytes with leptin, treatment induced leptin and appetite was measured.').stance, 'unclear');
});

test('a different disease that shares a word never counts', () => {
  assert.equal(read('Pioglitazone increases the risk of prostate cancer', 'Pioglitazone was not associated with bladder cancer. Prostate cancer was also recorded.').stance, 'unclear');
  assert.equal(read('Bariatric surgery reduces diabetes', 'Knee surgery reduced diabetes. Bariatric clinics took part.').stance, 'unclear');
});

test('long concept lists may match in part only when the whole record names the rest', () => {
  const claim = 'Folate, zinc and selenium reduce anaemia';
  assert.equal(read(claim, 'Participants took folate, zinc and selenium. Folate and zinc reduced anaemia.').stance, 'supports');
  assert.equal(read(claim, 'Folate and zinc reduced anaemia.', 'Folate').stance, 'unclear');
});

test('comparative claims need everything in the claim in one sentence', () => {
  const claim = 'Swimming, cycling and rowing improve fitness more than walking';
  assert.equal(read(claim, 'Swimming and cycling improved fitness. Rowing and walking were not tested.').stance, 'unclear');
});

test('directed association claims carry their direction', () => {
  assert.equal(analyzeClaim('Coffee is inversely associated with liver cancer').direction, 'decrease');
  assert.equal(analyzeClaim('Processed meat is linked to a higher risk of colorectal cancer').direction, 'increase');
  assert.equal(analyzeClaim('Zinc helps prevent the common cold').direction, 'decrease');
  assert.equal(read('Coffee is negatively associated with liver cancer', 'Coffee was associated with increased liver cancer.').stance, 'contradicts');
});

test('causal claims note that an association does not show cause; null results note study size', () => {
  const f = read('Smoking causes depression', 'Smoking was associated with an increased risk of depression.');
  assert.equal(f.stance, 'supports');
  assert.ok(f.reasons.some((r) => /does not show cause/.test(r)));
  assert.ok(read(COFFEE, 'Coffee did not reduce liver cancer.').reasons.some((r) => /too small to detect/.test(r)));
});

test('every quoted sentence is copied exactly from the record', () => {
  const abstract = 'BACKGROUND Coffee is popular. RESULTS Coffee  reduced liver cancer (RR 0.6; 95% CI 0.5–0.7). CONCLUSION More work is needed.';
  const f = read(COFFEE, abstract);
  assert.equal(f.stance, 'supports');
  assert.ok(abstract.includes(f.sentence!));
});

test('an ordinary sentence starting with a heading word does not hide the rest of the abstract', () => {
  assert.equal(read(COFFEE, 'Participants drank coffee daily. Coffee reduced liver cancer.').stance, 'supports');
  assert.equal(read(COFFEE, 'Objective To assess diet. Coffee reduced liver cancer.').stance, 'unclear');
});

test('everyday phrases stay together and their words are not read as verbs', () => {
  const parts = (claim: string) => { const a = analyzeClaim(claim); return { d: a.direction, e: a.concepts.filter((c) => c.role === 'exposure').map((c) => c.label), o: a.concepts.filter((c) => c.role === 'outcome').map((c) => c.label) }; };
  assert.deepEqual(parts('Birth control pills cause weight gain'), { d: 'increase', e: ['birth control pills'], o: ['weight gain'] });
  assert.deepEqual(parts('Multivitamins prevent heart disease'), { d: 'decrease', e: ['multivitamins'], o: ['heart disease'] });
  assert.deepEqual(parts('Cold weather makes joint pain worse'), { d: 'increase', e: ['cold', 'weather'], o: ['joint', 'pain'] });
  assert.equal(parts('Vaccines given in pregnancy do not protect babies from whooping cough').d, 'no-effect');
});

test('related but different things are not synonyms', () => {
  const of = (claim: string) => analyzeClaim(claim).concepts.flatMap((c) => c.wordings);
  assert.ok(!of('Red meat causes colorectal cancer').includes('processed meat'));
  assert.ok(!of('Aluminium causes dementia').some((w) => /alzheimer/.test(w)));
});

test('drug names with "inhibitor" are the exposure, not a loss of it', () => {
  const claim = 'Proton pump inhibitors increase the risk of dementia';
  assert.equal(read(claim, 'PPIs were associated with an increased risk of dementia.').stance, 'supports');
  assert.equal(read(claim, 'Proton pump inhibitors were not associated with dementia.').stance, 'contradicts');
});

test('"does not appear to be associated" is a null result, not an association', () => {
  const claim = 'Mobile phones cause brain tumours';
  assert.equal(read(claim, 'Mobile phone use does not appear to be associated with an increased risk of brain tumours.').stance, 'contradicts');
  assert.equal(read(claim, 'Mobile phone use did not seem to be strongly related to brain tumours.').stance, 'contradicts');
});

test('direction words inside names and noun phrases are not cues', () => {
  for (const [claim, s] of [
    ['Hearing loss causes dementia', 'Hearing loss was studied in relation to all-cause dementia.'],
    ['Hearing loss causes dementia', 'Hearing loss is common, and dementia is a leading cause of disability.'],
    ['Processed meat causes colorectal cancer', 'Processed meat may matter for colorectal cancer, a major cause of death.'],
    ['Chocolate causes acne', 'Chocolate was listed among potential acne-promoting foods.'],
    ['Hearing loss lowers the risk of dementia', 'We review hearing loss, cognitive decline and dementia.'],
  ]) assert.equal(read(claim, s).stance, 'unclear', s);
  assert.equal(read('Smoking causes lung cancer', 'Smoking is a cause of lung cancer.').stance, 'supports');
});

test('reported claims, advice and purposes are not findings', () => {
  for (const [claim, s] of [
    ['The MMR vaccine causes autism', 'A withdrawn paper claiming that the MMR vaccine caused autism lowered uptake.'],
    ['The MMR vaccine causes autism', 'The MMR vaccine and autism controversy caused public worry.'],
    ['Sunscreen prevents skin cancer', 'Sunscreen is recommended to protect against skin cancer.'],
    ['Stretching prevents injuries', 'Many people use stretching, often to reduce injuries.'],
  ]) assert.equal(read(claim, s).stance, 'unclear', s);
});

test('"ineffective" negates; avoiding the exposure is not the exposure', () => {
  assert.equal(read('Stretching prevents injuries', 'Stretching was ineffective in reducing injuries.').stance, 'contradicts');
  for (const [claim, s] of [
    ['Air pollution increases strokes', 'Cutting air pollution could reduce strokes.'],
    ['Processed meat causes colorectal cancer', 'Reducing the intake of processed meat lowers colorectal cancer.'],
    ['Proton pump inhibitors increase dementia', 'Avoidance of PPIs may prevent dementia.'],
  ]) assert.equal(read(claim, s).stance, 'unclear', s);
  assert.equal(read('Cutting down on salt lowers blood pressure', 'Cutting down on salt lowered blood pressure.').stance, 'supports');
});

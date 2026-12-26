// Regression tests for finding rules v3. Each case is a type of misreading found by going through the labels that
// rules-v2 gave on the everyday claims. Sentences are invented; none is copied from a paper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeClaim } from '../src/core/concepts.ts';
import { assessFinding } from '../src/core/findings.ts';
import { stripTags } from '../src/core/text.ts';

const read = (claim: string, abstract: string, title = 'x') =>
  assessFinding(analyzeClaim(claim), { title, abstract, abstractSource: 'europepmc', foundIn: ['europepmc'], isRetracted: null });
const COFFEE = 'Coffee reduces liver cancer';
const silent = (claim: string, ...sentences: string[]) => { for (const s of sentences) assert.equal(read(claim, s).stance, 'unclear', s); };

test('a comparison sign is text, not a tag: nothing between "p < 0.05" and the next tag is lost', () => {
  const raw = '<h4>Results</h4>Coffee fell (p < 0.001), OR 0.25 (95% CI 0.17-0.36), n<50 and x > 3.<h4>Conclusions</h4>No change was <i>significant</i>.';
  assert.equal(stripTags(raw), 'Results Coffee fell (p < 0.001), OR 0.25 (95% CI 0.17-0.36), n<50 and x > 3. Conclusions No change was significant .');
  assert.equal(stripTags('a<sup class="x">2</sup> <jats:p>b</jats:p> <br/> <!-- c --> d'), 'a 2 b d');
});

test('people WITHOUT the exposure: a worse outcome for them is not evidence against the exposure', () => {
  silent('Flossing prevents tooth decay', 'Adults who did not floss had a higher prevalence of tooth decay.', 'Tooth decay was higher in people who never used floss.', "Those who didn't floss had more tooth decay and higher costs.");
  // "did not reduce" negates the effect, not the exposure.
  assert.equal(read(COFFEE, 'Coffee did not reduce liver cancer.').stance, 'contradicts');
  assert.equal(read(COFFEE, 'Liver cancer was not associated with coffee.').stance, 'contradicts');
});

test('possibilities, purposes, advice, standing opinion and lists of examples are not results', () => {
  silent(COFFEE,
    'Changing the diet through coffee might be important in reducing liver cancer.',
    'Coffee could reduce liver cancer.',
    'The dose of coffee to prevent liver cancer has yet to be determined.',
    'Patients at higher risk of liver cancer are routinely advised to use coffee.',
    'Coffee has long been considered to reduce liver cancer.',
    'Coffee is an effective way to reduce liver cancer but there is disagreement regarding its use.');
  silent('Gum disease is associated with diabetes', 'Gum disease is linked to other health problems, such as diabetes and arthritis.');
  // Kept: verbs of finding before "to", and tentative conclusions, which are flagged.
  assert.equal(read(COFFEE, 'Coffee was found to reduce liver cancer.').stance, 'supports');
  const may = read(COFFEE, 'Our results suggest that coffee may reduce liver cancer.');
  assert.deepEqual([may.stance, may.hedged], ['supports', true]);
});

test('comparing doses or equally good arms says nothing about the exposure itself', () => {
  silent('Melatonin improves sleep', 'Daily doses of melatonin were similarly effective for sleep.', 'Sleep improved more with melatonin 5 mg than 0.5 mg.');
});

test('the outcome must be what changed: not the acting subject, and not a description of the people', () => {
  silent('Social media use reduces depression', 'Maternal depression reduced toothbrushing, irrespective of social media use.');
  silent('Short sleep increases obesity', 'Late bedtimes with short sleep increased stress hormones in obese individuals.');
  silent('Short sleep causes diabetes', 'We linked short sleep to pain, impaired cognition and diabetes in one list.');
});

test('words and numbers that point opposite ways are not trusted', () => {
  silent(COFFEE, 'Coffee significantly reduced liver cancer (RR, 2.74).');
  assert.equal(read(COFFEE, 'Coffee significantly reduced liver cancer (RR, 0.74).').stance, 'supports');
});

test('background sentences that open an abstract without headings are skipped, unless they report this study', () => {
  const rest = ' Diet was recorded. Blood was drawn. Costs were counted.';
  assert.equal(read(COFFEE, `Coffee reduces liver cancer.${rest}`).stance, 'unclear');
  assert.equal(read(COFFEE, `We found that coffee reduced liver cancer.${rest}`).stance, 'supports');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuery, validateClaim } from '../src/core/claim.ts';
import { dedupe, normalizeDoi } from '../src/core/dedupe.ts';
import { bm25, scoreAll } from '../src/core/relevance.ts';
import { computeSignals, inferDesign } from '../src/core/signals.ts';
import { contentTerms, stem, stripTags } from '../src/core/text.ts';
import type { EvidenceItem } from '../src/core/types.ts';

function item(p: Partial<EvidenceItem>): EvidenceItem {
  return {
    id: 'x:1', title: 'Untitled', abstract: null, year: null, doi: null, url: null, venue: null, authors: [],
    citationCount: null, isOpenAccess: null, publicationTypes: [], isRetracted: null, isPreprint: null, foundIn: ['openalex'], ...p,
  };
}

test('validateClaim rejects non-strings, short, long and term-less input', () => {
  assert.equal(validateClaim(42).ok, false);
  assert.equal(validateClaim('short').ok, false);
  assert.equal(validateClaim('x'.repeat(501)).ok, false);
  assert.equal(validateClaim('it is what it is, is it not').ok, false);
});

test('validateClaim strips control characters and normalises whitespace', () => {
  const v = validateClaim('  Coffee\u0000 drinking\n\nreduces   liver cancer  ');
  assert.deepEqual(v, { ok: true, claim: 'Coffee drinking reduces liver cancer' });
});

test('buildQuery drops stop-words and framing words but keeps topical terms', () => {
  const q = buildQuery('Is it true that vaccines cause autism in children?');
  assert.equal(q.query, 'vaccines autism children');
  assert.deepEqual(q.terms, ['vaccine', 'autism', 'children']);
});

test('single-letter terms that carry meaning are kept (vitamin D, type 2)', () => {
  assert.deepEqual(buildQuery('Vitamin D lowers type 2 diabetes risk').terms, ['vitamin', 'd', 'lower', 'type', '2', 'diabete', 'risk']);
  assert.equal(buildQuery("It's known that vitamin C helps colds").query, 'vitamin c helps colds');
});

test('ranking separates vitamin D from vitamin A papers', async () => {
  const { rankEvidence } = await import('../src/core/pipeline.ts');
  const ranked = rankEvidence(
    [
      item({ id: 'a', title: 'Vitamin A supplementation and respiratory infections in children' }),
      item({ id: 'd', title: 'Vitamin D supplementation and respiratory infections in children' }),
    ],
    buildQuery('Vitamin D supplements reduce respiratory infections').terms,
    2026,
  );
  assert.equal(ranked[0].id, 'd');
  assert.ok(ranked[0].relevance > ranked[1].relevance);
});

test('stem handles simple plurals without mangling -us/-is/-ss words', () => {
  assert.equal(stem('studies'), 'study');
  assert.equal(stem('infections'), 'infection');
  assert.equal(stem('virus'), 'virus');
  assert.equal(stem('analysis'), 'analysis');
  assert.equal(stem('stress'), 'stress');
});

test('stripTags removes markup and decodes entities into plain text', () => {
  assert.equal(stripTags('<h4>A</h4>B &amp; C &lt;script&gt; &#65;&#x42;'), 'A B & C <script> AB');
  assert.equal(stripTags('&#0; &#99999999;'), '');
});

test('normalizeDoi accepts URL and prefix forms and rejects junk', () => {
  assert.equal(normalizeDoi('https://doi.org/10.1136/BMJ.I6583'), '10.1136/bmj.i6583');
  assert.equal(normalizeDoi('doi:10.1000/xyz'), '10.1000/xyz');
  assert.equal(normalizeDoi('not a doi'), null);
  assert.equal(normalizeDoi(null), null);
});

test('dedupe merges by DOI and by title, keeping retraction flags and sources', () => {
  const merged = dedupe([
    item({ id: 'doi:10.1/a', doi: '10.1/a', title: 'Same Paper', citationCount: 5, foundIn: ['openalex'] }),
    item({ id: 'europepmc:1', doi: '10.1/A', title: 'Same paper.', citationCount: 9, isRetracted: true, abstract: 'long abstract', foundIn: ['europepmc'] }),
    item({ id: 's2:1', title: 'SAME PAPER', foundIn: ['semanticscholar'] }),
    item({ id: 's2:2', title: 'Different paper' }),
  ]);
  assert.equal(merged.length, 2);
  const m = merged[0];
  assert.equal(m.citationCount, 9);
  assert.equal(m.isRetracted, true);
  assert.equal(m.abstract, 'long abstract');
  assert.deepEqual(m.foundIn.sort(), ['europepmc', 'openalex', 'semanticscholar']);
});

test('dedupe: a peer-reviewed record overrides a preprint flag', () => {
  const [m] = dedupe([item({ title: 'P', isPreprint: true }), item({ title: 'P', isPreprint: false })]);
  assert.equal(m.isPreprint, false);
});

test('bm25 ranks the matching document above the unrelated one', () => {
  const s = bm25(['vitamin', 'infection'], [['vitamin', 'infection', 'trial'], ['graphene', 'battery']]);
  assert.ok(s[0] > 0 && s[1] === 0);
});

test('scoreAll reports coverage between 0 and 1', () => {
  const [a, b] = scoreAll(['vitamin', 'infection'], [['vitamin'], ['vitamin', 'infection']]);
  assert.equal(a.coverage, 0.5);
  assert.equal(b.coverage, 1);
  assert.ok(b.relevance > a.relevance);
});

test('inferDesign prefers publication-type metadata over title keywords', () => {
  assert.deepEqual(inferDesign(item({ publicationTypes: ['meta-analysis', 'journal article'] })), { design: 'meta-analysis', basis: 'publication-type' });
  assert.deepEqual(inferDesign(item({ title: 'A randomised placebo trial of X' })), { design: 'rct', basis: 'title-keywords' });
  assert.deepEqual(inferDesign(item({ publicationTypes: ['article'] })), { design: 'primary-study', basis: 'publication-type' });
  assert.deepEqual(inferDesign(item({})), { design: 'unknown', basis: 'none' });
});

test('computeSignals flags retraction, preprints, age and missing abstracts', () => {
  const s = computeSignals(item({ isRetracted: true, isPreprint: true, year: 2000, citationCount: 1234 }), 'unknown', 'none', 2026);
  const keys = s.map((x) => x.key);
  assert.deepEqual(keys, ['retracted', 'preprint', 'older', 'citations', 'no-abstract']);
  assert.equal(s[0].tone, 'warning');
  assert.match(s[3].label, /1,234/);
});

test('contentTerms is stable and de-duplicated', () => {
  assert.deepEqual(contentTerms('Infections, infection and INFECTIONS'), ['infection']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuery, validateClaim } from '../src/core/claim.ts';
import { dedupe, normalizeDoi } from '../src/core/dedupe.ts';
import { analyzeClaim } from '../src/core/concepts.ts';
import { bm25, scoreRecords } from '../src/core/relevance.ts';
import { computeSignals, inferDesign } from '../src/core/signals.ts';
import { contentTerms, stem, stripTags } from '../src/core/text.ts';
import type { EvidenceItem } from '../src/core/types.ts';

function item(p: Partial<EvidenceItem>): EvidenceItem {
  return {
    id: 'x:1', title: 'Untitled', abstract: null, abstractSource: null, year: null, doi: null, pmid: null, pmcid: null, url: null, venue: null,
    authors: [], citationCount: null, isOpenAccess: null, publicationTypes: [], isRetracted: null, isPreprint: null, foundIn: ['openalex'],
    sourceRecords: [{ source: p.foundIn?.[0] ?? 'openalex', id: p.id ?? 'x:1', url: null }], conflicts: [], similar: [], ...p,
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

test('buildQuery drops stop-words, framing and direction words but keeps topical terms', () => {
  const q = buildQuery('Is it true that vaccines cause autism in children?');
  assert.equal(q.query, 'vaccines autism children');
  assert.deepEqual(q.terms, ['vaccin', 'autism', 'children']);
});

test('single-letter terms that carry meaning are kept as phrases (vitamin D, type 2)', () => {
  const q = buildQuery('Vitamin D lowers type 2 diabetes risk');
  assert.equal(q.query, 'vitamin d type 2 diabetes');
  assert.deepEqual(q.analysis.ignored, ['risk']);
  assert.equal(buildQuery("It's known that vitamin C helps colds").query, 'vitamin c colds');
});

test('ranking separates vitamin D from vitamin A papers', async () => {
  const { rankEvidence } = await import('../src/core/pipeline.ts');
  const ranked = rankEvidence(
    [
      item({ id: 'a', title: 'Vitamin A supplementation and respiratory infections in children' }),
      item({ id: 'd', title: 'Vitamin D supplementation and respiratory infections in children' }),
    ],
    'Vitamin D supplements reduce respiratory infections',
    2026,
  );
  // "vitamin d" is matched as a phrase, so the vitamin A paper fails the exposure match:
  // it is listed last, marked as only possibly related.
  assert.deepEqual(ranked.map((r) => r.id), ['d', 'a']);
  assert.equal(ranked[0].match.meetsMinimum, true);
  assert.equal(ranked[1].match.meetsMinimum, false);
  assert.equal(ranked[1].match.tier, 'weak');
  assert.match(ranked[1].match.reasons[0], /does not mention the exposure/);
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
  const T = 'Vitamin D and respiratory infection: a trial';
  const merged = dedupe([
    item({ id: 'doi:10.1000/a', doi: '10.1000/a', title: T, citationCount: 5, foundIn: ['openalex'] }),
    item({ id: 'europepmc:1', doi: '10.1000/A', title: T.toUpperCase() + '.', citationCount: 9, isRetracted: true, abstract: 'long abstract', abstractSource: 'europepmc', foundIn: ['europepmc'] }),
    item({ id: 's2:1', title: `The ${T}`, foundIn: ['semanticscholar'] }),
    item({ id: 's2:2', title: 'Different paper' }),
  ]);
  assert.equal(merged.length, 2);
  const m = merged[0];
  assert.equal(m.citationCount, 9);
  assert.equal(m.isRetracted, true);
  assert.equal(m.abstract, 'long abstract');
  assert.equal(m.abstractSource, 'europepmc');
  assert.deepEqual(m.foundIn.sort(), ['europepmc', 'openalex', 'semanticscholar']);
  assert.equal(m.sourceRecords.length, 3);
});

test('dedupe: sources disagreeing on preprint status give "unknown" and a recorded conflict', () => {
  const [m] = dedupe([
    item({ doi: '10.1000/p', title: 'A paper', isPreprint: true, foundIn: ['openalex'] }),
    item({ doi: '10.1000/P', title: 'A paper', isPreprint: false, foundIn: ['europepmc'] }),
  ]);
  assert.equal(m.isPreprint, null);
  assert.equal(m.conflicts[0].field, 'preprint');
});

test('bm25 ranks the matching document above the unrelated one', () => {
  const s = bm25(['vitamin', 'infection'], [['vitamin', 'infection', 'trial'], ['graphene', 'battery']]);
  assert.ok(s[0] > 0 && s[1] === 0);
});

test('scoreRecords reports coverage between 0 and 1 and ranks fuller matches higher', () => {
  const a = analyzeClaim('Vitamin K reduces infections');
  const [x, y] = scoreRecords(a, [{ title: 'Vitamin K in bone health', abstract: null }, { title: 'Vitamin K and infections', abstract: null }]);
  assert.equal(x.keep, false); // exposure only: fails the minimum-match rule
  assert.equal(y.coverage, 1);
  assert.ok(y.relevance > x.relevance);
});

test('inferDesign prefers publication-type metadata over title keywords', () => {
  assert.deepEqual(inferDesign(item({ publicationTypes: ['meta-analysis', 'journal article'] })), { design: 'meta-analysis', basis: 'publication-type' });
  assert.deepEqual(inferDesign(item({ title: 'A randomised placebo trial of X' })), { design: 'rct', basis: 'title-keywords' });
  // A generic "article" type is a document type, not a study design.
  assert.deepEqual(inferDesign(item({ publicationTypes: ['article'] })), { design: 'unknown', basis: 'none' });
  assert.deepEqual(inferDesign(item({})), { design: 'unknown', basis: 'none' });
});

test('computeSignals flags retraction, preprints, age and missing abstracts', () => {
  const s = computeSignals(item({ isRetracted: true, isPreprint: true, year: 2000, citationCount: 1234 }), 'unknown', 'none', 2026);
  const keys = s.map((x) => x.key);
  assert.deepEqual(keys, ['retracted', 'preprint', 'older', 'citations', 'no-abstract']);
  assert.equal(s[0].tone, 'warning');
  assert.match(s[3].label, /1,234/);
});

test('stripTags also removes markup that a source double-encoded', () => {
  assert.equal(stripTags('&lt;i&gt;In vivo&lt;/i&gt; effects of coffee'), 'In vivo effects of coffee');
});

test('contentTerms is stable and de-duplicated', () => {
  assert.deepEqual(contentTerms('Infections, infection and INFECTIONS'), ['infection']);
});

test('ranking blends the providers\' own order with topical relevance (methodology 0.4.0)', async () => {
  const { rankEvidence, withProviderRank, providerSignal } = await import('../src/core/pipeline.ts');
  const base = (n: number, title: string, abstract: string) => ({
    id: `openalex:W${n}`, title, abstract, abstractSource: 'openalex' as const, year: 2020, doi: null, pmid: null, pmcid: null, url: null, venue: null,
    authors: [], citationCount: null, isOpenAccess: null, publicationTypes: [], isRetracted: null, isPreprint: null,
    foundIn: ['openalex' as const], sourceRecords: [{ source: 'openalex' as const, id: `W${n}`, url: null }], conflicts: [], similar: [],
  });
  const text = 'Vitamin D supplementation and respiratory infections in adults.';
  const items = withProviderRank([base(1, 'Vitamin D and respiratory infections: trial A', text), base(2, 'Vitamin D and respiratory infections: trial B', text)]);
  assert.equal(items[0].sourceRecords[0].rank, 1);
  assert.equal(providerSignal(items[0]), 1);
  assert.ok(providerSignal(items[1]) < 1 && providerSignal(items[1]) > 0.9);
  // Equal topical relevance: the provider's own order decides, not the title.
  const ranked = rankEvidence([...items].reverse(), 'Vitamin D supplements reduce respiratory infections', 2026);
  assert.deepEqual(ranked.map((r) => r.id), ['openalex:W1', 'openalex:W2']);
  // Without provider positions the signal is 0, never an error.
  assert.equal(providerSignal({ ...items[0], sourceRecords: [] }), 0);
});

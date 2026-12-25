// Checks the evaluation metrics on hand-computed examples, so reported numbers can be trusted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bm25Index, classification, ranking, type Label } from '../eval/metrics.ts';

test('classification: confusion matrix, per-class P/R/F1, coverage and sign errors', () => {
  const pairs: Array<{ gold: Label; pred: Label }> = [
    { gold: 'SUPPORT', pred: 'SUPPORT' },
    { gold: 'SUPPORT', pred: 'NOINFO' },
    { gold: 'SUPPORT', pred: 'CONTRADICT' },
    { gold: 'CONTRADICT', pred: 'CONTRADICT' },
    { gold: 'NOINFO', pred: 'NOINFO' },
    { gold: 'NOINFO', pred: 'SUPPORT' },
  ];
  const r = classification(pairs);
  assert.equal(r.n, 6);
  assert.equal(r.confusion.SUPPORT.CONTRADICT, 1);
  assert.equal(r.accuracy, 3 / 6);
  // SUPPORT: tp 1, predicted 2, gold 3
  assert.equal(r.perClass.SUPPORT.precision, 0.5);
  assert.equal(r.perClass.SUPPORT.recall, 1 / 3);
  assert.ok(Math.abs((r.perClass.SUPPORT.f1 ?? 0) - 0.4) < 1e-12);
  // CONTRADICT: tp 1, predicted 2, gold 1
  assert.equal(r.perClass.CONTRADICT.precision, 0.5);
  assert.equal(r.perClass.CONTRADICT.recall, 1);
  assert.equal(r.coverage, 4 / 6);
  assert.equal(r.directionalPrecision, 2 / 4);
  assert.equal(r.signErrors, 1);
});

test('classification: undefined precision is null, not zero', () => {
  const r = classification([{ gold: 'SUPPORT', pred: 'NOINFO' }]);
  assert.equal(r.perClass.SUPPORT.precision, null);
  assert.equal(r.perClass.SUPPORT.recall, 0);
  assert.equal(r.directionalPrecision, null);
});

test('ranking: recall@k, MRR and nDCG@10', () => {
  const r = ranking(
    [
      { ranked: ['a', 'x', 'b'], gold: new Set(['a', 'b']) },
      { ranked: ['y', 'z', 'c'], gold: new Set(['c']) },
    ],
    [1, 3],
    20,
  );
  assert.equal(r.recallAt[1], (0.5 + 0) / 2);
  assert.equal(r.recallAt[3], 1);
  assert.equal(r.mrr, (1 + 1 / 3) / 2);
  const q1 = (1 + 1 / Math.log2(4)) / (1 + 1 / Math.log2(3));
  const q2 = 1 / Math.log2(4);
  assert.ok(Math.abs(r.ndcg10 - (q1 + q2) / 2) < 1e-12);
});

test('Bm25Index ranks the document with the rarer matching term first', () => {
  const idx = new Bm25Index([['common', 'rare'], ['common', 'other'], ['common', 'thing']]);
  assert.deepEqual(idx.search(['common', 'rare'], 2)[0], 0);
  assert.deepEqual(idx.search(['absent'], 5), []);
});

test('paired randomization test: identical samples give p = 1, a consistent shift gives a small p, and it is deterministic', async () => {
  const { pairedRandomization } = await import('../eval/metrics.ts');
  const a = Array.from({ length: 40 }, (_, i) => (i % 5) / 5);
  assert.equal(pairedRandomization(a, a).p, 1);
  const shifted = a.map((x) => x + 0.1);
  const r = pairedRandomization(shifted, a, 2000, 7);
  assert.ok(Math.abs(r.diff - 0.1) < 1e-9);
  assert.ok(r.p < 0.01);
  assert.deepEqual(pairedRandomization(shifted, a, 2000, 7), r);
  assert.throws(() => pairedRandomization([1], [1, 2]));
});

test('streaming QueryBm25 ranks exactly like Bm25Index', async () => {
  const { Bm25Index, QueryBm25 } = await import('../eval/metrics.ts');
  const docs = [['coffe', 'liver', 'cancer'], ['coffe', 'coffe', 'sleep'], ['liver', 'diseas'], ['cancer', 'risk', 'liver', 'liver'], ['tea']];
  const queries = [['coffe', 'liver'], ['cancer', 'risk'], ['absent']];
  const full = new Bm25Index(docs);
  const stream = new QueryBm25(queries);
  for (const d of docs) stream.add(d);
  for (const q of queries) assert.deepEqual(stream.search(q, 5), full.search(q, 5));
});

test('CSV parser handles quotes, doubled quotes, embedded commas and newlines, and rejects ragged rows', async () => {
  const { parseCsv } = await import('../eval/csv.ts');
  const rows = parseCsv('\ufeffid,text,label\r\n1,"a, ""quoted""\nline",Supports\n2,plain,Neutral\n');
  assert.deepEqual(rows, [{ id: '1', text: 'a, "quoted"\nline', label: 'Supports' }, { id: '2', text: 'plain', label: 'Neutral' }]);
  assert.throws(() => parseCsv('a,b\n1\n'));
  assert.throws(() => parseCsv('a\n"open'));
});

test('bootstrapCI: clustered, deterministic, brackets the estimate, null when undefined', async () => {
  const { bootstrapCI } = await import('../eval/metrics.ts');
  const groups = Array.from({ length: 50 }, (_, i) => [i % 4 === 0 ? 0 : 1, 1]);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
  const a = bootstrapCI(groups, mean, 1000, 3)!;
  const est = mean(groups.flat())!;
  assert.ok(a.low <= est && est <= a.high && a.low < a.high);
  assert.deepEqual(bootstrapCI(groups, mean, 1000, 3), a);
  assert.equal(bootstrapCI([[]], () => null), null);
});

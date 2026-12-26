// The everyday health claims set: shape, balance, blinding. No label may appear in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateClaim } from '../src/core/claim.ts';
import { countProgress, currentProgress } from '../eval/annotate/progress.ts';

const json = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const set = json('../eval/health-claims/claims.json');
const tasks = json('../web/data/health-claims-tasks.json');
const readings = json('../eval/health-claims/system-readings.json');

test('50 unique, valid claims with a rationale and two identified references each', () => {
  assert.equal(set.claims.length, 50);
  assert.equal(new Set(set.claims.map((c: any) => c.claim.toLowerCase())).size, 50);
  for (const c of set.claims) {
    assert.ok(validateClaim(c.claim).ok, c.claim);
    assert.ok(c.rationale.length > 20, c.id);
    assert.equal(c.references.length, 2, c.id);
    for (const r of c.references) {
      assert.match(r.pmid, /^\d+$/);
      assert.ok(r.title && r.year > 1900 && r.journal, `${c.id} ${r.pmid}`);
    }
  }
  for (const s of ['supported', 'contradicted', 'contested']) assert.ok(set.claims.filter((c: any) => c.samplingStratum === s).length >= 10, s);
  assert.ok(new Set(set.claims.map((c: any) => c.category)).size >= 8);
});

test('no human label is present, and the public task file carries nothing that could unblind a reviewer', () => {
  assert.equal(set.labels, null);
  for (const t of tasks.tasks) {
    assert.deepEqual(Object.keys(t).sort(), ['batch', 'claim', 'record', 'taskId']);
    assert.ok(!('abstract' in t.record), 'abstracts are not republished');
    assert.ok(readings.readings[t.taskId], t.taskId);
  }
  assert.equal(new Set(tasks.tasks.map((t: any) => t.taskId)).size, tasks.tasks.length);
  assert.equal(new Set(tasks.tasks.map((t: any) => t.claim)).size, 50);
});

test('the pairs are new, in 10 batches of 20 with each claim kept whole, and labelled ones are not marked by position', () => {
  const seen = new Set(json('../eval/health-claims/seen-pairs.json').taskIds);
  assert.ok(tasks.tasks.every((t: any) => !seen.has(t.taskId)), 'pairs whose readings the authors saw are left out');
  const batches = new Map<number, any[]>();
  for (const t of tasks.tasks) batches.set(t.batch, [...(batches.get(t.batch) ?? []), t]);
  assert.deepEqual([...batches.keys()].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const b of batches.values()) assert.deepEqual([b.length, new Set(b.map((t) => t.claim)).size], [20, 5]);
  const labelledAt = [0, 0, 0, 0];
  tasks.tasks.forEach((t: any, i: number) => { if (readings.readings[t.taskId].stance !== 'unclear') labelledAt[i % 4]++; });
  assert.ok(labelledAt.every((n) => n >= 5), `labelled pairs by position in their claim: ${labelledAt}`);
});

test('progress: the published counts match the label files in the repository', () => {
  assert.deepEqual(json('../web/data/annotation-progress.json'), currentProgress(), 'run node eval/annotate/progress.ts');
});

test('progress: counts people per paper, not files or repeated answers, and rejects unknown papers', () => {
  const set = { set: 's', version: '1', tasks: [{ taskId: 'a', batch: 1 }, { taskId: 'b', batch: 1 }, { taskId: 'c', batch: 2 }] };
  const by = (annotator: string, ...ids: string[]) => ids.map((taskId) => ({ taskId, annotator, label: 'nei' as const }));
  const p = countProgress(set, [by('x', 'a', 'a', 'b'), by('y', 'a')]);
  assert.deepEqual([p.reviewers, p.labelled, p.labelledByTwo], [2, 2, 1]);
  assert.deepEqual(p.batches, [{ batch: 1, papers: 2, labelled: 2, labelledByTwo: 1 }, { batch: 2, papers: 1, labelled: 0, labelledByTwo: 0 }]);
  assert.throws(() => countProgress(set, [by('x', 'zzz')]), /invalid label/);
});

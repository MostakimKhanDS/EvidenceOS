// The everyday health claims set: shape, balance, blinding. No label may appear in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateClaim } from '../src/core/claim.ts';
import { referencesFound } from '../eval/health-claims/run.ts';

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
    assert.deepEqual(Object.keys(t).sort(), ['claim', 'rank', 'record', 'taskId']);
    assert.ok(!('abstract' in t.record), 'abstracts are not republished');
    assert.ok(readings.readings[t.taskId], t.taskId);
  }
  assert.equal(new Set(tasks.tasks.map((t: any) => t.taskId)).size, tasks.tasks.length);
  assert.equal(new Set(tasks.tasks.map((t: any) => t.claim)).size, 50);
});

test('known-item matching uses PMID or DOI and respects the cut-off', () => {
  const ev = [{ pmid: null, doi: '10.1/A' }, { pmid: '2', doi: null }];
  const refs = [{ pmid: '1', doi: '10.1/a', title: '' }, { pmid: '2', doi: null, title: '' }];
  assert.equal(referencesFound(ev, refs, 1), 1);
  assert.equal(referencesFound(ev, refs, 2), 2);
});

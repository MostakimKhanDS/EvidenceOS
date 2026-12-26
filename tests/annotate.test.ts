// Agreement statistics checked against published worked examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cohensKappa, csvField, fleissKappa, report, type HumanLabel } from '../eval/annotate/agreement.ts';

const rep = (pairs: Array<[HumanLabel, HumanLabel, number]>) => {
  const a: HumanLabel[] = [], b: HumanLabel[] = [];
  for (const [x, y, n] of pairs) for (let i = 0; i < n; i++) { a.push(x); b.push(y); }
  return [a, b] as const;
};

test("Cohen's kappa matches the standard 2x2 example (Wikipedia: 20/5/10/15 -> 0.4)", () => {
  const [a, b] = rep([['support', 'support', 20], ['support', 'nei', 5], ['nei', 'support', 10], ['nei', 'nei', 15]]);
  assert.ok(Math.abs(cohensKappa(a, b)! - 0.4) < 1e-12);
  assert.equal(cohensKappa(['nei', 'nei'], ['nei', 'nei']), null);
  assert.throws(() => cohensKappa([], []));
});

test("Fleiss' kappa: perfect agreement is 1, and a hand-computed 3-rater case", () => {
  assert.equal(fleissKappa([['support', 'support'], ['nei', 'nei']]), 1);
  // items: [s,s,s], [s,s,n], [n,n,n], [c,n,n]; p = (5,1,6)/12; Pbar = (1 + 1/3 + 1 + 1/3)/4 = 2/3
  const k = fleissKappa([['support', 'support', 'support'], ['support', 'support', 'nei'], ['nei', 'nei', 'nei'], ['contradict', 'nei', 'nei']])!;
  const pe = (25 + 1 + 36) / 144;
  assert.ok(Math.abs(k - (2 / 3 - pe) / (1 - pe)) < 1e-12);
  assert.throws(() => fleissKappa([['support'], ['nei']]));
});

test('report: only items every annotator rated count; ties are excluded from the system comparison', () => {
  const tasks = ['t1', 't2', 't3'].map((taskId, i) => ({ taskId, claim: 'c', system: { stance: (['supports', 'unclear', 'contradicts'] as const)[i] } }));
  const r = report(tasks, [
    [{ taskId: 't1', annotator: 'a', label: 'support' }, { taskId: 't2', annotator: 'a', label: 'nei' }, { taskId: 't3', annotator: 'a', label: 'support' }],
    [{ taskId: 't1', annotator: 'b', label: 'support' }, { taskId: 't2', annotator: 'b', label: 'nei' }],
  ]);
  assert.equal(r.itemsRatedByAll, 2);
  assert.equal(r.percentAgreement, 1);
  assert.equal(r.kappa.kind, 'cohen');
  assert.equal(r.systemVsHumanMajority!.n, 2);
  assert.throws(() => report(tasks, [[{ taskId: 'x', annotator: 'a', label: 'nei' }]]));
  assert.throws(() => report(tasks, [[{ taskId: 't1', annotator: 'a', label: 'maybe' as HumanLabel }]]));
});

test('report: disagreements are listed with notes, pairs are scored, and one person cannot be two reviewers', () => {
  const tasks = ['t1', 't2'].map((taskId) => ({ taskId, claim: 'c' }));
  const a = [{ taskId: 't1', annotator: 'a', label: 'support' as const, notes: 'clear trial' }, { taskId: 't2', annotator: 'a', label: 'nei' as const }];
  const b = [{ taskId: 't1', annotator: 'b', label: 'nei' as const }, { taskId: 't2', annotator: 'b', label: 'nei' as const }];
  const r = report(tasks, [a, b]);
  assert.deepEqual(r.disagreements.map((d) => [d.taskId, d.labels, d.notes.a]), [['t1', { a: 'support', b: 'nei' }, 'clear trial']]);
  assert.equal(r.pairwise[0].items, 2);
  assert.equal(r.pairwise[0].agreement, 0.5);
  assert.equal(r.systemVsHumanMajority, null); // blinded task files carry no reading
  assert.throws(() => report(tasks, [a, a]), /same annotator/);
});

test('CSV fields are quoted and cannot run as spreadsheet formulas', () => {
  assert.equal(csvField('a "b", c'), '"a ""b"", c"');
  assert.equal(csvField('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
});

test('report: how often people agree with an EvidenceOS label, with reversed and unfounded labels apart', () => {
  const stances = ['supports', 'supports', 'contradicts', 'unclear', 'unclear'] as const;
  const tasks = stances.map((stance, i) => ({ taskId: `t${i}`, claim: 'c', system: { stance } }));
  const people = ['support', 'nei', 'support', 'nei', 'support'] as const;
  const file = (annotator: string) => people.map((label, i) => ({ taskId: `t${i}`, annotator, label }));
  const { systemLabels: s } = report(tasks, [file('a'), file('b')]);
  assert.deepEqual([s.given, s.correct, s.reversed, s.noSuchFindingAccordingToPeople, s.unclear, s.unclearButPeopleFoundAResult], [3, 1, 1, 1, 2, 1]);
  assert.ok(s.precision95!.low < 0.1 && s.precision95!.high > 0.75, 'three labels say very little');
});

// Inter-annotator agreement and system-vs-human scores for EvidenceOS annotation files.
//
//   node eval/annotate/agreement.ts tasks.jsonl alice.jsonl bob.jsonl [carol.jsonl ...]
//
// Reads the task file (from make-tasks.ts) and one export per annotator (from annotate.html). Reports
// percent agreement, Cohen's kappa (two annotators) or Fleiss' kappa (three or more) on items every
// annotator labelled, then compares EvidenceOS's reading with the human majority label (ties excluded).
// Writes nothing; prints a JSON report. It never creates labels.

import { readFileSync } from 'node:fs';
import { classification, type Label } from '../metrics.ts';

export const HUMAN_LABELS = ['support', 'contradict', 'nei'] as const;
export type HumanLabel = (typeof HUMAN_LABELS)[number];
export interface Task { taskId: string; claim: string; system: { stance: 'supports' | 'contradicts' | 'unclear' } }
export interface Annotation { taskId: string; annotator: string; label: HumanLabel; notes?: string }

/** Cohen's kappa for two raters over the same items. Null when expected agreement is 1 (undefined). */
export function cohensKappa(a: HumanLabel[], b: HumanLabel[]): number | null {
  if (a.length !== b.length || a.length === 0) throw new Error('need two equal, non-empty rating lists');
  const n = a.length;
  const po = a.filter((x, i) => x === b[i]).length / n;
  const pe = HUMAN_LABELS.reduce((s, l) => s + (a.filter((x) => x === l).length / n) * (b.filter((x) => x === l).length / n), 0);
  return pe === 1 ? null : (po - pe) / (1 - pe);
}

/** Fleiss' kappa: items × raters, every item rated by the same number of raters (>= 2). */
export function fleissKappa(items: HumanLabel[][]): number | null {
  if (!items.length) throw new Error('no items');
  const r = items[0].length;
  if (r < 2 || items.some((x) => x.length !== r)) throw new Error('every item needs the same number (>= 2) of ratings');
  const N = items.length;
  const counts = items.map((x) => HUMAN_LABELS.map((l) => x.filter((y) => y === l).length));
  const p = HUMAN_LABELS.map((_, j) => counts.reduce((s, c) => s + c[j], 0) / (N * r));
  const Pbar = counts.reduce((s, c) => s + (c.reduce((t, k) => t + k * k, 0) - r) / (r * (r - 1)), 0) / N;
  const Pe = p.reduce((s, x) => s + x * x, 0);
  return Pe === 1 ? null : (Pbar - Pe) / (1 - Pe);
}

const toLabel: Record<HumanLabel, Label> = { support: 'SUPPORT', contradict: 'CONTRADICT', nei: 'NOINFO' };
const sysLabel = (s: Task['system']['stance']): Label => (s === 'supports' ? 'SUPPORT' : s === 'contradicts' ? 'CONTRADICT' : 'NOINFO');

export function readJsonl<T>(path: string): T[] {
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l) as T; } catch { throw new Error(`${path}: line ${i + 1} is not JSON`); }
  });
}

export function report(tasks: Task[], files: Annotation[][]) {
  const byTask = new Map(tasks.map((t) => [t.taskId, t]));
  const perAnnotator = files.map((f) => {
    const m = new Map<string, HumanLabel>();
    for (const a of f) {
      if (!byTask.has(a.taskId)) throw new Error(`annotation for unknown task ${a.taskId}`);
      if (!HUMAN_LABELS.includes(a.label)) throw new Error(`invalid label ${JSON.stringify(a.label)}`);
      m.set(a.taskId, a.label); // the last answer for a task counts
    }
    return m;
  });
  const common = tasks.map((t) => t.taskId).filter((id) => perAnnotator.every((m) => m.has(id)));
  const ratings = common.map((id) => perAnnotator.map((m) => m.get(id)!));
  const agreement = ratings.length ? ratings.filter((r) => r.every((x) => x === r[0])).length / ratings.length : null;
  const kappa = ratings.length === 0 || files.length < 2 ? null : files.length === 2 ? cohensKappa(ratings.map((r) => r[0]), ratings.map((r) => r[1])) : fleissKappa(ratings);
  const majority = common.flatMap((id, i) => {
    const counts = HUMAN_LABELS.map((l) => ratings[i].filter((x) => x === l).length);
    const top = Math.max(...counts);
    return counts.filter((c) => c === top).length === 1 ? [{ id, label: HUMAN_LABELS[counts.indexOf(top)] }] : [];
  });
  const system = classification(majority.map(({ id, label }) => ({ gold: toLabel[label], pred: sysLabel(byTask.get(id)!.system.stance) })));
  return {
    annotators: files.length, tasks: tasks.length, itemsRatedByAll: common.length, percentAgreement: agreement,
    kappa: { kind: files.length === 2 ? 'cohen' : files.length > 2 ? 'fleiss' : null, value: kappa },
    majorityItems: majority.length, tiesExcluded: common.length - majority.length, systemVsHumanMajority: system,
  };
}

if (import.meta.main) {
  const [tasksPath, ...annPaths] = process.argv.slice(2);
  if (!tasksPath || annPaths.length < 1) {
    console.error('usage: node eval/annotate/agreement.ts tasks.jsonl annotator1.jsonl [annotator2.jsonl ...]');
    process.exit(2);
  }
  console.log(JSON.stringify(report(readJsonl<Task>(tasksPath), annPaths.map((p) => readJsonl<Annotation>(p))), null, 2));
}

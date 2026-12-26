// Counts the human labels in eval/health-claims/labels/ into web/data/annotation-progress.json, which the
// Contribute page shows. It holds counts only: no labels, no notes and no reviewer names.
//
//   node eval/annotate/progress.ts

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { HUMAN_LABELS, readJsonl, type Annotation } from './agreement.ts';

export const REVIEWERS_NEEDED = 2;
export interface Progress { set: string; version: string; papers: number; reviewers: number; labelled: number; labelledByTwo: number; batches: Array<{ batch: number; papers: number; labelled: number; labelledByTwo: number }> }

export function countProgress(set: { set: string; version: string; tasks: Array<{ taskId: string; batch: number }> }, files: Annotation[][]): Progress {
  const known = new Set(set.tasks.map((t) => t.taskId));
  const by = new Map<string, Set<string>>();
  for (const a of files.flat()) {
    if (!known.has(a.taskId) || !HUMAN_LABELS.includes(a.label) || !a.annotator) throw new Error(`invalid label for ${a.taskId}`);
    by.set(a.taskId, (by.get(a.taskId) ?? new Set()).add(a.annotator));
  }
  const count = (tasks: Array<{ taskId: string }>, atLeast: number) => tasks.filter((t) => (by.get(t.taskId)?.size ?? 0) >= atLeast).length;
  const numbers = [...new Set(set.tasks.map((t) => t.batch))].sort((a, b) => a - b);
  return {
    set: set.set, version: set.version, papers: set.tasks.length, reviewers: new Set(files.flat().map((a) => a.annotator)).size,
    labelled: count(set.tasks, 1), labelledByTwo: count(set.tasks, REVIEWERS_NEEDED),
    batches: numbers.map((batch) => { const t = set.tasks.filter((x) => x.batch === batch); return { batch, papers: t.length, labelled: count(t, 1), labelledByTwo: count(t, REVIEWERS_NEEDED) }; }),
  };
}

/** The progress implied by the files in the repository now. */
export function currentProgress(): Progress {
  const dir = new URL('../health-claims/labels/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => readJsonl<Annotation>(new URL(f, dir)));
  return countProgress(JSON.parse(readFileSync(new URL('../../web/data/health-claims-tasks.json', import.meta.url), 'utf8')), files);
}

if (import.meta.main) {
  const p = currentProgress();
  writeFileSync(new URL('../../web/data/annotation-progress.json', import.meta.url), JSON.stringify(p, null, 1) + '\n');
  console.log(`${p.labelledByTwo} of ${p.papers} papers labelled by ${REVIEWERS_NEEDED} reviewers; ${p.labelled} by at least one`);
}

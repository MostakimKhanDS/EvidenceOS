// Inter-annotator agreement and system-vs-human scores for EvidenceOS annotation files.
//
//   node eval/annotate/agreement.ts tasks.jsonl alice.jsonl bob.jsonl [carol.jsonl ...]
//        [--system eval/health-claims/system-readings.json] [--csv merged.csv]
//
// Reads the task file (from make-tasks.ts) and one export per annotator (from annotate.html). Reports
// percent agreement, Cohen's kappa (two annotators) or Fleiss' kappa (three or more) on items every
// annotator labelled, then compares EvidenceOS's reading with the human majority label (ties excluded).
// Lists every disagreement with the reviewers' notes, for discussion. --system supplies EvidenceOS's readings
// for task files that leave them out (blinding); --csv writes one row per task with an empty `adjudicated`
// column for people to fill in. Prints a JSON report. It never creates labels.

import { readFileSync, writeFileSync } from 'node:fs';
import { classification, type Label } from '../metrics.ts';
import { wilson } from '../stats.ts';

export const HUMAN_LABELS = ['support', 'contradict', 'nei'] as const;
export type HumanLabel = (typeof HUMAN_LABELS)[number];
export interface Task { taskId: string; claim: string; record?: { title?: string }; system?: { stance: 'supports' | 'contradicts' | 'unclear' } }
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
const sysLabel = (s: 'supports' | 'contradicts' | 'unclear'): Label => (s === 'supports' ? 'SUPPORT' : s === 'contradicts' ? 'CONTRADICT' : 'NOINFO');

/** One field of a CSV row. A leading =, +, - or @ would run as a formula in a spreadsheet, so it is defused. */
export function csvField(v: unknown): string {
  const s = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
}

/** Reads one JSON object per line, or a { tasks: [...] } file. */
export function readTasks(path: string): Task[] {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { tasks?: Task[] };
    if (Array.isArray(j.tasks)) return j.tasks;
  } catch { /* one object per line */ }
  return readJsonl<Task>(path);
}

export function readJsonl<T>(path: string | URL): T[] {
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l) as T; } catch { throw new Error(`${String(path)}: line ${i + 1} is not JSON`); }
  });
}

export function report(tasks: Task[], files: Annotation[][]) {
  const ids = files.map((f) => new Set(f.map((a) => a.annotator)));
  if (ids.some((s) => s.size > 1)) throw new Error('a file holds labels from more than one annotator');
  const names = ids.map((s, i) => [...s][0] ?? `annotator${i + 1}`);
  if (new Set(names).size !== names.length) throw new Error('two files come from the same annotator: agreement needs independent reviewers');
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
  const notes = files.map((f) => new Map(f.map((a) => [a.taskId, a.notes ?? ''])));
  const rows = tasks.filter((t) => perAnnotator.some((m) => m.has(t.taskId))).map((t) => ({
    taskId: t.taskId, claim: t.claim, title: t.record?.title ?? '',
    labels: Object.fromEntries(names.map((n, i) => [n, perAnnotator[i].get(t.taskId) ?? null])),
    notes: Object.fromEntries(names.map((n, i) => [n, notes[i].get(t.taskId) ?? ''])),
  }));
  const disagreements = rows.filter((r) => new Set(Object.values(r.labels).filter(Boolean)).size > 1);
  const pairwise = names.flatMap((a, i) => names.slice(i + 1).map((b, k) => {
    const j = i + 1 + k;
    const both = tasks.map((t) => t.taskId).filter((id) => perAnnotator[i].has(id) && perAnnotator[j].has(id));
    const [x, y] = [i, j].map((q) => both.map((id) => perAnnotator[q].get(id)!));
    return { annotators: [a, b], items: both.length, agreement: both.length ? x.filter((l, n) => l === y[n]).length / both.length : null, cohensKappa: both.length ? cohensKappa(x, y) : null };
  }));
  const withSystem = majority.filter(({ id }) => byTask.get(id)!.system);
  // The main question: when EvidenceOS says "agree" or "disagree", how often do people agree with it?
  const labelled = withSystem.filter(({ id }) => byTask.get(id)!.system!.stance !== 'unclear');
  const correct = labelled.filter(({ id, label }) => sysLabel(byTask.get(id)!.system!.stance) === toLabel[label]).length;
  const reversed = labelled.filter(({ id, label }) => label !== 'nei' && sysLabel(byTask.get(id)!.system!.stance) !== toLabel[label]).length;
  const silent = withSystem.filter(({ id }) => byTask.get(id)!.system!.stance === 'unclear');
  const systemLabels = {
    given: labelled.length, correct, reversed, noSuchFindingAccordingToPeople: labelled.length - correct - reversed, precision95: labelled.length ? wilson(correct, labelled.length) : null,
    unclear: silent.length, unclearButPeopleFoundAResult: silent.filter((x) => x.label !== 'nei').length,
  };
  const system = classification(withSystem.map(({ id, label }) => ({ gold: toLabel[label], pred: sysLabel(byTask.get(id)!.system!.stance) })));
  return {
    annotators: files.length, tasks: tasks.length, itemsRatedByAll: common.length, percentAgreement: agreement,
    kappa: { kind: files.length === 2 ? 'cohen' : files.length > 2 ? 'fleiss' : null, value: kappa },
    majorityItems: majority.length, tiesExcluded: common.length - majority.length, systemLabels, systemVsHumanMajority: withSystem.length ? system : null, pairwise, disagreements, rows,
  };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const option = (name: string) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv.splice(i, 2)[1]; };
  const [systemPath, csvPath] = [option('--system'), option('--csv')];
  const [tasksPath, ...annPaths] = argv;
  if (!tasksPath || annPaths.length < 1) {
    console.error('usage: node eval/annotate/agreement.ts tasks.jsonl annotator1.jsonl [annotator2.jsonl ...]');
    process.exit(2);
  }
  let tasks = readTasks(tasksPath);
  if (systemPath) {
    const { readings } = JSON.parse(readFileSync(systemPath, 'utf8')) as { readings: Record<string, NonNullable<Task['system']>> };
    tasks = tasks.map((t) => ({ ...t, system: readings[t.taskId] ?? t.system }));
  }
  const { rows, ...summary } = report(tasks, annPaths.map((p) => readJsonl<Annotation>(p)));
  console.log(JSON.stringify(summary, null, 2));
  if (csvPath) {
    const names = Object.keys(rows[0]?.labels ?? {});
    const head = ['taskId', 'claim', 'title', ...names, ...names.map((n) => `notes_${n}`), 'agree', 'adjudicated'];
    const body = rows.map((r) => {
      const given = Object.values(r.labels).filter(Boolean);
      return [r.taskId, r.claim, r.title, ...names.map((n) => r.labels[n]), ...names.map((n) => r.notes[n]), given.length < 2 ? '' : new Set(given).size === 1 ? 'yes' : 'no', ''];
    });
    writeFileSync(csvPath, [head, ...body].map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n');
  }
}

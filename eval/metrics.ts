// Evaluation metrics. Pure functions, unit-tested in tests/eval-metrics.test.ts.

export type Label = 'SUPPORT' | 'CONTRADICT' | 'NOINFO';
export const LABELS: readonly Label[] = ['SUPPORT', 'CONTRADICT', 'NOINFO'];

export interface ClassReport {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  support: number;
  predicted: number;
}

export interface ClassificationReport {
  n: number;
  accuracy: number;
  /** confusion[gold][predicted] */
  confusion: Record<Label, Record<Label, number>>;
  perClass: Record<Label, ClassReport>;
  /** Mean F1 over SUPPORT and CONTRADICT, the two directional classes. */
  macroF1Directional: number;
  macroF1: number;
  /** Share of pairs given a directional label (SUPPORT or CONTRADICT). */
  coverage: number;
  /** Of directional predictions, share with exactly the gold label. Null when none were made. */
  directionalPrecision: number | null;
  /** SUPPORT predicted for CONTRADICT gold or vice versa: the most harmful error. */
  signErrors: number;
}

const ratio = (a: number, b: number): number | null => (b === 0 ? null : a / b);

function f1(p: number | null, r: number | null): number | null {
  if (p === null || r === null) return null;
  return p + r === 0 ? 0 : (2 * p * r) / (p + r);
}

export function classification(pairs: Array<{ gold: Label; pred: Label }>): ClassificationReport {
  const confusion = Object.fromEntries(LABELS.map((g) => [g, Object.fromEntries(LABELS.map((p) => [p, 0]))])) as Record<Label, Record<Label, number>>;
  for (const { gold, pred } of pairs) confusion[gold][pred]++;
  const perClass = {} as Record<Label, ClassReport>;
  for (const c of LABELS) {
    const tp = confusion[c][c];
    const predicted = LABELS.reduce((s, g) => s + confusion[g][c], 0);
    const support = LABELS.reduce((s, p) => s + confusion[c][p], 0);
    const precision = ratio(tp, predicted);
    const recall = ratio(tp, support);
    perClass[c] = { precision, recall, f1: f1(precision, recall), support, predicted };
  }
  const n = pairs.length;
  const correct = LABELS.reduce((s, c) => s + confusion[c][c], 0);
  const directional = pairs.filter((x) => x.pred !== 'NOINFO');
  const f = (c: Label) => perClass[c].f1 ?? 0;
  return {
    n,
    accuracy: n === 0 ? 0 : correct / n,
    confusion,
    perClass,
    macroF1Directional: (f('SUPPORT') + f('CONTRADICT')) / 2,
    macroF1: (f('SUPPORT') + f('CONTRADICT') + f('NOINFO')) / 3,
    coverage: n === 0 ? 0 : directional.length / n,
    directionalPrecision: ratio(directional.filter((x) => x.pred === x.gold).length, directional.length),
    signErrors: confusion.SUPPORT.CONTRADICT + confusion.CONTRADICT.SUPPORT,
  };
}

export interface RankingReport {
  queries: number;
  recallAt: Record<number, number>;
  /** Mean reciprocal rank of the first relevant document, cut off at `cutoff`. */
  mrr: number;
  ndcg10: number;
}

/** `ranked` is the system's ordered doc ids; `gold` the relevant ids. Recall is per query, then averaged. */
export function ranking(runs: Array<{ ranked: string[]; gold: Set<string> }>, ks: number[], cutoff: number): RankingReport {
  const recallAt: Record<number, number> = {};
  for (const k of ks) {
    recallAt[k] = mean(runs.map((r) => r.ranked.slice(0, k).filter((d) => r.gold.has(d)).length / r.gold.size));
  }
  const mrr = mean(
    runs.map((r) => {
      const i = r.ranked.slice(0, cutoff).findIndex((d) => r.gold.has(d));
      return i < 0 ? 0 : 1 / (i + 1);
    }),
  );
  const ndcg10 = mean(
    runs.map((r) => {
      const dcg = r.ranked.slice(0, 10).reduce((s, d, i) => s + (r.gold.has(d) ? 1 / Math.log2(i + 2) : 0), 0);
      let ideal = 0;
      for (let i = 0; i < Math.min(10, r.gold.size); i++) ideal += 1 / Math.log2(i + 2);
      return ideal === 0 ? 0 : dcg / ideal;
    }),
  );
  return { queries: runs.length, recallAt, mrr, ndcg10 };
}

export function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** Simple inverted-index Okapi BM25 for a fixed corpus (baseline retriever). */
export class Bm25Index {
  private readonly postings = new Map<string, Array<[number, number]>>();
  private readonly lengths: number[];
  private readonly avgdl: number;
  private readonly k1: number;
  private readonly b: number;
  constructor(docs: string[][], k1 = 1.2, b = 0.75) {
    this.k1 = k1;
    this.b = b;
    this.lengths = docs.map((d) => d.length);
    this.avgdl = mean(this.lengths) || 1;
    docs.forEach((d, i) => {
      const tf = new Map<string, number>();
      for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const [t, f] of tf) {
        let p = this.postings.get(t);
        if (!p) this.postings.set(t, (p = []));
        p.push([i, f]);
      }
    });
  }
  /** Indices of the top `k` documents, best first (ties broken by index). */
  search(query: string[], k: number): number[] {
    const n = this.lengths.length;
    const scores = new Map<number, number>();
    for (const q of new Set(query)) {
      const p = this.postings.get(q);
      if (!p) continue;
      const idf = Math.log(1 + (n - p.length + 0.5) / (p.length + 0.5));
      for (const [i, f] of p) {
        const s = (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * this.lengths[i]) / this.avgdl));
        scores.set(i, (scores.get(i) ?? 0) + s);
      }
    }
    return [...scores].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, k).map(([i]) => i);
  }
}

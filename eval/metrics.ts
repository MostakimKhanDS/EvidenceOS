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
/** Per-query scores for one ranked list: recall at k, reciprocal rank (within cutoff), nDCG@10 with binary gains. */
export function perQuery(r: { ranked: string[]; gold: Set<string> }, ks: number[], cutoff: number): { recallAt: Record<number, number>; rr: number; ndcg10: number } {
  const recallAt: Record<number, number> = {};
  for (const k of ks) recallAt[k] = r.ranked.slice(0, k).filter((d) => r.gold.has(d)).length / r.gold.size;
  const i = r.ranked.slice(0, cutoff).findIndex((d) => r.gold.has(d));
  const dcg = r.ranked.slice(0, 10).reduce((s, d, j) => s + (r.gold.has(d) ? 1 / Math.log2(j + 2) : 0), 0);
  let ideal = 0;
  for (let j = 0; j < Math.min(10, r.gold.size); j++) ideal += 1 / Math.log2(j + 2);
  return { recallAt, rr: i < 0 ? 0 : 1 / (i + 1), ndcg10: ideal === 0 ? 0 : dcg / ideal };
}

export function ranking(runs: Array<{ ranked: string[]; gold: Set<string> }>, ks: number[], cutoff: number): RankingReport {
  const q = runs.map((r) => perQuery(r, ks, cutoff));
  const recallAt: Record<number, number> = {};
  for (const k of ks) recallAt[k] = mean(q.map((x) => x.recallAt[k]));
  return { queries: runs.length, recallAt, mrr: mean(q.map((x) => x.rr)), ndcg10: mean(q.map((x) => x.ndcg10)) };
}

/**
 * Two-sided paired randomization (sign-flip) test of mean(a) - mean(b) over the same queries.
 * Deterministic: a fixed-seed generator, so a run is reproducible. Returns the mean difference and p.
 */
export function pairedRandomization(a: number[], b: number[], iterations = 10000, seed = 1): { diff: number; p: number } {
  if (a.length !== b.length) throw new Error('paired samples must have equal length');
  const d = a.map((x, i) => x - b[i]);
  const observed = Math.abs(mean(d));
  let state = seed >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let extreme = 0;
  for (let it = 0; it < iterations; it++) {
    let s = 0;
    for (const x of d) s += rand() < 0.5 ? -x : x;
    if (Math.abs(s / (d.length || 1)) >= observed - 1e-12) extreme++;
  }
  return { diff: mean(d), p: (extreme + 1) / (iterations + 1) };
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

/**
 * Okapi BM25 for a large corpus streamed once, when the queries are known in advance: only postings
 * for query terms are kept. Same formula, parameters and tie-breaking as Bm25Index.
 */
export class QueryBm25 {
  private readonly vocab: Set<string>;
  private readonly postings = new Map<string, number[]>(); // flat [doc, tf, doc, tf, ...]
  private readonly lengths: number[] = [];
  private readonly k1: number;
  private readonly b: number;
  constructor(queries: string[][], k1 = 1.2, b = 0.75) {
    this.vocab = new Set(queries.flat());
    this.k1 = k1;
    this.b = b;
  }
  get size(): number {
    return this.lengths.length;
  }
  /** Adds the next document; returns its index. */
  add(terms: string[]): number {
    const i = this.lengths.length;
    this.lengths.push(terms.length);
    const tf = new Map<string, number>();
    for (const t of terms) if (this.vocab.has(t)) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const [t, f] of tf) {
      let p = this.postings.get(t);
      if (!p) this.postings.set(t, (p = []));
      p.push(i, f);
    }
    return i;
  }
  search(query: string[], k: number): number[] {
    const n = this.lengths.length;
    const avgdl = mean(this.lengths) || 1;
    const scores = new Map<number, number>();
    for (const q of new Set(query)) {
      const p = this.postings.get(q);
      if (!p) continue;
      const df = p.length / 2;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      for (let j = 0; j < p.length; j += 2) {
        const i = p[j];
        const f = p[j + 1];
        const s = (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * this.lengths[i]) / avgdl));
        scores.set(i, (scores.get(i) ?? 0) + s);
      }
    }
    return [...scores].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, k).map(([i]) => i);
  }
}

/**
 * Percentile bootstrap 95% interval for a statistic over groups (resampling whole groups, e.g. all pairs
 * of one claim, because pairs that share a claim are not independent). Deterministic for a given seed.
 * Returns null when the statistic is undefined on the original data.
 */
export function bootstrapCI<T>(groups: T[][], stat: (items: T[]) => number | null, iterations = 2000, seed = 1): { low: number; high: number } | null {
  if (stat(groups.flat()) === null || groups.length === 0) return null;
  let state = seed >>> 0;
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const values: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const sample: T[] = [];
    for (let g = 0; g < groups.length; g++) sample.push(...groups[Math.floor(rand() * groups.length)]);
    const v = stat(sample);
    if (v !== null) values.push(v);
  }
  if (!values.length) return null;
  values.sort((x, y) => x - y);
  const at = (q: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(q * values.length)))];
  return { low: at(0.025), high: at(0.975) };
}

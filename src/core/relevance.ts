// Lexical relevance: Okapi BM25 over the retrieved candidate set, combined with
// claim-term coverage. This measures topical overlap only. It says nothing about
// whether a source supports or refutes the claim.

export interface RelevanceScore {
  relevance: number;
  coverage: number;
}

export function bm25(queryTerms: string[], docs: string[][], k1 = 1.2, b = 0.75): number[] {
  const n = docs.length;
  if (n === 0 || queryTerms.length === 0) return docs.map(() => 0);
  const avgdl = docs.reduce((s, d) => s + d.length, 0) / n || 1;
  const uniqueQ = [...new Set(queryTerms)];
  const df = new Map<string, number>();
  const tfs = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    return tf;
  });
  for (const q of uniqueQ) df.set(q, tfs.filter((tf) => tf.has(q)).length);
  return tfs.map((tf, i) => {
    const dl = docs[i].length;
    let score = 0;
    for (const q of uniqueQ) {
      const f = tf.get(q) ?? 0;
      if (f === 0) continue;
      const d = df.get(q) ?? 0;
      const idf = Math.log(1 + (n - d + 0.5) / (d + 0.5));
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * dl) / avgdl));
    }
    return score;
  });
}

export function coverage(queryTerms: string[], doc: string[]): number {
  const uniqueQ = [...new Set(queryTerms)];
  if (uniqueQ.length === 0) return 0;
  const set = new Set(doc);
  return uniqueQ.filter((q) => set.has(q)).length / uniqueQ.length;
}

/** relevance = 0.6 * coverage + 0.4 * (bm25 / max bm25). Documented in docs/METHODOLOGY.md. */
export function scoreAll(queryTerms: string[], docs: string[][]): RelevanceScore[] {
  const raw = bm25(queryTerms, docs);
  const max = Math.max(0, ...raw);
  return docs.map((d, i) => {
    const cov = coverage(queryTerms, d);
    const norm = max > 0 ? raw[i] / max : 0;
    return { relevance: round(0.6 * cov + 0.4 * norm), coverage: round(cov) };
  });
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}

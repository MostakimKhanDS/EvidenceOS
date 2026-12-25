// Baselines shared by the evaluations, so every benchmark compares against the same thing.
import { keywordTokens, stem } from '../src/core/text.ts';
import type { Label } from './metrics.ts';

/** Naive keyword baseline: the "overlap plus negation word" approach EvidenceOS is meant to beat. */
export function keywordBaseline(claim: string, sentences: string[]): Label {
  const terms = new Set(keywordTokens(claim).map(stem));
  let best: string | null = null;
  let bestOverlap = 0;
  for (const s of sentences) {
    const st = new Set(keywordTokens(s).map(stem));
    const overlap = [...terms].filter((t) => st.has(t)).length / (terms.size || 1);
    if (overlap > bestOverlap) [best, bestOverlap] = [s, overlap];
  }
  if (!best || bestOverlap < 0.5) return 'NOINFO';
  const claimNeg = /\b(not|no|never|without|fails?)\b/i.test(claim);
  const sentNeg = /\b(not|no|never|without|fail(s|ed)?|neither|nor)\b/i.test(best);
  return claimNeg === sentNeg ? 'SUPPORT' : 'CONTRADICT';
}

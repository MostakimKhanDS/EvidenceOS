// Held-out finding-cue evaluation on HealthVer (Sarrouti et al. 2021): real-world COVID-19 health claims
// paired with evidence passages from the literature, each pair labelled Supports / Refutes / Neutral by
// annotators. Written independently of SciFact, and nothing in EvidenceOS was tuned on it.
//
//   node eval/fetch-healthver.ts && node eval/healthver.ts
//
// Protocol (fixed before the first run): the TEST split only (train and dev are not used at all). For each
// pair, the production claim analysis reads the claim and the production finding rules read the evidence
// passage as the abstract. "supports" -> Supports, "contradicts" -> Refutes, anything else -> Neutral.
// Baselines: the same keyword-overlap-plus-negation baseline as eval/scifact.ts, and always-Neutral.
// Uncertainty: 95% bootstrap intervals resampling whole claims (pairs of one claim are not independent).
// This measures stance reading of given passages only: no retrieval or ranking (HealthVer has no corpus).
// Writes eval/results/healthver.json and .md (git-ignored).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { analyzeClaim } from '../src/core/concepts.ts';
import { assessFinding, FINDINGS_METHOD, splitSentences } from '../src/core/findings.ts';
import { METHODOLOGY_VERSION } from '../src/core/pipeline.ts';
import { keywordBaseline } from './baselines.ts';
import { parseCsv } from './csv.ts';
import { bootstrapCI, classification, type Label } from './metrics.ts';

const ROOT = new URL('../', import.meta.url);
const OUT = new URL('eval/results/', ROOT);
const GOLD: Record<string, Label> = { Supports: 'SUPPORT', Refutes: 'CONTRADICT', Neutral: 'NOINFO' };

const rows = parseCsv(readFileSync(new URL('eval/data/healthver/healthver_test.csv', ROOT), 'utf8'));
type Pair = { claim: string; gold: Label; pred: Label; baseline: Label; direction: string | null; sentence: string | null; cue: string | null };
const pairs: Pair[] = [];
const analyses = new Map<string, ReturnType<typeof analyzeClaim>>();
for (const r of rows) {
  const gold = GOLD[r.label?.trim()];
  if (!gold) throw new Error(`unexpected label ${JSON.stringify(r.label)}`);
  const claim = r.claim.trim();
  let a = analyses.get(claim);
  if (!a) analyses.set(claim, (a = analyzeClaim(claim)));
  const evidence = r.evidence.trim();
  const f = assessFinding(a, { title: '', abstract: evidence, abstractSource: null, foundIn: [], isRetracted: null });
  const pred: Label = f.stance === 'supports' ? 'SUPPORT' : f.stance === 'contradicts' ? 'CONTRADICT' : 'NOINFO';
  pairs.push({ claim, gold, pred, baseline: keywordBaseline(claim, splitSentences(evidence).map((u) => u.text)), direction: a.direction, sentence: f.sentence, cue: f.cue });
}

const byClaim = [...Map.groupBy(pairs, (p) => p.claim).values()];
const precision = (ps: Pair[], key: 'pred' | 'baseline') => {
  const labelled = ps.filter((p) => p[key] !== 'NOINFO');
  return labelled.length ? labelled.filter((p) => p[key] === p.gold).length / labelled.length : null;
};
const coverage = (ps: Pair[], key: 'pred' | 'baseline') => ps.filter((p) => p[key] !== 'NOINFO').length / (ps.length || 1);
const ci = (key: 'pred' | 'baseline') => ({
  directionalPrecision: bootstrapCI(byClaim, (ps) => precision(ps, key)),
  coverage: bootstrapCI(byClaim, (ps) => coverage(ps, key)),
});

const git = (a: string[]) => { try { return execFileSync('git', a, { cwd: ROOT }).toString().trim(); } catch { return 'unknown'; } };
const result = {
  meta: {
    dataset: 'HealthVer (Sarrouti et al. 2021), test split', methodology: METHODOLOGY_VERSION, findingsMethod: FINDINGS_METHOD,
    commit: git(['rev-parse', '--short', 'HEAD']),
    srcDirty: git(['status', '--porcelain', '--', 'src', 'eval/healthver.ts', 'eval/baselines.ts', 'eval/metrics.ts', 'eval/csv.ts']) !== '',
    date: new Date().toISOString().slice(0, 10),
  },
  pairs: pairs.length, claims: byClaim.length,
  claimsWithDirection: byClaim.filter((ps) => ps[0].direction).length,
  evidenceos: classification(pairs.map((p) => ({ gold: p.gold, pred: p.pred }))),
  keywordBaseline: classification(pairs.map((p) => ({ gold: p.gold, pred: p.baseline }))),
  majority: classification(pairs.map((p) => ({ gold: p.gold, pred: 'NOINFO' as Label }))),
  intervals: { evidenceos: ci('pred'), keywordBaseline: ci('baseline') },
  signErrorExamples: pairs.filter((p) => (p.gold === 'SUPPORT' && p.pred === 'CONTRADICT') || (p.gold === 'CONTRADICT' && p.pred === 'SUPPORT')).slice(0, 10),
};
mkdirSync(OUT, { recursive: true });
writeFileSync(new URL('healthver.json', OUT), JSON.stringify(result, null, 1));
const f3 = (x: number | null) => (x === null ? 'n/a' : x.toFixed(3));
const e = result.evidenceos, k = result.keywordBaseline;
const md = `# HealthVer test (held out), commit ${result.meta.commit}${result.meta.srcDirty ? ' (src dirty)' : ''}

${result.pairs} pairs, ${result.claims} claims (${result.claimsWithDirection} with a recognised direction).

| System | Coverage | Precision when labelled (95% CI) | Sign errors | Accuracy |
|---|---|---|---|---|
| EvidenceOS | ${f3(e.coverage)} | ${f3(e.directionalPrecision)} (${f3(result.intervals.evidenceos.directionalPrecision?.low ?? null)}–${f3(result.intervals.evidenceos.directionalPrecision?.high ?? null)}) | ${e.signErrors} | ${f3(e.accuracy)} |
| Keyword baseline | ${f3(k.coverage)} | ${f3(k.directionalPrecision)} (${f3(result.intervals.keywordBaseline.directionalPrecision?.low ?? null)}–${f3(result.intervals.keywordBaseline.directionalPrecision?.high ?? null)}) | ${k.signErrors} | ${f3(k.accuracy)} |
| Always Neutral | 0 | n/a | 0 | ${f3(result.majority.accuracy)} |
`;
writeFileSync(new URL('healthver.md', OUT), md);
console.log(md);

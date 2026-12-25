// SciFact evaluation of EvidenceOS (see eval/README.md for the protocol).
//
//   node eval/scifact.ts --split train      # development split: look at errors here
//   node eval/scifact.ts --split dev        # held-out split: report, never tune on it
//
// Needs eval/data/scifact/data/*.jsonl (fetch with `node eval/fetch-scifact.ts`).
// Writes eval/results/scifact-<split>.json and .md (git-ignored).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { analyzeClaim, type ClaimAnalysis } from '../src/core/concepts.ts';
import { assessFinding, FINDINGS_METHOD } from '../src/core/findings.ts';
import { METHODOLOGY_VERSION, rankEvidence, withProviderRank } from '../src/core/pipeline.ts';
import { docTerms, keywordTokens, stem } from '../src/core/text.ts';
import type { EvidenceItem, FindingCue } from '../src/core/types.ts';
import { Bm25Index, classification, pairedRandomization, perQuery, ranking, type ClassificationReport, type Label } from './metrics.ts';

const ROOT = new URL('../', import.meta.url);
const DATA = new URL('eval/data/scifact/data/', ROOT);
const OUT = new URL('eval/results/', ROOT);
const POOL = 50; // candidate pool size, comparable to the ~45 records providers return per check
const KS = [1, 3, 5, 10, 20];

interface Doc { doc_id: number; title: string; abstract: string[] }
interface Claim { id: number; claim: string; evidence: Record<string, Array<{ sentences: number[]; label: 'SUPPORT' | 'CONTRADICT' }>>; cited_doc_ids: number[] }

function args(): { split: 'train' | 'dev' } {
  const i = process.argv.indexOf('--split');
  const split = process.argv[i + 1];
  if (split !== 'train' && split !== 'dev') {
    console.error('usage: node eval/scifact.ts --split train|dev   (the SciFact test split has no public labels)');
    process.exit(2);
  }
  return { split };
}

function jsonl<T>(name: string): T[] {
  return readFileSync(new URL(name, DATA), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as T);
}

const toLabel = (s: FindingCue['stance']): Label => (s === 'supports' ? 'SUPPORT' : s === 'contradicts' ? 'CONTRADICT' : 'NOINFO');

function item(d: Doc): EvidenceItem {
  const id = `doi:10.5555/scifact.${d.doc_id}`; // synthetic, unique DOIs so dedupe never merges corpus docs
  return {
    id, title: d.title, abstract: d.abstract.join(' '), abstractSource: null, year: null, doi: `10.5555/scifact.${d.doc_id}`,
    pmid: null, pmcid: null, url: null, venue: null, authors: [], citationCount: null, isOpenAccess: null, publicationTypes: [],
    isRetracted: null, isPreprint: null, foundIn: ['openalex'], sourceRecords: [{ source: 'openalex', id: String(d.doc_id), url: null }], conflicts: [], similar: [],
  };
}

// ---------- baselines ----------

/** Naive keyword baseline: the "overlap plus negation word" approach EvidenceOS is meant to beat. */
function keywordBaseline(claim: string, d: Doc): Label {
  const terms = new Set(keywordTokens(claim).map(stem));
  let best: string | null = null;
  let bestOverlap = 0;
  for (const s of d.abstract) {
    const st = new Set(keywordTokens(s).map(stem));
    const overlap = [...terms].filter((t) => st.has(t)).length / (terms.size || 1);
    if (overlap > bestOverlap) [best, bestOverlap] = [s, overlap];
  }
  if (!best || bestOverlap < 0.5) return 'NOINFO';
  const claimNeg = /\b(not|no|never|without|fails?)\b/i.test(claim);
  const sentNeg = /\b(not|no|never|without|fail(s|ed)?|neither|nor)\b/i.test(best);
  return claimNeg === sentNeg ? 'SUPPORT' : 'CONTRADICT';
}

// ---------- task A: finding cues on the gold-cited abstracts ----------

interface PairResult {
  claimId: number; claim: string; docId: number; gold: Label; pred: Label; baseline: Label;
  direction: string | null; directness: FindingCue['directness']; sentence: string | null; cue: string | null;
  rationaleHit: boolean | null; reasons: string[];
}

function taskA(claims: Claim[], corpus: Map<number, Doc>, analyses: Map<number, ClaimAnalysis>): PairResult[] {
  const out: PairResult[] = [];
  for (const c of claims) {
    const a = analyses.get(c.id)!;
    for (const docId of c.cited_doc_ids) {
      const d = corpus.get(docId);
      if (!d) continue;
      const ev = c.evidence[String(docId)];
      const gold: Label = ev?.length ? ev[0].label : 'NOINFO';
      const f = assessFinding(a, { title: d.title, abstract: d.abstract.join(' '), abstractSource: null, foundIn: [], isRetracted: null });
      const rationale = ev?.flatMap((e) => e.sentences.map((i) => d.abstract[i])) ?? [];
      const hit = f.sentence && rationale.length ? rationale.some((r) => r.includes(f.sentence!) || f.sentence!.includes(r.trim())) : null;
      out.push({
        claimId: c.id, claim: c.claim, docId, gold, pred: toLabel(f.stance), baseline: keywordBaseline(c.claim, d),
        direction: a.direction, directness: f.directness, sentence: f.sentence, cue: f.cue, rationaleHit: hit, reasons: f.reasons,
      });
    }
  }
  return out;
}

// ---------- task B: ranking a candidate pool ----------

interface RankResult {
  queries: number;
  bm25: ReturnType<typeof ranking>;
  evidenceos: ReturnType<typeof ranking>;
  goldInPool: number;
  goldTotal: number;
  goldKept: number;
  meanKept: number;
  meanMs: number;
  /** EvidenceOS minus BM25 per metric, with a two-sided paired randomization p-value (10,000 sign flips, fixed seed). */
  significance: Record<'ndcg10' | 'mrr' | 'recall10', { diff: number; p: number }>;
}

function taskB(claims: Claim[], docs: Doc[], analyses: Map<number, ClaimAnalysis>): RankResult {
  const index = new Bm25Index(docs.map((d) => docTerms(`${d.title} ${d.title} ${d.abstract.join(' ')}`)));
  const items = docs.map(item);
  const runsBm25: Array<{ ranked: string[]; gold: Set<string> }> = [];
  const runsEos: Array<{ ranked: string[]; gold: Set<string> }> = [];
  let goldInPool = 0, goldTotal = 0, goldKept = 0, kept = 0, ms = 0;
  const withEvidence = claims.filter((c) => Object.keys(c.evidence).length > 0);
  for (const c of withEvidence) {
    const gold = new Set(Object.keys(c.evidence).map((id) => `doi:10.5555/scifact.${id}`));
    const pool = index.search(docTerms(c.claim), POOL).map((i) => items[i]);
    const t0 = performance.now();
    const ranked = rankEvidence(withProviderRank(pool), analyses.get(c.id)!, 2026);
    ms += performance.now() - t0;
    runsBm25.push({ ranked: pool.map((p) => p.id), gold });
    runsEos.push({ ranked: ranked.map((r) => r.id), gold });
    goldTotal += gold.size;
    goldInPool += pool.filter((p) => gold.has(p.id)).length;
    goldKept += ranked.filter((r) => gold.has(r.id)).length;
    kept += ranked.length;
  }
  const n = withEvidence.length;
  const qB = runsBm25.map((r) => perQuery(r, KS, 20));
  const qE = runsEos.map((r) => perQuery(r, KS, 20));
  const significance = {
    ndcg10: pairedRandomization(qE.map((x) => x.ndcg10), qB.map((x) => x.ndcg10)),
    mrr: pairedRandomization(qE.map((x) => x.rr), qB.map((x) => x.rr)),
    recall10: pairedRandomization(qE.map((x) => x.recallAt[10]), qB.map((x) => x.recallAt[10])),
  };
  return {
    significance,
    queries: n,
    bm25: ranking(runsBm25, KS, 20),
    evidenceos: ranking(runsEos, KS, 20),
    goldInPool, goldTotal, goldKept,
    meanKept: kept / n,
    meanMs: ms / n,
  };
}

// ---------- report ----------

const pct = (x: number | null) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
const num = (x: number | null) => (x === null ? 'n/a' : x.toFixed(3));

function confusionTable(r: ClassificationReport): string {
  const L: Label[] = ['SUPPORT', 'CONTRADICT', 'NOINFO'];
  return [
    '| gold \\ predicted | SUPPORT | CONTRADICT | NOINFO (unclear) |',
    '|---|---|---|---|',
    ...L.map((g) => `| ${g} | ${L.map((p) => r.confusion[g][p]).join(' | ')} |`),
  ].join('\n');
}

function classTable(rows: Array<[string, ClassificationReport]>): string {
  const head = '| System | n | Accuracy | SUPPORT P / R / F1 | CONTRADICT P / R / F1 | Macro-F1 (S, C) | Coverage | Directional precision | Sign errors |';
  const lines = rows.map(([name, r]) => {
    const c = (l: Label) => `${num(r.perClass[l].precision)} / ${num(r.perClass[l].recall)} / ${num(r.perClass[l].f1)}`;
    return `| ${name} | ${r.n} | ${pct(r.accuracy)} | ${c('SUPPORT')} | ${c('CONTRADICT')} | ${num(r.macroF1Directional)} | ${pct(r.coverage)} | ${pct(r.directionalPrecision)} | ${r.signErrors} |`;
  });
  return [head, '|---|---|---|---|---|---|---|---|---|', ...lines].join('\n');
}

function main(): void {
  const { split } = args();
  const corpusList = jsonl<Doc>('corpus.jsonl');
  const corpus = new Map(corpusList.map((d) => [d.doc_id, d]));
  const claims = jsonl<Claim>(`claims_${split}.jsonl`);
  const analyses = new Map(claims.map((c) => [c.id, analyzeClaim(c.claim)]));
  const commit = (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch { return 'unknown'; } })();
  const dirty = (() => { try { return execFileSync('git', ['status', '--porcelain', 'src'], { cwd: ROOT }).toString().trim() !== ''; } catch { return true; } })();

  const pairs = taskA(claims, corpus, analyses);
  const eos = classification(pairs.map((p) => ({ gold: p.gold, pred: p.pred })));
  const base = classification(pairs.map((p) => ({ gold: p.gold, pred: p.baseline })));
  const major = classification(pairs.map((p) => ({ gold: p.gold, pred: 'NOINFO' as Label })));
  const withDir = pairs.filter((p) => p.direction !== null);
  const eosDir = classification(withDir.map((p) => ({ gold: p.gold, pred: p.pred })));
  const correctDirectional = pairs.filter((p) => p.pred !== 'NOINFO' && p.pred === p.gold);
  const rationaleHits = correctDirectional.filter((p) => p.rationaleHit === true).length;
  const claimsWithDirection = claims.filter((c) => analyses.get(c.id)!.direction !== null).length;
  const rank = taskB(claims, corpusList, analyses);

  const errors = {
    signErrors: pairs.filter((p) => p.pred !== 'NOINFO' && p.gold !== 'NOINFO' && p.pred !== p.gold),
    falseDirectional: pairs.filter((p) => p.pred !== 'NOINFO' && p.gold === 'NOINFO'),
    missedDirectional: pairs.filter((p) => p.pred === 'NOINFO' && p.gold !== 'NOINFO'),
  };
  const missReasons = new Map<string, number>();
  for (const p of errors.missedDirectional) {
    const key = p.direction === null ? 'claim has no recognised direction' : p.directness === 'indirect' ? 'judged indirect' : p.sentence ? 'finding sentence found but no comparable cue' : 'no qualifying finding sentence';
    missReasons.set(key, (missReasons.get(key) ?? 0) + 1);
  }

  const meta = { dataset: 'SciFact (Wadden et al. 2020)', split, methodology: METHODOLOGY_VERSION, findingsMethod: FINDINGS_METHOD, commit, srcDirty: dirty, date: new Date().toISOString().slice(0, 10), pool: POOL };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL(`scifact-${split}.json`, OUT), JSON.stringify({ meta, taskA: { evidenceos: eos, keywordBaseline: base, majority: major, evidenceosClaimsWithDirection: eosDir, rationaleHits, correctDirectional: correctDirectional.length, claimsWithDirection, claims: claims.length, missReasons: Object.fromEntries(missReasons) }, taskB: rank, errors, pairs }, null, 1));

  const sample = (xs: PairResult[], n: number) => xs.slice(0, n).map((p) => `- claim ${p.claimId} "${p.claim}" / doc ${p.docId}: gold **${p.gold}**, predicted **${p.pred}** (cue: ${p.cue ?? '-'})${p.sentence ? `\n  > ${p.sentence.slice(0, 300)}` : ''}`).join('\n');
  const md = `# SciFact ${split} results

Methodology ${meta.methodology}, finding rules \`${meta.findingsMethod}\`, commit \`${commit}\`${dirty ? ' **(src has uncommitted changes)**' : ''}, run ${meta.date}.

## Task A: finding cues on gold-cited abstracts

${claims.length} claims, ${pairs.length} claim–abstract pairs. EvidenceOS "unclear" is scored as NOINFO.
${claimsWithDirection} of ${claims.length} claims (${pct(claimsWithDirection / claims.length)}) have a direction EvidenceOS recognises.

${classTable([['EvidenceOS rules-v1', eos], ['EvidenceOS, claims with a recognised direction only', eosDir], ['Keyword overlap + negation baseline', base], ['Majority class (always NOINFO)', major]])}

Confusion matrix, EvidenceOS:

${confusionTable(eos)}

Confusion matrix, keyword baseline:

${confusionTable(base)}

Quoted sentence is a gold rationale sentence for ${rationaleHits} of ${correctDirectional.length} correct directional labels.

Why gold SUPPORT/CONTRADICT pairs were left unclear: ${[...missReasons].map(([k, v]) => `${k} ${v}`).join('; ')}.

## Task B: ranking a BM25 candidate pool

For each of the ${rank.queries} claims with evidence, BM25 (title ×2 + abstract, stemmed) takes the top ${POOL} of the
${corpusList.length}-abstract corpus, standing in for a provider search. EvidenceOS then filters (minimum-match rule)
and reorders that same pool; at most 20 records are kept, as in the product.

| Order | R@1 | R@3 | R@5 | R@10 | R@20 | MRR@20 | nDCG@10 |
|---|---|---|---|---|---|---|---|
${[['BM25 pool order (baseline)', rank.bm25], ['EvidenceOS rerank', rank.evidenceos]].map(([n, r]) => { const x = r as RankResult['bm25']; return `| ${n} | ${KS.map((k) => num(x.recallAt[k])).join(' | ')} | ${num(x.mrr)} | ${num(x.ndcg10)} |`; }).join('\n')}

Gold documents in the pool: ${rank.goldInPool} of ${rank.goldTotal}. Kept by EvidenceOS: ${rank.goldKept}
(${pct(rank.goldKept / rank.goldInPool)} of those in the pool). Mean records kept per claim: ${rank.meanKept.toFixed(1)} of ${POOL}.
Mean ranking time per claim (${POOL} records): ${rank.meanMs.toFixed(1)} ms.

## Error samples (first 15 of each)

### Sign errors (${errors.signErrors.length})
${sample(errors.signErrors, 15)}

### Directional label where gold is NOINFO (${errors.falseDirectional.length})
${sample(errors.falseDirectional, 15)}

### Missed directional evidence (${errors.missedDirectional.length})
${sample(errors.missedDirectional, 15)}
`;
  writeFileSync(new URL(`scifact-${split}.md`, OUT), md);
  console.log(md.split('## Error samples')[0]);
}

main();

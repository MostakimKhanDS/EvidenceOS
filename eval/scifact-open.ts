// Second held-out ranking evaluation, on SciFact-Open (Wadden et al. 2022). Not an independent benchmark: 279 claims from the
// SciFact *test* split (never used for development) against 500K S2ORC abstracts.
//
//   node eval/fetch-scifact-open.ts      # once: 287 MB download, SHA-256 checked
//   node eval/scifact-open.ts            # about 2 minutes, < 2 GB memory
//
// Protocol (fixed before the first run): BM25 (title x2 + abstract, stemmed; the same setup as
// eval/scifact.ts) retrieves the top 50 of the full corpus for each claim with evidence; EvidenceOS
// re-orders that list with the real pipeline (rankEvidence, at most 20 shown). Primary metric:
// nDCG@10, with a paired randomization test against the BM25 order. Gold: every judged evidence
// abstract (citation and pooled provenance); unjudged abstracts count as not relevant. Claims whose
// text also appears in the SciFact train or dev splits are excluded. Nothing here is used for tuning.
// Writes eval/results/scifact-open.json and .md (git-ignored).

import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { analyzeClaim } from '../src/core/concepts.ts';
import { METHODOLOGY_VERSION, rankEvidence, withProviderRank } from '../src/core/pipeline.ts';
import { docTerms } from '../src/core/text.ts';
import type { EvidenceItem } from '../src/core/types.ts';
import { pairedRandomization, perQuery, QueryBm25, ranking } from './metrics.ts';

const ROOT = new URL('../', import.meta.url);
const DATA = new URL('eval/data/scifact-open/data/', ROOT);
const ORIG = new URL('eval/data/scifact/data/', ROOT);
const OUT = new URL('eval/results/', ROOT);
const POOL = 50;
const KS = [1, 3, 5, 10, 20];

interface Doc { doc_id: number; title: string; abstract: string[] }
interface Claim { id: number; claim: string; evidence: Record<string, { provenance: 'citation' | 'pooling'; label: string }> }

const jsonl = <T>(u: URL): T[] => readFileSync(u, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as T);
const norm = (s: string) => s.trim().toLowerCase();

async function* corpus(): AsyncGenerator<Doc> {
  const rl = createInterface({ input: createReadStream(new URL('corpus.jsonl', DATA)), crlfDelay: Infinity });
  // The corpus file has Python-style NaN values in its metadata, which JSON does not allow.
  for await (const line of rl) if (line.trim()) yield JSON.parse(line.replace(/([:\[,]\s*)NaN(?=\s*[,}\]])/g, '$1null')) as Doc;
}

function item(d: Doc): EvidenceItem {
  return {
    id: `doi:10.5555/s2orc.${d.doc_id}`, title: d.title, abstract: d.abstract.join(' '), abstractSource: null, year: null, doi: `10.5555/s2orc.${d.doc_id}`,
    pmid: null, pmcid: null, url: null, venue: null, authors: [], citationCount: null, isOpenAccess: null, publicationTypes: [],
    isRetracted: null, isPreprint: null, foundIn: ['openalex'], sourceRecords: [{ source: 'openalex', id: String(d.doc_id), url: null }], conflicts: [], similar: [],
  };
}

const seenText = new Set(['train', 'dev'].flatMap((sp) => jsonl<{ claim: string }>(new URL(`claims_${sp}.jsonl`, ORIG)).map((c) => norm(c.claim))));
const all = jsonl<Claim>(new URL('claims.jsonl', DATA));
const overlap = all.filter((c) => seenText.has(norm(c.claim)));
const claims = all.filter((c) => Object.keys(c.evidence).length > 0 && !seenText.has(norm(c.claim)));
const queries = claims.map((c) => docTerms(c.claim));

// Pass 1: index the corpus for the query terms only.
const t0 = performance.now();
const index = new QueryBm25(queries);
const ids: number[] = [];
for await (const d of corpus()) {
  ids.push(d.doc_id);
  index.add(docTerms(`${d.title} ${d.title} ${d.abstract.join(' ')}`));
}
const pools = queries.map((q) => index.search(q, POOL));
// Pass 2: read the text of the pooled abstracts.
const needed = new Set(pools.flat().map((i) => ids[i]));
const docs = new Map<number, Doc>();
for await (const d of corpus()) if (needed.has(d.doc_id)) docs.set(d.doc_id, d);
const indexSeconds = (performance.now() - t0) / 1000;

type Run = { ranked: string[]; gold: Set<string> };
const runs = { all: { bm25: [] as Run[], eos: [] as Run[] }, citation: { bm25: [] as Run[], eos: [] as Run[] } };
let goldTotal = 0, goldInPool = 0, goldShown = 0, ms = 0;
claims.forEach((c, qi) => {
  const pool = pools[qi].map((i) => item(docs.get(ids[i])!));
  const t = performance.now();
  const ranked = rankEvidence(withProviderRank(pool), analyzeClaim(c.claim), 2026).map((r) => r.id);
  ms += performance.now() - t;
  const bm = pool.map((p) => p.id);
  const key = (id: string) => `doi:10.5555/s2orc.${id}`;
  const gold = new Set(Object.keys(c.evidence).map(key));
  const goldCit = new Set(Object.entries(c.evidence).filter(([, e]) => e.provenance === 'citation').map(([id]) => key(id)));
  goldTotal += gold.size;
  goldInPool += bm.filter((d) => gold.has(d)).length;
  goldShown += ranked.filter((d) => gold.has(d)).length;
  runs.all.bm25.push({ ranked: bm, gold });
  runs.all.eos.push({ ranked, gold });
  if (goldCit.size) {
    runs.citation.bm25.push({ ranked: bm, gold: goldCit });
    runs.citation.eos.push({ ranked, gold: goldCit });
  }
});

function compare(r: { bm25: Run[]; eos: Run[] }) {
  const qB = r.bm25.map((x) => perQuery(x, KS, 20));
  const qE = r.eos.map((x) => perQuery(x, KS, 20));
  return {
    queries: r.bm25.length,
    bm25: ranking(r.bm25, KS, 20),
    evidenceos: ranking(r.eos, KS, 20),
    significance: {
      ndcg10: pairedRandomization(qE.map((x) => x.ndcg10), qB.map((x) => x.ndcg10)),
      mrr: pairedRandomization(qE.map((x) => x.rr), qB.map((x) => x.rr)),
      recall10: pairedRandomization(qE.map((x) => x.recallAt[10]), qB.map((x) => x.recallAt[10])),
    },
  };
}

const git = (a: string[]) => { try { return execFileSync('git', a, { cwd: ROOT }).toString().trim(); } catch { return 'unknown'; } };
const commit = git(['rev-parse', '--short', 'HEAD']);
const srcDirty = git(['status', '--porcelain', '--', 'src', 'eval/scifact-open.ts', 'eval/metrics.ts']) !== '';
const result = {
  meta: { dataset: 'SciFact-Open (Wadden et al. 2022)', methodology: METHODOLOGY_VERSION, commit, srcDirty, date: new Date().toISOString().slice(0, 10), pool: POOL, corpusSize: index.size },
  claims: { total: all.length, withEvidence: all.filter((c) => Object.keys(c.evidence).length > 0).length, excludedOverlap: overlap.length, evaluated: claims.length },
  goldTotal, goldInPool, goldShown, meanMs: ms / claims.length, indexSeconds,
  all: compare(runs.all),
  citationOnly: compare(runs.citation),
};
mkdirSync(OUT, { recursive: true });
writeFileSync(new URL('scifact-open.json', OUT), JSON.stringify(result, null, 1));
const f = (x: number) => x.toFixed(3);
const row = (n: string, x: ReturnType<typeof ranking>) => `| ${n} | ${KS.map((k) => f(x.recallAt[k])).join(' | ')} | ${f(x.mrr)} | ${f(x.ndcg10)} |`;
const md = [`# SciFact-Open ranking (held out), commit ${commit}${srcDirty ? ' (src dirty)' : ''}`, '',
  `${result.claims.evaluated} claims, ${index.size} abstracts, gold in pool ${goldInPool}/${goldTotal}, shown ${goldShown}.`, '',
  `| Order | ${KS.map((k) => `R@${k}`).join(' | ')} | MRR | nDCG@10 |`, `|---|${KS.map(() => '---').join('|')}|---|---|`,
  row('BM25', result.all.bm25), row('EvidenceOS', result.all.evidenceos), '', 'Significance: ' + JSON.stringify(result.all.significance)].join('\n');
writeFileSync(new URL('scifact-open.md', OUT), md + '\n');
console.log(md);

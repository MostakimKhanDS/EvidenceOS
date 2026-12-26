// Live search test: does EvidenceOS show a known paper for a claim?
//
//   node eval/retrieval/run.ts <set> [<set> ...] [--offline]
//
// Sets: reviews-dev (development), scifact-train (development; ordinary studies, to check that reviews do not
// push them out), reviews-test (held out), health-references (the references of the 50 everyday claims).
//
// Europe PMC only: it needs no key and has no small daily quota, so this can be repeated. OpenAlex and Semantic
// Scholar are not called. Replies are cached on disk (cache.ts); --offline uses only cached replies.
// Three systems see the same replies:
//   previous  the v1.1.0 search: one strict query, 15 records
//   current   the connector in src/
//   bm25      the records `current` found, ordered by BM25 on the claim's words instead of by EvidenceOS

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createFetchJson } from '../../src/connectors/http.ts';
import { europePmcConnector, europePmcQuery, parseEuropePmc } from '../../src/connectors/europepmc.ts';
import { buildQuery } from '../../src/core/claim.ts';
import { matchStems } from '../../src/core/concepts.ts';
import { dedupe } from '../../src/core/dedupe.ts';
import { METHODOLOGY_VERSION, PER_SOURCE_LIMIT, rankEvidence, withProviderRank } from '../../src/core/pipeline.ts';
import { bm25 } from '../../src/core/relevance.ts';
import type { EvidenceItem } from '../../src/core/types.ts';
import { titleKey } from './build-set.ts';
import { cachedFetch, stats } from './cache.ts';

const ROOT = new URL('../../', import.meta.url);
const YEAR = 2026;
const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
interface Target { pmid: string | null; title: string }
interface Item { id: string; claim: string; targets: Target[] }
type System = 'previous' | 'current' | 'bm25';

const text = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const lines = (p: string) => text(p).trim().split('\n').map((l) => JSON.parse(l));

function load(set: string): Item[] {
  if (set === 'reviews-dev' || set === 'reviews-test') {
    const { items } = JSON.parse(text('eval/retrieval/reviews.json')) as { items: Array<{ id: string; split: string; claim: string; pmid: string; title: string }> };
    return items.filter((x) => `reviews-${x.split}` === set).map((x) => ({ id: x.id, claim: x.claim, targets: [{ pmid: x.pmid, title: x.title }] }));
  }
  if (set === 'health-references') {
    const { claims } = JSON.parse(text('eval/health-claims/claims.json')) as { claims: Array<{ id: string; claim: string; references: Array<{ pmid: string; title: string }> }> };
    return claims.map((c) => ({ id: c.id, claim: c.claim, targets: c.references }));
  }
  if (set === 'scifact-train') {
    const titles = new Map(lines('eval/data/scifact/data/corpus.jsonl').map((d) => [String(d.doc_id), d.title as string]));
    return lines('eval/data/scifact/data/claims_train.jsonl')
      .filter((c) => Object.keys(c.evidence).length > 0 && c.id % 4 === 0)
      .map((c) => ({ id: `s${c.id}`, claim: c.claim, targets: Object.keys(c.evidence).map((d) => ({ pmid: null, title: titles.get(d)! })) }));
  }
  throw new Error(`unknown set: ${set}`);
}

/** Exact two-sided sign test on paired successes (McNemar): b and c are the claims only one system gets right. */
export function signTest(b: number, c: number): number {
  const n = b + c;
  let p = 0;
  let term = 0.5 ** n;
  for (let k = 0; k <= Math.min(b, c); k++) { p += term; term = (term * (n - k)) / (k + 1); }
  return Math.min(1, 2 * p);
}

const isTarget = (e: EvidenceItem, t: Target) => (t.pmid !== null && e.pmid === t.pmid) || titleKey(e.title) === titleKey(t.title);

async function evaluate(set: string, offline: boolean) {
  const items = load(set);
  const ctx = { fetchJson: createFetchJson({ fetchImpl: cachedFetch(offline), userAgent: '', timeoutMs: 180_000 }), keys: {} };
  const rows = await Promise.all(items.map(async (it) => {
    const { query, terms, concepts } = buildQuery(it.claim);
    const q = { claim: it.claim, query, terms, concepts, limit: PER_SOURCE_LIMIT };
    const url = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    url.search = new URLSearchParams({ query: europePmcQuery(q), format: 'json', resultType: 'core', pageSize: String(PER_SOURCE_LIMIT) }).toString();
    const [before, found] = await Promise.all([ctx.fetchJson(url).then(parseEuropePmc), europePmcConnector.search(q, ctx)]);
    if (!Array.isArray(found)) throw new Error(`${it.id}: part of the search failed; run again`);
    const pool = dedupe(found);
    const docs = pool.map((e) => { const t = matchStems(e.title); return [...t, ...t, ...matchStems(e.abstract ?? '')]; });
    const s = bm25(matchStems(it.claim), docs);
    const shown: Record<System, EvidenceItem[]> = {
      previous: rankEvidence(withProviderRank(before), it.claim, YEAR),
      current: rankEvidence(withProviderRank(found), it.claim, YEAR),
      bm25: pool.map((e, i) => ({ e, s: s[i] })).sort((a, b) => b.s - a.s).slice(0, 20).map((x) => x.e),
    };
    const place = (list: EvidenceItem[]) => it.targets.map((t) => list.findIndex((e) => isTarget(e, t)) + 1);
    return { id: it.id, places: Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, place(v)])) as Record<System, number[]>, retrieved: place(pool).filter(Boolean).length,
      records: Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, v.length])) as Record<System, number>,
      reviews: Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, v.filter((e) => e.publicationTypes.some((t) => /systematic.review|meta-analysis/.test(t))).length])) as Record<System, number> };
  }));
  const within = (p: number[], k: number) => p.filter((x) => x > 0 && x <= k).length;
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const system = (k: System) => ({
    targetsInTop10: sum((r) => within(r.places[k], 10)), targetsInTop20: sum((r) => within(r.places[k], 20)), claimsWithATarget: sum((r) => Number(within(r.places[k], 20) > 0)),
    claimsWithNoRecords: sum((r) => Number(r.records[k] === 0)), meanRecords: sum((r) => r.records[k]) / rows.length, meanReviews: sum((r) => r.reviews[k]) / rows.length,
  });
  const compare = (a: System, b: System) => {
    const hit = (r: (typeof rows)[number], k: System) => within(r.places[k], 20) > 0;
    const gained = rows.filter((r) => hit(r, a) && !hit(r, b)).length, lost = rows.filter((r) => !hit(r, a) && hit(r, b)).length;
    return { gained, lost, p: signTest(gained, lost) };
  };
  return { set, claims: rows.length, targets: sum((r) => r.places.current.length), targetsRetrieved: sum((r) => r.retrieved),
    systems: { previous: system('previous'), current: system('current'), bm25: system('bm25') }, currentVsPrevious: compare('current', 'previous'), currentVsBm25: compare('current', 'bm25'), rows };
}

if (import.meta.main) {
  const sets = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  mkdirSync(new URL('eval/results/', ROOT), { recursive: true });
  for (const set of sets) {
    const r = await evaluate(set, process.argv.includes('--offline'));
    writeFileSync(new URL(`eval/results/retrieval-${set}.json`, ROOT), JSON.stringify({ meta: { commit: git('rev-parse', '--short', 'HEAD'), dirty: git('status', '--porcelain', '--', 'src', 'eval') !== '' }, methodology: METHODOLOGY_VERSION, date: new Date().toISOString().slice(0, 10), ...r }, null, 1));
    console.log(`\n${set}: ${r.claims} claims, ${r.targets} known papers, ${r.targetsRetrieved} retrieved by the current search`);
    console.table(r.systems);
    console.log('claims with a known paper, current against previous:', r.currentVsPrevious, 'against BM25:', r.currentVsBm25);
  }
  console.log(stats);
}

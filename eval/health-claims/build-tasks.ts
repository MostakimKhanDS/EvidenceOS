// Builds the claim-paper pairs that people label, and EvidenceOS's own readings of them.
//
//   node eval/health-claims/build-tasks.ts                  new pairs (refuses once labels exist)
//   node eval/health-claims/build-tasks.ts --readings-only  same pairs, read again with the current rules
//
// For each claim: up to two of the records EvidenceOS shows that its rules label "agree" or "disagree", then the
// highest-ranked "unclear" ones, four in all. Labelled records are taken first because they are rare, and the main
// question is how often those labels are right. So the share of labelled pairs in this set is NOT how often
// EvidenceOS gives a label; `shown` in system-readings.json has those counts.
//
// The public task file has bibliographic data only: no abstracts, no rank and no EvidenceOS reading, so it cannot
// unblind a reviewer. Records come from Europe PMC, through the cache in eval/retrieval/cache.ts.

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createFetchJson } from '../../src/connectors/http.ts';
import { europePmcConnector, parseEuropePmc } from '../../src/connectors/europepmc.ts';
import { buildQuery } from '../../src/core/claim.ts';
import { analyzeClaim } from '../../src/core/concepts.ts';
import { assessFinding, FINDINGS_METHOD } from '../../src/core/findings.ts';
import { METHODOLOGY_VERSION, PER_SOURCE_LIMIT, rankEvidence, withProviderRank } from '../../src/core/pipeline.ts';
import type { EvidenceItem } from '../../src/core/types.ts';
import { cachedFetch } from '../retrieval/cache.ts';

const ROOT = new URL('../../', import.meta.url);
const TASKS = new URL('web/data/health-claims-tasks.json', ROOT);
const READINGS = new URL('system-readings.json', import.meta.url);
const PER_CLAIM = 4;
const LABELLED_PER_CLAIM = 2;
const CLAIMS_PER_BATCH = 5;

interface TaskRow { taskId: string; batch: number; claim: string; record: { title: string; pmid: string; doi: string | null; url: string | null; year: number | null; venue: string | null; retracted: boolean } }
interface Reading { stance: string; directness: string }

const json = (u: URL) => JSON.parse(readFileSync(u, 'utf8'));
const hash = (s: string) => createHash('sha256').update(`evidenceos-tasks-2:${s}`).digest('hex');
const ctx = { fetchJson: createFetchJson({ fetchImpl: cachedFetch(), userAgent: '', timeoutMs: 180_000, maxBytes: 10_000_000 }), keys: {} };
const save = (readings: Record<string, Reading>, shown: unknown) => writeFileSync(READINGS, JSON.stringify({ methodology: METHODOLOGY_VERSION, findingRules: FINDINGS_METHOD, generated: new Date().toISOString().slice(0, 10), shown, readings }, null, 1) + '\n');

async function readAgain(): Promise<void> {
  const { tasks } = json(TASKS) as { tasks: TaskRow[] };
  const pmids = [...new Set(tasks.map((t) => t.record.pmid))];
  const records = new Map<string, EvidenceItem>();
  for (let i = 0; i < pmids.length; i += 40) {
    const u = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    u.search = new URLSearchParams({ format: 'json', resultType: 'core', pageSize: '100', query: `SRC:MED AND (${pmids.slice(i, i + 40).map((p) => `EXT_ID:${p}`).join(' OR ')})` }).toString();
    for (const e of parseEuropePmc(await ctx.fetchJson(u))) if (e.pmid) records.set(e.pmid, e);
  }
  const missing = pmids.filter((p) => !records.has(p));
  if (missing.length) throw new Error(`not found: ${missing.join(', ')}`);
  save(Object.fromEntries(tasks.map((t) => {
    const f = assessFinding(analyzeClaim(t.claim), records.get(t.record.pmid)!);
    return [t.taskId, { stance: f.stance, directness: f.directness }];
  })), json(READINGS).shown);
}

async function build(): Promise<void> {
  if (readdirSync(new URL('labels/', import.meta.url)).some((f) => f.endsWith('.jsonl'))) throw new Error('Labels exist for the current pairs. Do not replace them: use --readings-only.');
  const { claims } = json(new URL('claims.json', import.meta.url)) as { claims: Array<{ id: string; claim: string }> };
  const seen = new Set((json(new URL('seen-pairs.json', import.meta.url)) as { taskIds: string[] }).taskIds);
  const order = [...claims].sort((a, b) => hash(a.id).localeCompare(hash(b.id)));
  const readings: Record<string, Reading> = {};
  const counts = { records: 0, agree: 0, disagree: 0 };
  const perClaim = await Promise.all(order.map(async (c, i): Promise<TaskRow[]> => {
    const b = buildQuery(c.claim);
    const found = await europePmcConnector.search({ claim: c.claim, query: b.query, terms: b.terms, concepts: b.concepts, limit: PER_SOURCE_LIMIT }, ctx);
    if (!Array.isArray(found)) throw new Error(`${c.id}: part of the search failed; run again`);
    const shown = rankEvidence(withProviderRank(found), c.claim, new Date().getUTCFullYear());
    counts.records += shown.length;
    counts.agree += shown.filter((e) => e.finding.stance === 'supports').length;
    counts.disagree += shown.filter((e) => e.finding.stance === 'contradicts').length;
    const fresh = shown.filter((e) => e.pmid && e.abstract && !seen.has(`${c.id}-p${e.pmid}`));
    const labelled = fresh.filter((e) => e.finding.stance !== 'unclear').slice(0, LABELLED_PER_CLAIM);
    const picked = [...labelled, ...fresh.filter((e) => e.finding.stance === 'unclear').slice(0, PER_CLAIM - labelled.length)];
    return picked.map((e) => {
      const taskId = `${c.id}-p${e.pmid}`;
      readings[taskId] = { stance: e.finding.stance, directness: e.finding.directness };
      return { taskId, batch: Math.floor(i / CLAIMS_PER_BATCH) + 1, claim: c.claim, record: { title: e.title, pmid: e.pmid!, doi: e.doi, url: e.url, year: e.year, venue: e.venue, retracted: e.isRetracted === true } };
      // A fixed shuffle within the claim, so the order says nothing about EvidenceOS's rank or reading.
    }).sort((x, y) => hash(x.taskId).localeCompare(hash(y.taskId)));
  }));
  const tasks = perClaim.flat();
  mkdirSync(new URL('web/data/', ROOT), { recursive: true });
  writeFileSync(TASKS, JSON.stringify({ set: 'everyday-health-claims', version: '2.0', generated: new Date().toISOString().slice(0, 10), tasks }, null, 1) + '\n');
  save(readings, counts);
}

await (process.argv.includes('--readings-only') ? readAgain() : build());
const { readings, shown } = json(READINGS) as { readings: Record<string, Reading>; shown: unknown };
const n = (s: string) => Object.values(readings).filter((r) => r.stance === s).length;
console.log(`${Object.keys(readings).length} pairs; EvidenceOS reads ${n('supports')} as agree, ${n('contradicts')} as disagree, ${n('unclear')} as unclear. Among all records shown:`, shown);

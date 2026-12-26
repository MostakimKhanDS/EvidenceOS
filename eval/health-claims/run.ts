// Live run over the everyday health claims (claims.json). It needs no key and creates no labels.
//
//   node eval/health-claims/run.ts [--baseline <path to another EvidenceOS checkout>] [--write-tasks]
//
// 1. Known-item search: are the curated references among the records EvidenceOS shows? With --baseline, an
//    older checkout is run on the same claims at the same time, because live databases change every day.
//    The references were found by searching Europe PMC titles, so this compares versions; it is not an
//    unbiased recall estimate.
// 2. With --write-tasks: web/data/health-claims-tasks.json for the annotation page (bibliographic data only:
//    no abstracts, and no EvidenceOS readings, so the file cannot unblind annotators) and
//    system-readings.json with those readings, for eval/annotate/agreement.ts.
//
//   node eval/health-claims/run.ts --readings-only
//
// Re-reads the existing tasks with the current rules, from the Europe PMC abstracts reviewers see. Run it after
// any rule change; the tasks stay the same, so labels already collected stay valid.
//
// Semantic Scholar is left out: without a key its shared rate limit fails at random, which would add noise.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RankedEvidence } from '../../src/core/types.ts';

const ROOT = new URL('../../', import.meta.url);
const TASKS_PER_CLAIM = 4;
const START_EVERY_MS = 1200; // about one claim per second across both databases, well inside their limits

export interface HealthClaim { id: string; claim: string; category: string; references: Array<{ pmid: string; doi: string | null; title: string }> }

type Run = (claim: string) => Promise<{ evidence: RankedEvidence[]; failed: string[]; methodology: string }>;

async function pipelineAt(root: URL): Promise<Run> {
  const at = (p: string) => import(new URL(p, root).href);
  const [{ runCheck }, { createFetchJson }, { openAlexConnector }, { europePmcConnector }] = await Promise.all([
    at('src/core/pipeline.ts'), at('src/connectors/http.ts'), at('src/connectors/openalex.ts'), at('src/connectors/europepmc.ts'),
  ]);
  const ctx = { fetchJson: createFetchJson({ userAgent: 'EvidenceOS-evaluation', timeoutMs: 20_000 }), keys: {} };
  return async (claim) => {
    const r = await runCheck(claim, { evidence: [openAlexConnector, europePmcConnector], factChecks: [], context: [], ctx, editorialCheck: false });
    return { evidence: r.evidence, failed: r.sources.filter((s: { ok: boolean }) => !s.ok).map((s: { source: string }) => s.source), methodology: r.methodologyVersion };
  };
}

/** How many of the claim's references appear in the first k records (matched on PMID or DOI). */
export function referencesFound(evidence: Array<{ pmid: string | null; doi: string | null }>, refs: HealthClaim['references'], k: number): number {
  const top = evidence.slice(0, k);
  return refs.filter((r) => top.some((e) => e.pmid === r.pmid || (r.doi && e.doi?.toLowerCase() === r.doi.toLowerCase()))).length;
}

interface TaskRow { taskId: string; claim: string; rank: number; record: { title: string; pmid: string; doi: string | null; url: string | null; year: number | null; venue: string | null; retracted: boolean } }

async function writeReadings(tasks: TaskRow[]): Promise<void> {
  const [{ analyzeClaim }, { assessFinding, FINDINGS_METHOD }, { METHODOLOGY_VERSION }, { stripTags }] = await Promise.all([
    import('../../src/core/concepts.ts'), import('../../src/core/findings.ts'), import('../../src/core/pipeline.ts'), import('../../src/core/text.ts'),
  ]);
  const pmids = [...new Set(tasks.map((t) => t.record.pmid))];
  const abstracts = new Map<string, string>();
  for (let i = 0; i < pmids.length; i += 40) {
    const u = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    u.search = new URLSearchParams({ format: 'json', resultType: 'core', pageSize: '100', query: `SRC:MED AND (${pmids.slice(i, i + 40).map((p) => `EXT_ID:${p}`).join(' OR ')})` }).toString();
    const res = await fetch(u, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Europe PMC returned HTTP ${res.status}`);
    const body = (await res.json()) as { resultList: { result: Array<{ pmid?: string; abstractText?: string }> } };
    for (const r of body.resultList.result) if (r.pmid && r.abstractText) abstracts.set(r.pmid, stripTags(r.abstractText));
  }
  const readings = Object.fromEntries(tasks.map((t) => {
    const f = assessFinding(analyzeClaim(t.claim), { title: t.record.title, abstract: abstracts.get(t.record.pmid) ?? null, abstractSource: 'europepmc', foundIn: ['europepmc'], isRetracted: t.record.retracted });
    return [t.taskId, { stance: f.stance, directness: f.directness }];
  }));
  const given = Object.values(readings).filter((r) => r.stance !== 'unclear').length;
  writeFileSync(new URL('system-readings.json', import.meta.url), JSON.stringify({ methodology: METHODOLOGY_VERSION, findingRules: FINDINGS_METHOD, generated: new Date().toISOString().slice(0, 10), readings }, null, 1) + '\n');
  console.error(`${tasks.length} readings (${given} agree or disagree); abstracts found for ${abstracts.size} of ${pmids.length} papers`);
}

async function main(): Promise<void> {
  if (process.argv.includes('--readings-only')) {
    await writeReadings(JSON.parse(readFileSync(new URL('web/data/health-claims-tasks.json', ROOT), 'utf8')).tasks);
    return;
  }
  const { claims } = JSON.parse(readFileSync(new URL('claims.json', import.meta.url), 'utf8')) as { claims: HealthClaim[] };
  const b = process.argv.indexOf('--baseline');
  const systems: Array<[string, Run]> = [['current', await pipelineAt(ROOT)]];
  if (b > 0) systems.push(['baseline', await pipelineAt(pathToFileURL(resolve(process.argv[b + 1]) + '/'))]);

  const rows = await Promise.all(claims.map(async (c, i) => {
    await new Promise((r) => setTimeout(r, i * START_EVERY_MS));
    const out: Record<string, Awaited<ReturnType<Run>>> = {};
    for (const [name, run] of i % 2 ? [...systems].reverse() : systems) out[name] = await run(c.claim);
    return { c, out };
  }));

  const usable = rows.filter((r) => Object.values(r.out).every((x) => x.failed.length === 0));
  const refs = usable.reduce((s, r) => s + r.c.references.length, 0);
  const summary = Object.fromEntries(systems.map(([name]) => {
    const n = (k: number) => usable.reduce((s, r) => s + referencesFound(r.out[name].evidence, r.c.references, k), 0);
    const any = usable.filter((r) => referencesFound(r.out[name].evidence, r.c.references, 20) > 0).length;
    const mean = (f: (e: RankedEvidence) => boolean) => usable.reduce((s, r) => s + r.out[name].evidence.filter(f).length, 0) / usable.length;
    return [name, {
      methodology: rows[0].out[name].methodology, referencesInTop10: n(10), referencesInTop20: n(20), claimsWithAReference: any,
      meanRecordsMatchingBothSides: mean((e) => e.match.meetsMinimum), meanRecordsShown: mean(() => true),
      cuesGiven: usable.reduce((s, r) => s + r.out[name].evidence.filter((e) => e.finding.stance !== 'unclear').length, 0),
    }];
  }));
  const report = { date: new Date().toISOString().slice(0, 10), claims: claims.length, claimsUsed: usable.length, claimsDroppedForSourceFailure: claims.length - usable.length, references: refs, systems: summary,
    perClaim: usable.map((r) => ({ id: r.c.id, ...Object.fromEntries(systems.map(([n]) => [n, referencesFound(r.out[n].evidence, r.c.references, 20)])) })) };
  mkdirSync(new URL('eval/results/', ROOT), { recursive: true });
  writeFileSync(new URL('eval/results/health-claims-live.json', ROOT), JSON.stringify({ ...report, readings: rows.flatMap((r) => r.out.current.evidence.filter((e) => e.finding.stance !== 'unclear').map((e) => ({ id: r.c.id, claim: r.c.claim, title: e.title, stance: e.finding.stance, cue: e.finding.cue, sentence: e.finding.sentence }))) }, null, 1));
  console.log(JSON.stringify(report, null, 1));

  if (process.argv.includes('--write-tasks')) {
    const tasks: TaskRow[] = [];
    for (const { c, out } of rows) {
      const shown = out.current.evidence.map((e, i) => ({ e, rank: i + 1 })).filter(({ e }) => e.pmid && e.abstract).slice(0, TASKS_PER_CLAIM);
      for (const { e, rank } of shown) {
        const taskId = `${c.id}-p${e.pmid}`;
        tasks.push({ taskId, claim: c.claim, rank, record: { title: e.title, pmid: e.pmid!, doi: e.doi, url: e.url, year: e.year, venue: e.venue, retracted: e.isRetracted === true } });
      }
    }
    mkdirSync(new URL('web/data/', ROOT), { recursive: true });
    writeFileSync(new URL('web/data/health-claims-tasks.json', ROOT), JSON.stringify({ set: 'everyday-health-claims', version: '1.0', generated: report.date, tasks }, null, 1) + '\n');
    await writeReadings(tasks);
    console.error(`${tasks.length} tasks written`);
  }
}

if (import.meta.main) await main();

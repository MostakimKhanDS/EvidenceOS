// Builds annotation tasks from live EvidenceOS checks: one task per (claim, shown record).
//
//   node eval/annotate/make-tasks.ts claims.txt > tasks.jsonl      # one claim per line, # for comments
//
// Uses the production pipeline and the public research APIs (no keys; a few seconds per claim, with a pause
// between claims to respect the providers). The task keeps EvidenceOS's own reading in `system`, which the
// annotation page hides by default so annotators are not anchored by it.

import { readFileSync } from 'node:fs';
import { createFetchJson } from '../../src/connectors/http.ts';
import { europePmcConnector } from '../../src/connectors/europepmc.ts';
import { openAlexConnector } from '../../src/connectors/openalex.ts';
import { semanticScholarConnector } from '../../src/connectors/semanticscholar.ts';
import { METHODOLOGY_VERSION, runCheck } from '../../src/core/pipeline.ts';
import { validateClaim } from '../../src/core/claim.ts';

const file = process.argv[2];
if (!file) {
  console.error('usage: node eval/annotate/make-tasks.ts claims.txt > tasks.jsonl');
  process.exit(2);
}
const claims = readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const ctx = { fetchJson: createFetchJson({ userAgent: 'EvidenceOS-annotation-tasks (+https://github.com/MostakimKhanDS/EvidenceOS)' }), keys: {} };
let n = 0;
for (const [ci, raw] of claims.entries()) {
  const v = validateClaim(raw);
  if (!v.ok) {
    console.error(`skipped claim ${ci + 1}: ${v.error}`);
    continue;
  }
  const r = await runCheck(v.claim, { evidence: [openAlexConnector, europePmcConnector, semanticScholarConnector], factChecks: [], context: [], ctx, editorialCheck: true });
  for (const s of r.sources.filter((x) => !x.ok && !x.skipped)) console.error(`claim ${ci + 1}: ${s.source} unavailable (${s.error})`);
  for (const [ri, e] of r.evidence.entries()) {
    n++;
    console.log(JSON.stringify({
      taskId: `c${ci + 1}-r${ri + 1}`, claim: v.claim, rank: ri + 1,
      record: { id: e.id, title: e.title, doi: e.doi, url: e.url, year: e.year, venue: e.venue, abstract: e.abstract, retracted: e.isRetracted === true },
      sentence: e.finding.sentence,
      system: { stance: e.finding.stance, directness: e.finding.directness, methodology: METHODOLOGY_VERSION },
      generatedAt: r.generatedAt,
    }));
  }
  if (ci < claims.length - 1) await new Promise((res) => setTimeout(res, 3000));
}
console.error(`${n} tasks from ${claims.length} claims`);

// Checks every reference in claims.json against its PubMed record in Europe PMC: it exists, its title, DOI and year
// match, it is not retracted, and it has an abstract. Changes nothing. Exit code 1 when something does not match.
//
//   node eval/health-claims/verify-references.ts

import { readFileSync } from 'node:fs';
import { parseEuropePmc } from '../../src/connectors/europepmc.ts';
import { titleKey } from '../retrieval/build-set.ts';
import { cachedFetch } from '../retrieval/cache.ts';

const { claims } = JSON.parse(readFileSync(new URL('claims.json', import.meta.url), 'utf8')) as { claims: Array<{ id: string; references: Array<{ pmid: string; doi: string | null; title: string; year: number }> }> };
const refs = claims.flatMap((c) => c.references.map((r) => ({ claim: c.id, ...r })));
const found = new Map<string, ReturnType<typeof parseEuropePmc>[number]>();
for (let i = 0; i < refs.length; i += 40) {
  const u = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
  u.search = new URLSearchParams({ format: 'json', resultType: 'core', pageSize: '100', query: `SRC:MED AND (${refs.slice(i, i + 40).map((r) => `EXT_ID:${r.pmid}`).join(' OR ')})` }).toString();
  const res = await cachedFetch()(u);
  if (!res.ok) throw new Error(`Europe PMC returned HTTP ${res.status}`);
  for (const e of parseEuropePmc(await res.json())) if (e.pmid) found.set(e.pmid, e);
}
const problems: string[] = [];
let noAbstract = 0;
for (const r of refs) {
  const e = found.get(r.pmid);
  const say = (what: string) => problems.push(`${r.claim} PMID ${r.pmid}: ${what}`);
  if (!e) { say('not found'); continue; }
  if (titleKey(e.title) !== titleKey(r.title)) say(`title is "${e.title}"`);
  if ((e.doi ?? '') !== (r.doi ?? '').toLowerCase()) say(`DOI is ${e.doi}`);
  if (e.year !== r.year) say(`year is ${e.year}`);
  if (e.isRetracted) say('RETRACTED');
  if (!e.abstract) noAbstract++;
}
console.log(`${refs.length} references, ${found.size} found, ${noAbstract} without an abstract, ${problems.length} problems`);
for (const p of problems) console.log(p);
process.exitCode = problems.length ? 1 : 0;

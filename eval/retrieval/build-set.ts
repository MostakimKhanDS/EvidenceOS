// Builds eval/retrieval/reviews.json: a known-item test for live search, made by fixed rules and not by hand.
//
//   node eval/retrieval/build-set.ts
//
// Source: systematic reviews and meta-analyses in Europe PMC (2000 to 2023) cited at least 50 times, whose title
// has the form "X for preventing Y", "X for treating Y", "X and (the) risk of Y: ... meta-analysis" or
// "Association between X and Y: ...". The title becomes a claim ("X prevents Y", "X improves Y", "X increases the
// risk of Y", "X is associated with Y"). The question is only whether a search for the claim shows that review.
// The claim is NOT a statement of what the review found: never use this set for findings.
//
// A hash of the PMID picks the reviews and splits them into `dev` (for development) and `test` (held out).
// Limits: the claim shares its words with the title, so this is easier than a claim in lay words.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { validateClaim } from '../../src/core/claim.ts';
import { cachedFetch } from './cache.ts';

const PER_SPLIT = 100;
const FORMS: Array<[RegExp, (x: string, y: string) => string]> = [
  [/^(.{4,50}?) for (?:preventing|(?:the )?prevention of) ([^:.;]{4,60})$/i, (x, y) => `${x} prevents ${y}`],
  [/^(.{4,50}?) for (?:treating|(?:the )?treatment of) ([^:.;]{4,60})$/i, (x, y) => `${x} improves ${y}`],
  [/^(.{4,50}?) and (?:the )?risk (?:of|for) ([^:.;]{4,50})[:.] .*(?:meta-analysis|systematic review)/i, (x, y) => `${x} increases the risk of ${y}`],
  [/^(?:the )?associations? (?:between|of) (.{4,50}?) (?:and|with) ([^:.;]{4,50})[:.] .*(?:meta-analysis|systematic review)/i, (x, y) => `${x} is associated with ${y}`],
];
const hash = (s: string) => createHash('sha256').update(`evidenceos-reviews-1:${s}`).digest('hex');
/** Same work: Cochrane reviews are republished with each update under one title. */
export const titleKey = (t: string) => t.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function main(): Promise<void> {
  const f = cachedFetch();
  const years = Array.from({ length: 24 }, (_, i) => 2000 + i);
  const queries = years.flatMap((y) => ['"for preventing" OR "prevention of"', '"for treating" OR "treatment of"', '"risk of"', '"association between"']
    .map((t) => `TITLE:(${t}) AND PUB_YEAR:${y} AND PUB_TYPE:("systematic review" OR "meta-analysis") AND SRC:MED AND CITED:[50 TO 100000]`));
  // References of the everyday health claims are evaluated separately.
  const { claims } = JSON.parse(readFileSync(new URL('../health-claims/claims.json', import.meta.url), 'utf8')) as { claims: Array<{ references: Array<{ pmid: string }> }> };
  const used = new Set(claims.flatMap((c) => c.references.map((r) => r.pmid)));
  const found = new Map<string, { pmid: string; title: string; claim: string; form: number; cited: number }>();
  await Promise.all(queries.map(async (query) => {
    const u = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    u.search = new URLSearchParams({ query, format: 'json', resultType: 'lite', pageSize: '1000' }).toString();
    const res = await f(u);
    if (!res.ok) throw new Error(`Europe PMC returned HTTP ${res.status}`);
    const body = (await res.json()) as { resultList: { result: Array<{ pmid?: string; title?: string; citedByCount?: number }> } };
    for (const r of body.resultList.result) {
      const title = (r.title ?? '').replace(/<[^>]+>/g, '').replace(/\.$/, '');
      const form = FORMS.findIndex(([re]) => re.test(title));
      if (!r.pmid || used.has(r.pmid) || form < 0) continue;
      const m = FORMS[form][0].exec(title)!;
      const claim = FORMS[form][1](m[1], m[2]).replace(/\s+/g, ' ').trim();
      if (validateClaim(claim).ok) found.set(titleKey(title), { pmid: r.pmid, title, claim, form, cited: r.citedByCount ?? 0 });
    }
  }));
  // The same number from each title form, so one common form does not dominate.
  const picked = FORMS.flatMap((_, i) => [...found.values()].filter((r) => r.form === i).sort((a, b) => hash(a.pmid).localeCompare(hash(b.pmid))).slice(0, (2 * PER_SPLIT) / FORMS.length));
  const items = picked.map((r) => ({ id: `r${r.pmid}`, split: parseInt(hash(`split:${r.pmid}`).slice(0, 8), 16) % 2 ? 'dev' : 'test', claim: r.claim, pmid: r.pmid, title: r.title }));
  writeFileSync(new URL('reviews.json', import.meta.url), JSON.stringify({
    name: 'Known reviews', warning: 'Claims are made from titles by rule. They are search queries, not statements of what a review found.',
    source: 'Europe PMC bibliographic data', created: new Date().toISOString().slice(0, 10), items,
  }, null, 1) + '\n');
  console.log(found.size, 'eligible;', items.filter((x) => x.split === 'dev').length, 'dev,', items.filter((x) => x.split === 'test').length, 'test');
}
if (import.meta.main) await main();

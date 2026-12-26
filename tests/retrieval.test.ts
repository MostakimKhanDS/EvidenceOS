// Live search: Europe PMC's three searches, partial failure, and not asking a source that said "later".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkInBrowser, pauseMessage, resetBrowserState } from '../src/client/browser.ts';
import { europePmcConnector, europePmcLooseQuery } from '../src/connectors/europepmc.ts';
import { HttpError } from '../src/connectors/http.ts';
import { buildQuery } from '../src/core/claim.ts';
import type { EvidenceItem } from '../src/core/types.ts';
import { signTest } from '../eval/retrieval/run.ts';
import { titleKey } from '../eval/retrieval/build-set.ts';
import { fakeFetch } from './fixtures.ts';

const loose = (claim: string) => europePmcLooseQuery({ concepts: buildQuery(claim).concepts });
const record = (n: number) => ({ id: String(n), source: 'MED', pmid: String(n), title: `Salt and blood pressure ${n}` });
const reply = (...ids: number[]) => ({ resultList: { result: ids.map(record) } });
const request = (claim: string) => { const b = buildQuery(claim); return { claim, query: b.query, terms: b.terms, concepts: b.concepts, limit: 15 }; };
const SALT = 'Cutting down on salt lowers blood pressure';

/** Runs the connector against scripted replies; returns the queries it sent. */
async function run(claim: string, answer: (query: string) => unknown) {
  const queries: string[] = [];
  const ctx = { keys: {}, fetchJson: async (url: URL) => { const q = url.searchParams.get('query')!; queries.push(q); const a = answer(q); if (a instanceof Error) throw a; return a; } };
  const found = await europePmcConnector.search(request(claim), ctx);
  return { queries, items: (Array.isArray(found) ? found : found.items) as EvidenceItem[], note: Array.isArray(found) ? undefined : found.note };
}

test('loosened query: any 60% of the main concepts, one from each side; null when nothing can be dropped', () => {
  assert.equal(loose(SALT), 'TITLE_ABS:((cutting AND "blood pressure") OR ((salt OR "sodium intake" OR "dietary sodium") AND "blood pressure"))');
  assert.equal(loose('Coffee causes cancer'), null);
  assert.ok((loose('Gene alpha beta gamma delta epsilon zeta eta theta regulates iota kappa lambda') ?? '').length < 4000, 'bounded for long claims');
});

test('Europe PMC: searches reviews separately, and loosens only when few records are found', async () => {
  const few = await run(SALT, (q) => (/PUB_TYPE/.test(q) ? reply(2, 9) : /cutting AND "blood/.test(q) ? reply(5) : reply(1, 2)));
  assert.equal(few.queries.length, 3);
  assert.match(few.queries[1], /^TITLE_ABS:\(.*\) AND PUB_TYPE:\("systematic review"/);
  assert.deepEqual(few.items.map((e) => [e.pmid, e.sourceRecords[0].rank]), [['1', 1], ['2', 1], ['9', 2], ['5', 1]], 'joined once each, best position kept');
  const many = await run(SALT, (q) => (/PUB_TYPE/.test(q) ? reply(...Array.from({ length: 25 }, (_, i) => i + 100)) : reply(1)));
  assert.equal(many.queries.length, 2);
});

test('Europe PMC: one failed search is reported and the rest kept; a full failure is an error; no extra requests after a failure', async () => {
  const half = await run(SALT, (q) => (/PUB_TYPE/.test(q) ? new HttpError('Timed out', 504) : reply(1)));
  assert.deepEqual([half.items.length, half.queries.length], [1, 2]);
  assert.match(half.note ?? '', /part of the search failed/);
  await assert.rejects(run(SALT, () => new HttpError('Rate limited by source', 429)), /Rate limited/);
});

test('a source that refuses is not asked again until the time it gave, and the page can say when', async () => {
  resetBrowserState();
  const calls: Record<string, number> = {};
  let t = 1_000_000_000_000;
  const inner = fakeFetch();
  const f = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const host = new URL(String(u)).hostname;
    calls[host] = (calls[host] ?? 0) + 1;
    return host === 'api.openalex.org' ? new Response('{}', { status: 429, headers: { 'Retry-After': '7200' } }) : inner(u, i);
  }) as typeof fetch;
  const check = async (claim: string) => { const r = await checkInBrowser(claim, { fetchImpl: f, now: () => t }); assert.ok(r.ok); return r.result; };
  const first = await check('Vitamin D supplements reduce respiratory infections');
  assert.match(first.sources.find((s) => s.source === 'openalex')?.error ?? '', /free daily limit for this network reached; available again around/);
  assert.ok(first.overview.notes.some((n) => /^Not searched: OpenAlex \(free daily limit/.test(n)));
  assert.ok(first.evidence.length > 0, 'the other sources still answer');
  t += 3_600_000;
  await check('Vitamin D supplements reduce influenza infections');
  assert.equal(calls['api.openalex.org'], 1, 'not asked while paused');
  t += 3_700_000;
  await check('Vitamin D supplements reduce asthma attacks');
  assert.equal(calls['api.openalex.org'], 2, 'asked again afterwards');
  resetBrowserState();
  assert.match(pauseMessage(60, t), /a minute or two/);
  assert.match(pauseMessage(600, t), /about 10 minutes/);
});

test('an unreadable reply is explained in the summary too, and a list of only recent papers says so', async () => {
  resetBrowserState();
  const recent = { resultList: { result: Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), source: 'MED', pmid: String(i + 1), pubYear: String(2024 + (i % 2)), title: `Coffee and liver cancer study number ${i}` })) } };
  const f = (async (u: RequestInfo | URL) => {
    const host = new URL(String(u)).hostname;
    if (host === 'www.ebi.ac.uk') return new Response(JSON.stringify(recent));
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  const r = await checkInBrowser('Coffee reduces liver cancer', { fetchImpl: f });
  assert.ok(r.ok);
  assert.ok(r.result.overview.notes.some((n) => /Semantic Scholar \(no readable reply/.test(n)), r.result.overview.notes.join('|'));
  assert.ok(!r.result.overview.notes.some((n) => /Not searched:.*Crossref/.test(n)));
  assert.ok(r.result.overview.notes.some((n) => /^Every record shown is from 2024 to 2025\. Older, well-known studies may exist/.test(n)));
  resetBrowserState();
});

test('a failed retraction check is said plainly, not listed as a missing search source', async () => {
  resetBrowserState();
  const one = { resultList: { result: [{ id: '1', source: 'MED', pmid: '1', doi: '10.1000/abc', pubYear: '2020', title: 'Coffee and liver cancer' }] } };
  const f = (async (u: RequestInfo | URL) => {
    if (new URL(String(u)).hostname === 'www.ebi.ac.uk') return new Response(JSON.stringify(one));
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  const r = await checkInBrowser('Coffee reduces liver cancer', { fetchImpl: f });
  assert.ok(r.ok);
  const notes = r.result.overview.notes;
  assert.ok(notes.some((n) => /^The retraction check in Crossref did not finish .*may be shown without a flag/.test(n)), notes.join('|'));
  assert.ok(!notes.some((n) => /Not searched:.*Crossref/.test(n)));
  resetBrowserState();
});

test('evaluation helpers: exact sign test and title matching', () => {
  assert.equal(signTest(0, 0), 1);
  assert.ok(Math.abs(signTest(8, 1) - 0.0390625) < 1e-12);
  assert.equal(titleKey('Vitamin&nbsp;C: <i>a</i> review.'.replace('&nbsp;', ' ')), titleKey('vitamin c a review'));
});

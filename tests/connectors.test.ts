import { test } from 'node:test';
import assert from 'node:assert/strict';
import { europePmcQuery, parseEuropePmc } from '../src/connectors/europepmc.ts';
import { normalizePmcid, normalizePmid } from '../src/core/dedupe.ts';
import { parseFactChecks } from '../src/connectors/factcheck.ts';
import { createFetchJson, HttpError } from '../src/connectors/http.ts';
import { parseOpenAlex, rebuildAbstract } from '../src/connectors/openalex.ts';
import { parseSemanticScholar } from '../src/connectors/semanticscholar.ts';
import { parseWikipedia } from '../src/connectors/wikipedia.ts';
import { europePmcResponse, factCheckResponse, openAlexResponse, semanticScholarResponse, wikipediaResponse } from './fixtures.ts';

test('OpenAlex: rebuilds abstracts, normalises DOIs, drops untitled and junk rows', () => {
  const items = parseOpenAlex(openAlexResponse);
  assert.equal(items.length, 2);
  assert.equal(items[0].doi, '10.1136/bmj.i6583');
  assert.equal(items[0].abstract, 'Vitamin D supplementation reduced respiratory infections');
  assert.equal(items[0].isPreprint, false); // host source type is "journal"
  assert.equal(items[0].pmid, '28202713');
  assert.deepEqual(items[0].sourceRecords, [{ source: 'openalex', id: 'W1', url: 'https://openalex.org/W1' }]);
  assert.equal(items[0].abstractSource, 'openalex');
  assert.equal(items[1].isRetracted, true);
  assert.equal(items[1].isPreprint, true);
});

test('OpenAlex: a generic "article" without a journal host is not called a journal publication', () => {
  const [w] = parseOpenAlex({ results: [{ id: 'https://openalex.org/W9', display_name: 'Some article', type: 'article', primary_location: { source: { type: 'repository' } } }] });
  assert.equal(w.isPreprint, null);
  assert.equal(w.pmid, null);
  assert.equal(w.abstractSource, null);
});

test('OpenAlex: javascript: landing URLs are discarded', () => {
  const items = parseOpenAlex(openAlexResponse);
  assert.equal(items[1].url, null);
});

test('OpenAlex: rebuildAbstract ignores hostile positions', () => {
  assert.equal(rebuildAbstract({ a: [0], b: [-1, 1e9, 'x', 1.5], c: [1] }), 'a c');
  assert.equal(rebuildAbstract(null), null);
  assert.equal(rebuildAbstract('nope'), null);
});

test('OpenAlex: non-object responses parse to an empty list', () => {
  assert.deepEqual(parseOpenAlex(null), []);
  assert.deepEqual(parseOpenAlex([1, 2]), []);
  assert.deepEqual(parseOpenAlex({ results: 'x' }), []);
});

test('Europe PMC: strips HTML, maps types, flags preprints and retractions', () => {
  const [meta, pre, retracted] = parseEuropePmc(europePmcResponse);
  assert.ok(!meta.abstract?.includes('<'));
  assert.match(meta.abstract ?? '', /participants & was safe/);
  assert.deepEqual(meta.publicationTypes, ['meta-analysis', 'systematic review', 'journal article']);
  assert.equal(meta.isOpenAccess, true);
  assert.equal(meta.year, 2017);
  assert.deepEqual(meta.authors, ['Martineau AR', 'Jolliffe DA', 'Hooper RL']);
  assert.equal(pre.title, 'Vitamin D levels and infection risk');
  assert.equal(pre.isPreprint, true);
  assert.equal(pre.url, 'https://europepmc.org/article/PPR/PPR1');
  assert.equal(retracted.isRetracted, true);
  assert.equal(meta.pmid, '28202713');
  assert.equal(meta.isRetracted, false); // PubMed record without the retracted type: "not flagged"
  assert.equal(pre.isRetracted, null); // preprint server: retraction status unknown
  assert.equal(meta.abstractSource, 'europepmc');
});

test('Europe PMC: query is restricted to title/abstract, ORs synonyms, wildcards stems, and admits no syntax', () => {
  assert.equal(
    europePmcQuery({ query: 'vaccines autism', concepts: [{ wordings: ['vaccines'] }, { wordings: ['autism', 'autism spectrum disorder'] }] }),
    'TITLE_ABS:(vaccin* AND (autism OR "autism spectrum disorder"))',
  );
  // Fallback without concepts, and hostile wordings are dropped rather than passed through.
  assert.equal(europePmcQuery({ query: 'coffee liver', concepts: [] }), 'TITLE_ABS:(coffee liver)');
  const q = europePmcQuery({ query: 'x', concepts: [{ wordings: ['coffee', 'a" OR (PUB_YEAR:2020', 'b) AND c:*', 'OR'] }] });
  assert.equal(q, 'TITLE_ABS:(coffe*)');
});

test('identifier normalisation accepts real forms and rejects junk', () => {
  assert.equal(normalizePmid('https://pubmed.ncbi.nlm.nih.gov/0123/'), '123');
  assert.equal(normalizePmid('12a'), null);
  assert.equal(normalizePmcid('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5310969'), 'PMC5310969');
  assert.equal(normalizePmcid('pmc42'), 'PMC42');
  assert.equal(normalizePmcid('42'), null);
});

test('Semantic Scholar: maps fields and DOI', () => {
  const [a, b] = parseSemanticScholar(semanticScholarResponse);
  assert.equal(a.doi, '10.1000/xyz123');
  assert.equal(a.url, 'https://doi.org/10.1000/xyz123');
  assert.deepEqual(a.publicationTypes, ['journalarticle', 'clinicaltrial']);
  assert.equal(b.doi, null);
});

test('Wikipedia: orders by search rank and drops off-site URLs', () => {
  const ctx = parseWikipedia(wikipediaResponse);
  assert.deepEqual(ctx.map((c) => c.title), ['Vitamin D', 'Vitamin D deficiency', 'Evil']);
  assert.equal(ctx[2].url, null);
});

test('Fact checks: maps ClaimReview fields', () => {
  const [f] = parseFactChecks(factCheckResponse);
  assert.equal(f.rating, 'Misleading');
  assert.equal(f.publisher, 'Example Fact Check');
});

test('fetchJson refuses hosts outside the allow-list and non-HTTPS URLs', async () => {
  const fj = createFetchJson({ userAgent: 't', fetchImpl: (async () => new Response('{}')) as typeof fetch });
  await assert.rejects(fj(new URL('https://evil.example/')), HttpError);
  await assert.rejects(fj(new URL('http://api.openalex.org/works')), HttpError);
  await assert.rejects(fj(new URL('https://169.254.169.254/latest/meta-data')), HttpError);
});

test('fetchJson never follows redirects and uses a Workers-compatible redirect mode', async () => {
  let seen: RequestInit | undefined;
  const redirecting = (async (_u: unknown, init?: RequestInit) => {
    seen = init;
    return new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/' } });
  }) as typeof fetch;
  const fj = createFetchJson({ userAgent: 't', fetchImpl: redirecting });
  await assert.rejects(fj(new URL('https://api.openalex.org/works')), /Redirect refused/);
  assert.equal(seen?.redirect, 'manual');
});

test('fetchJson enforces the response size cap', async () => {
  const big = JSON.stringify({ x: 'a'.repeat(5000) });
  const fj = createFetchJson({ userAgent: 't', maxBytes: 1000, fetchImpl: (async () => new Response(big)) as typeof fetch });
  await assert.rejects(fj(new URL('https://api.openalex.org/works')), /too large/);
});

test('fetchJson maps 429 and invalid JSON to HttpError without leaking the URL', async () => {
  const f429 = createFetchJson({ userAgent: 't', fetchImpl: (async () => new Response('', { status: 429 })) as typeof fetch });
  await assert.rejects(f429(new URL('https://api.openalex.org/works?api_key=SECRET')), (e: Error) => e.message === 'Rate limited by source' && !e.message.includes('SECRET'));
  const bad = createFetchJson({ userAgent: 't', fetchImpl: (async () => new Response('<html>')) as typeof fetch });
  await assert.rejects(bad(new URL('https://api.openalex.org/works')), /Invalid JSON/);
});

test('fetchJson classifies a timeout during the body download', async () => {
  const stalled = (async () =>
    new Response(
      new ReadableStream({
        pull(c) {
          c.error(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
        },
      }),
    )) as typeof fetch;
  const fj = createFetchJson({ userAgent: 't', fetchImpl: stalled });
  await assert.rejects(fj(new URL('https://www.ebi.ac.uk/x')), (e: Error) => e instanceof HttpError && e.message === 'Timed out');
});

test('fetchJson reports timeouts', async () => {
  const slow = (async (_u: unknown, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('t'), { name: 'TimeoutError' }))))) as typeof fetch;
  const fj = createFetchJson({ userAgent: 't', timeoutMs: 20, fetchImpl: slow });
  await assert.rejects(fj(new URL('https://api.openalex.org/works')), /Timed out/);
});

test('fetchJson maps 5xx to a sanitised HttpError', async () => {
  for (const status of [500, 502, 503]) {
    const fj = createFetchJson({ userAgent: 't', fetchImpl: (async () => new Response('upstream detail', { status })) as typeof fetch });
    await assert.rejects(fj(new URL('https://api.openalex.org/works?mailto=x')), (e: Error) => e instanceof HttpError && !e.message.includes('upstream detail') && !e.message.includes('mailto'));
  }
});

test('every parser survives malformed payloads without throwing', async () => {
  const { parseCrossrefUpdates } = await import('../src/connectors/crossref.ts');
  const junk: unknown[] = [null, undefined, 'x', 42, [], {}, { results: 'no' }, { resultList: { result: [null, 7, { title: { a: 1 } }] } },
    { data: [{ title: 5, externalIds: 'x' }] }, { message: { items: [{ DOI: 9, 'update-to': 'x' }] } }, { query: { search: [{ title: null }] } },
    { claims: [{ claimReview: 'x' }] }, { results: [{ title: ['array'], doi: {}, abstract_inverted_index: { a: ['x', -1] } }] }];
  for (const j of junk) {
    for (const parse of [parseOpenAlex, parseEuropePmc, parseSemanticScholar, parseWikipedia, parseFactChecks]) {
      const out = parse(j);
      assert.ok(Array.isArray(out));
      for (const item of out) assert.equal(typeof (item as { title: unknown }).title, 'string');
    }
    // Crossref fails closed: a reply without an item list is an error ("not checked"), never "no notices".
    const items = (j as { message?: { items?: unknown } } | null)?.message?.items;
    if (Array.isArray(items)) assert.ok(parseCrossrefUpdates(j, ['10.1000/x']) instanceof Map);
    else assert.throws(() => parseCrossrefUpdates(j, ['10.1000/x']), /Unexpected reply/);
  }
});

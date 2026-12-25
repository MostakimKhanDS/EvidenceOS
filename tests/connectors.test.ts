import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEuropePmc } from '../src/connectors/europepmc.ts';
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
  assert.equal(items[0].isPreprint, false);
  assert.equal(items[1].isRetracted, true);
  assert.equal(items[1].isPreprint, true);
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

// Crossref editorial notices: parsing untrusted replies, and applying notices to ranked records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askableDois, parseCrossrefUpdates, CROSSREF_MAX_DOIS } from '../src/connectors/crossref.ts';
import { applyEditorialCheck, rankEvidence } from '../src/core/pipeline.ts';
import type { ConnectorContext, EvidenceItem } from '../src/core/types.ts';

const notice = (doi: string, target: string, type: string, source = 'retraction-watch') => ({ DOI: doi, 'update-to': [{ DOI: target, type, source, updated: { 'date-time': '2010-02-06T00:00:00Z' } }] });

test('askableDois normalises, de-duplicates, drops unsafe DOIs and caps the count', () => {
  assert.deepEqual(askableDois(['https://doi.org/10.1000/ABC', '10.1000/abc', null, '10.1000/a,b', 'not a doi']), ['10.1000/abc']);
  const many = Array.from({ length: 30 }, (_, i) => `10.1000/x${i}`);
  assert.equal(askableDois(many).length, CROSSREF_MAX_DOIS);
});

test('parseCrossrefUpdates keeps only asked DOIs and known types, and survives hostile input', () => {
  const asked = ['10.1000/a', '10.1000/b'];
  const r = parseCrossrefUpdates(
    {
      message: {
        items: [
          notice('10.9999/n1', '10.1000/A', 'retraction'),
          notice('10.9999/n1', '10.1000/a', 'retraction'), // duplicate
          notice('10.9999/n2', '10.1000/b', 'expression_of_concern', 'publisher'),
          notice('10.9999/n3', '10.1000/other', 'retraction'), // not asked about
          notice('10.9999/n4', '10.1000/a', 'new_version'), // not an editorial notice
          { DOI: 42, 'update-to': 'x' },
          null,
          { DOI: '10.9999/n5', 'update-to': [{ DOI: '10.1000/b', type: '<script>', source: 'x' }] },
        ],
      },
    },
    asked,
  );
  assert.deepEqual(r.get('10.1000/a'), [{ kind: 'retraction', label: 'Retraction', noticeDoi: '10.9999/n1', date: '2010-02-06', via: 'Retraction Watch' }]);
  assert.deepEqual(r.get('10.1000/b')?.map((n) => [n.kind, n.via]), [['concern', 'publisher']]);
  assert.equal(r.has('10.1000/other'), false);
  assert.throws(() => parseCrossrefUpdates({ nope: true }, asked));
});

function rec(n: number, p: Partial<EvidenceItem>): EvidenceItem {
  const id = `openalex:W${n}`;
  return {
    id, title: 'Untitled', abstract: null, abstractSource: null, year: 2020, doi: null, pmid: null, pmcid: null, url: null, venue: null,
    authors: [], citationCount: null, isOpenAccess: null, publicationTypes: [], isRetracted: false, isPreprint: null,
    foundIn: ['openalex'], sourceRecords: [{ source: 'openalex', id, url: null, rank: n }], conflicts: [], similar: [], ...p,
  };
}
const ctxWith = (reply: unknown | Error): ConnectorContext => ({
  keys: {},
  fetchJson: async (url) => {
    assert.equal(url.hostname, 'api.crossref.org');
    if (reply instanceof Error) throw reply;
    return reply;
  },
});

test('a Crossref retraction marks the record retracted, records the disagreement, and moves it after valid records', async () => {
  const abstract = 'Coffee consumption reduced liver cancer incidence in a cohort.';
  const ranked = rankEvidence(
    [rec(1, { title: 'Coffee and liver cancer: cohort A', abstract, doi: '10.1000/a' }), rec(2, { title: 'Coffee and liver cancer: cohort B', abstract, doi: '10.1000/b' })],
    'Coffee reduces liver cancer',
    2026,
  );
  assert.equal(ranked[0].doi, '10.1000/a');
  const { evidence, status } = await applyEditorialCheck(ranked, ctxWith({ message: { items: [notice('10.9999/n1', '10.1000/a', 'retraction')] } }), 2026);
  assert.equal(status.ok, true);
  assert.equal(status.count, 2);
  assert.deepEqual(evidence.map((e) => e.doi), ['10.1000/b', '10.1000/a']);
  const a = evidence[1];
  assert.equal(a.isRetracted, true);
  assert.ok(a.signals.some((s) => s.key === 'retracted' && /Crossref, recorded by Retraction Watch/.test(s.basis)));
  assert.equal(a.conflicts.at(-1)?.field, 'retraction');
  assert.match(a.facts.retraction, /Flagged as retracted \(OpenAlex, Crossref\)/);
  // Checked and clean: said so, with the caveat.
  assert.deepEqual(evidence[0].editorialNotices, []);
  assert.match(evidence[0].facts.retraction, /No retraction, concern or correction notice in Crossref.*not a guarantee/);
});

test('Crossref failure or no DOIs leaves records unchanged and reports it', async () => {
  const ranked = rankEvidence([rec(1, { title: 'Coffee and liver cancer', abstract: 'Coffee and liver cancer.', doi: '10.1000/a' })], 'Coffee reduces liver cancer', 2026);
  const err = Object.assign(new Error('Rate limited by source'), { name: 'HttpError' });
  const failed = await applyEditorialCheck(ranked, ctxWith(err), 2026);
  assert.equal(failed.status.ok, false);
  assert.equal(failed.status.error, 'Rate limited by source');
  assert.equal(failed.evidence[0].editorialNotices, undefined);
  assert.doesNotMatch(failed.evidence[0].facts.retraction, /Crossref/);
  const none = await applyEditorialCheck(rankEvidence([rec(1, { title: 'Coffee and liver cancer', abstract: 'Coffee and liver cancer.' })], 'Coffee reduces liver cancer', 2026), ctxWith(new Error('must not be called')), 2026);
  assert.equal(none.status.skipped, 'no DOIs to check');
});

test('many notices: retractions listed first, at most three, and no "Corrected" badge on a retracted record', async () => {
  const ranked = rankEvidence([rec(1, { title: 'Coffee and liver cancer', abstract: 'Coffee and liver cancer.', doi: '10.1000/a' })], 'Coffee reduces liver cancer', 2026);
  const items = [
    notice('10.9999/c1', '10.1000/a', 'correction'),
    notice('10.9999/c2', '10.1000/a', 'erratum'),
    notice('10.9999/e1', '10.1000/a', 'expression_of_concern'),
    notice('10.9999/r1', '10.1000/a', 'retraction'),
  ];
  const { evidence } = await applyEditorialCheck(ranked, ctxWith({ message: { items } }), 2026);
  const e = evidence[0];
  assert.match(e.facts.retraction, /Crossref notices: retraction 10\.9999\/r1.*expression of concern 10\.9999\/e1.*; and 1 more$/);
  assert.ok(!e.signals.some((s) => s.key === 'corrected' || s.key === 'concern'));
  assert.ok(e.signals.some((s) => s.key === 'retracted'));
});

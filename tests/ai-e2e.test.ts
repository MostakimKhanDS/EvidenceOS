// The AI reading from settings to verdict, against a fake provider: what is sent, where, and what is trusted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES, fakeProvider, runCases } from '../scripts/ai-test.ts';
import { assessItem } from '../web/llm.js';

const KEY = 'test-key-not-real-123456';
const settings = { provider: 'groq', model: 'm', apiKey: KEY };
async function withFetch<T>(f: typeof fetch, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = f;
  try { return await run(); } finally { globalThis.fetch = real; }
}

test('offline end-to-end: an honest quote is kept and invented quotes are discarded', async () => {
  const r = await withFetch(fakeProvider(), () => runCases(settings));
  assert.deepEqual(r.map((x) => [x.ok, x.got]), [[true, 'supports'], [true, 'unverified'], [true, 'unverified'], [true, 'unverified']]);
});

test('the key goes only to the chosen provider, in a header: never in the address or the body', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  await withFetch(async (u, init) => { seen.push({ url: String(u), init: init! }); return fakeProvider()(u, init); }, () => assessItem(settings, CASES[0].claim, CASES[0], new AbortController().signal));
  assert.equal(seen.length, 1);
  assert.equal(new URL(seen[0].url).origin, 'https://api.groq.com');
  assert.ok(!seen[0].url.includes(KEY) && !String(seen[0].init.body).includes(KEY));
  assert.equal(new Headers(seen[0].init.headers).get('Authorization'), `Bearer ${KEY}`);
  assert.deepEqual([seen[0].init.credentials, seen[0].init.referrerPolicy], ['omit', 'no-referrer']);
});

test('provider failures give a plain message that never contains the key', async () => {
  const replies: Array<[() => Promise<Response>, RegExp]> = [
    [async () => new Response('', { status: 401 }), /rejected the API key/],
    [async () => new Response('', { status: 404 }), /does not know this model/],
    [async () => new Response('', { status: 429 }), /rate limit/],
    [async () => new Response(`oops ${KEY}`, { status: 500 }), /HTTP 500/],
    [async () => new Response('<html>'), /could not be read/],
    [async () => { throw new TypeError(`failed ${KEY}`); }, /could not be reached/],
  ];
  for (const [reply, expected] of replies) {
    await withFetch(reply as typeof fetch, () => assert.rejects(assessItem(settings, 'c', CASES[0], new AbortController().signal), (e: Error) => expected.test(e.message) && !e.message.includes(KEY)));
  }
});

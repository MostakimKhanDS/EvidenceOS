import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFetchJson } from '../src/connectors/http.ts';

const run = async (codes: number[], retries: number) => {
  let calls = 0;
  const f = createFetchJson({ userAgent: '', retries, retryDelayMs: 1, fetchImpl: async () => new Response('{"ok":1}', { status: codes[calls++] }) });
  const result = await f(new URL('https://api.openalex.org/works')).then(() => 'ok', (e: Error) => e.message);
  return { calls, result };
};

test('one retry after a 5xx reply; none after 429 or 4xx; off by default', async () => {
  assert.deepEqual(await run([503, 200], 1), { calls: 2, result: 'ok' });
  assert.deepEqual(await run([503, 502, 200], 1), { calls: 2, result: 'Source returned HTTP 502' });
  assert.deepEqual(await run([429, 200], 1), { calls: 1, result: 'Rate limited by source' });
  assert.deepEqual(await run([404, 200], 1), { calls: 1, result: 'Source returned HTTP 404' });
  assert.deepEqual(await run([503, 200], 0), { calls: 1, result: 'Source returned HTTP 503' });
});

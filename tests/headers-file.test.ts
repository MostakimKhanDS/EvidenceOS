import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderHeadersFile } from '../scripts/gen-headers.ts';

test('web/_headers is up to date with src/server/headers.ts (run npm run gen:headers)', () => {
  const onDisk = readFileSync(new URL('../web/_headers', import.meta.url), 'utf8');
  assert.equal(onDisk, renderHeadersFile());
});

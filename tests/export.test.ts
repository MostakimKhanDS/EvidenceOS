// Markdown export: escaping of untrusted text, safe links, and content that matches the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citation, exportFileName, mdText, safeUrl, toMarkdown } from '../web/export.js';
import { checkInBrowser, resetBrowserState } from '../src/client/browser.ts';
import { fakeFetch } from './fixtures.ts';

test('mdText neutralises Markdown and HTML from untrusted titles', () => {
  assert.equal(mdText('<img src=x onerror=alert(1)> **bold** [x](javascript:alert(1))\nline'), '\\<img src=x onerror=alert\\(1\\)\\> \\*\\*bold\\*\\* \\[x\\]\\(javascript:alert\\(1\\)\\) line');
  assert.equal(mdText('# Heading'), '\\# Heading');
  assert.equal(mdText('1. not a list'), '1\\. not a list');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('data:text/html,x'), null);
  assert.equal(safeUrl('https://doi.org/10.1000/a(b)'), 'https://doi.org/10.1000/a%28b%29');
});

test('exportFileName is short and safe', () => {
  assert.equal(exportFileName('Coffee reduces liver cancer!'), 'evidenceos-coffee-reduces-liver-cancer.md');
  assert.equal(exportFileName('../../etc/passwd'), 'evidenceos-etc-passwd.md');
  assert.equal(exportFileName('???'), 'evidenceos-claim.md');
});

test('toMarkdown exports the result with citations, quotes, signals and the disclaimer', async () => {
  resetBrowserState();
  const r = await checkInBrowser('Vitamin D supplements reduce respiratory infections', { fetchImpl: fakeFetch() });
  assert.ok(r.ok);
  if (!r.ok) return;
  const md = toMarkdown(r.result, { pageUrl: 'https://example.org/?claim=x', sourceNames: { openalex: 'OpenAlex', crossref: 'Crossref' } });
  assert.match(md, /^# Evidence for: Vitamin D supplements reduce respiratory infections/);
  assert.match(md, /It does not decide what is true/);
  assert.match(md, /Re-run: https:\/\/example\.org\/\?claim=x/);
  assert.equal((md.match(/^### \d+\. /gm) ?? []).length, r.result.evidence.length);
  const bmj = r.result.evidence.find((e) => e.doi === '10.1136/bmj.i6583')!;
  assert.ok(md.includes(citation(bmj)));
  assert.match(md, /\[doi:10\.1136\/bmj\.i6583\]\(https:\/\/doi\.org\/10\.1136\/bmj\.i6583\)/);
  const quoted = r.result.evidence.find((e) => e.finding?.sentence);
  if (quoted) assert.ok(md.includes(`> ${mdText(quoted.finding.sentence)}`));
  assert.match(md, /Crossref: \d+ DOIs checked/);
  assert.doesNotMatch(md, /javascript:/i);
});

// English Wikipedia (MediaWiki Action API). Background context only: it is
// shown separately and never counted as evidence.

                                                               
import { arr, httpUrl, num, obj, str } from './parse.js';

export function parseWikipedia(json         )                {
  const pages = arr(obj(obj(json).query).pages).map(obj);
  pages.sort((a, b) => (num(a.index) ?? 99) - (num(b.index) ?? 99));
  const out                = [];
  for (const p of pages) {
    const title = str(p.title, 300);
    const extract = str(p.extract, 1500);
    if (!title || !extract) continue;
    const url = httpUrl(p.fullurl);
    out.push({ title, extract, url: url && new URL(url).hostname === 'en.wikipedia.org' ? url : null });
  }
  return out;
}

export const wikipediaConnector                         = {
  id: 'wikipedia',
  async search(q, ctx) {
    const url = new URL('https://en.wikipedia.org/w/api.php');
    const p = url.searchParams;
    // Anonymous CORS request: required for browser calls (static build), harmless from servers.
    p.set('origin', '*');
    p.set('action', 'query');
    p.set('format', 'json');
    p.set('formatversion', '2');
    p.set('generator', 'search');
    // Long keyword queries returned no pages in live tests: use the first three concept words.
    p.set('gsrsearch', q.query.split(' ').slice(0, 3).join(' '));
    p.set('gsrlimit', '3');
    p.set('prop', 'extracts|info');
    p.set('exintro', '1');
    p.set('explaintext', '1');
    p.set('exsentences', '3');
    p.set('inprop', 'url');
    return parseWikipedia(await ctx.fetchJson(url));
  },
};


//# sourceURL=connectors/wikipedia.ts
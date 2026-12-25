// Google Fact Check Tools API (ClaimReview search). Needs a free API key
// (FACTCHECK_API_KEY). Skipped cleanly when no key is configured.

                                                                 
import { arr, httpUrl, obj, str } from './parse.js';

export function parseFactChecks(json         )                  {
  const out                  = [];
  for (const raw of arr(obj(json).claims)) {
    const c = obj(raw);
    const claimText = str(c.text, 1000);
    if (!claimText) continue;
    for (const rv of arr(c.claimReview).slice(0, 2)) {
      const r = obj(rv);
      out.push({
        claimText,
        claimant: str(c.claimant, 300),
        publisher: str(obj(r.publisher).name, 300),
        rating: str(r.textualRating, 200),
        url: httpUrl(r.url),
        reviewDate: str(r.reviewDate, 40),
      });
    }
  }
  return out;
}

export const factCheckConnector                           = {
  id: 'factcheck',
  skipReason: (ctx) => (ctx.keys.factCheck ? null : 'No FACTCHECK_API_KEY configured'),
  async search(q, ctx) {
    const url = new URL('https://factchecktools.googleapis.com/v1alpha1/claims:search');
    url.searchParams.set('query', q.claim);
    url.searchParams.set('languageCode', 'en');
    url.searchParams.set('pageSize', '5');
    url.searchParams.set('key', ctx.keys.factCheck ?? '');
    return parseFactChecks(await ctx.fetchJson(url));
  },
};


//# sourceURL=connectors/factcheck.ts
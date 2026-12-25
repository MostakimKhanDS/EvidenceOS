// Semantic Scholar Graph API: https://api.semanticscholar.org
// Works without a key from a shared, heavily rate-limited pool; 429s are
// expected and handled as a soft failure. SEMANTIC_SCHOLAR_API_KEY raises limits.

import { normalizeDoi, normalizePmcid, normalizePmid } from '../core/dedupe.js';
                                                                
import { arr, bool, httpUrl, num, obj, str, year } from './parse.js';

const FIELDS = 'title,abstract,year,venue,citationCount,isOpenAccess,publicationTypes,externalIds,url,authors';

export function parseSemanticScholar(json         )                 {
  const out                 = [];
  for (const raw of arr(obj(json).data)) {
    const r = obj(raw);
    const title = str(r.title, 1000);
    if (!title) continue;
    const ext = obj(r.externalIds);
    const doi = normalizeDoi(str(ext.DOI));
    const types = arr(r.publicationTypes)
      .map((t) => str(t, 100)?.toLowerCase())
      .filter((t)              => !!t);
    const isArxivOnly = !doi && !!str(ext.ArXiv) && !str(r.venue);
    const abstract = str(r.abstract, 20_000);
    const paperId = str(r.paperId, 100);
    const safePaperId = paperId && /^[0-9a-f]{40}$/.test(paperId) ? paperId : null;
    const pmc = str(String(ext.PubMedCentral ?? ''), 20);
    out.push({
      id: doi ? `doi:${doi}` : `semanticscholar:${paperId ?? title}`,
      title,
      abstract,
      abstractSource: abstract ? 'semanticscholar' : null,
      year: year(r.year),
      doi,
      pmid: normalizePmid(str(String(ext.PubMed ?? ''), 20)),
      pmcid: pmc ? normalizePmcid(/^pmc/i.test(pmc) ? pmc : `PMC${pmc}`) : null,
      url: doi ? `https://doi.org/${doi}` : httpUrl(r.url),
      venue: str(r.venue, 300),
      authors: arr(r.authors)
        .map((a) => str(obj(a).name, 200))
        .filter((a)              => a !== null)
        .slice(0, 6),
      citationCount: num(r.citationCount),
      isOpenAccess: bool(r.isOpenAccess),
      publicationTypes: types,
      isRetracted: null, // not exposed by this endpoint
      // Only an arXiv-only record is classed; venue strings alone do not establish journal publication.
      isPreprint: isArxivOnly ? true : null,
      foundIn: ['semanticscholar'],
      sourceRecords: [{ source: 'semanticscholar', id: paperId ?? title.slice(0, 80), url: safePaperId ? `https://www.semanticscholar.org/paper/${safePaperId}` : null }],
      conflicts: [],
      similar: [],
    });
  }
  return out;
}

export const semanticScholarConnector                          = {
  id: 'semanticscholar',
  async search(q, ctx) {
    const url = new URL('https://api.semanticscholar.org/graph/v1/paper/search');
    url.searchParams.set('query', q.query);
    url.searchParams.set('limit', String(q.limit));
    url.searchParams.set('fields', FIELDS);
    const headers                         = ctx.keys.semanticScholar ? { 'x-api-key': ctx.keys.semanticScholar } : {};
    return parseSemanticScholar(await ctx.fetchJson(url, { headers }));
  },
};


//# sourceURL=connectors/semanticscholar.ts
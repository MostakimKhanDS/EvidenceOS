// OpenAlex: https://developers.openalex.org
// Since Feb 2026 OpenAlex uses API keys with a daily usage budget. A free key
// is recommended (set OPENALEX_API_KEY); without one the budget is tiny.

import { normalizeDoi, normalizePmcid, normalizePmid } from '../core/dedupe.js';
import { normalizeWhitespace } from '../core/text.js';
                                                                
import { arr, bool, httpUrl, num, obj, str, year } from './parse.js';

const SELECT = 'id,ids,doi,display_name,publication_year,cited_by_count,open_access,type,is_retracted,primary_location,authorships,abstract_inverted_index';
const MAX_ABSTRACT_WORDS = 1500;

/** OpenAlex ships abstracts as {word: [positions]}; rebuild the text. */
export function rebuildAbstract(index         )                {
  const entries = Object.entries(obj(index));
  if (entries.length === 0) return null;
  const words           = [];
  for (const [word, positions] of entries) {
    for (const p of arr(positions)) {
      if (typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < MAX_ABSTRACT_WORDS) words[p] = word;
    }
  }
  const text = normalizeWhitespace(words.filter((w) => typeof w === 'string').join(' '));
  return text || null;
}

export function parseOpenAlex(json         )                 {
  const out                 = [];
  for (const raw of arr(obj(json).results)) {
    const r = obj(raw);
    const title = str(r.display_name, 1000);
    if (!title) continue;
    const doi = normalizeDoi(str(r.doi));
    const loc = obj(r.primary_location);
    const type = str(r.type)?.toLowerCase() ?? null;
    const native = str(r.id)?.replace('https://openalex.org/', '') ?? title;
    const ids = obj(r.ids);
    const abstract = rebuildAbstract(r.abstract_inverted_index);
    const sourceType = str(obj(loc.source).type)?.toLowerCase() ?? null;
    const workId = /^W\d{1,12}$/.test(native) ? native : null;
    out.push({
      id: doi ? `doi:${doi}` : `openalex:${native}`,
      title,
      abstract,
      abstractSource: abstract ? 'openalex' : null,
      year: year(r.publication_year),
      doi,
      pmid: normalizePmid(str(ids.pmid, 100)),
      pmcid: normalizePmcid(str(ids.pmcid, 100)),
      url: doi ? `https://doi.org/${doi}` : httpUrl(loc.landing_page_url),
      venue: str(obj(loc.source).display_name, 300),
      authors: arr(r.authorships)
        .map((a) => str(obj(obj(a).author).display_name, 200))
        .filter((a)              => a !== null)
        .slice(0, 6),
      citationCount: num(r.cited_by_count),
      isOpenAccess: bool(obj(r.open_access).is_oa),
      publicationTypes: type ? [type] : [],
      isRetracted: bool(r.is_retracted),
      // A generic "article" type is not evidence of journal publication; the host source type is.
      isPreprint: type === 'preprint' ? true : sourceType === 'journal' ? false : null,
      foundIn: ['openalex'],
      sourceRecords: [{ source: 'openalex', id: workId ?? native, url: workId ? `https://openalex.org/${workId}` : null }],
      conflicts: [],
      similar: [],
    });
  }
  return out;
}

export const openAlexConnector                          = {
  id: 'openalex',
  async search(q, ctx) {
    const url = new URL('https://api.openalex.org/works');
    url.searchParams.set('search', q.query);
    url.searchParams.set('per_page', String(q.limit));
    url.searchParams.set('select', SELECT);
    if (ctx.keys.openAlex) url.searchParams.set('api_key', ctx.keys.openAlex);
    return parseOpenAlex(await ctx.fetchJson(url));
  },
};


//# sourceURL=connectors/openalex.ts
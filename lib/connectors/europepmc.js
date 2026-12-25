// Europe PMC REST API (biomedical and life sciences, no key required):
// https://europepmc.org/RestfulWebService

import { normalizeDoi, normalizePmcid, normalizePmid } from '../core/dedupe.js';
import { porterStem } from '../core/stem.js';
import { stripTags } from '../core/text.js';
                                                                             
import { arr, bool, num, obj, str, year } from './parse.js';

function pubTypes(r                         )           {
  const list = obj(r.pubTypeList).pubType;
  const values = Array.isArray(list) ? list : [list];
  return values.map((v) => str(v, 200)?.toLowerCase()).filter((v)              => !!v);
}

export function parseEuropePmc(json         )                 {
  const out                 = [];
  for (const raw of arr(obj(obj(json).resultList).result)) {
    const r = obj(raw);
    const rawTitle = str(r.title, 1000);
    if (!rawTitle) continue;
    const title = stripTags(rawTitle).replace(/\.$/, '');
    const doi = normalizeDoi(str(r.doi));
    const types = pubTypes(r);
    const source = str(r.source);
    const id = str(r.id) ?? title;
    const abstract = str(r.abstractText, 20_000);
    const safeId = source && /^[A-Z]{3}$/.test(source) && /^[\w.-]+$/.test(id) ? `${source}/${id}` : null;
    const abstractText = abstract ? stripTags(abstract) : null;
    out.push({
      id: doi ? `doi:${doi}` : `europepmc:${source ?? 'X'}/${id}`,
      title,
      abstract: abstractText,
      abstractSource: abstractText ? 'europepmc' : null,
      year: year(r.pubYear),
      doi,
      pmid: normalizePmid(str(r.pmid, 20)),
      pmcid: normalizePmcid(str(r.pmcid, 20)),
      url: doi
        ? `https://doi.org/${doi}`
        : safeId
          ? `https://europepmc.org/article/${safeId}`
          : null,
      venue: str(obj(obj(r.journalInfo).journal).title, 300),
      authors: (str(r.authorString, 2000) ?? '')
        .split(',')
        .map((a) => a.trim().replace(/\.$/, ''))
        .filter(Boolean)
        .slice(0, 6),
      citationCount: num(r.citedByCount),
      isOpenAccess: bool(r.isOpenAccess),
      publicationTypes: types,
      // "retracted publication" marks a retracted paper; "retraction of publication" is the notice itself.
      // PubMed (MED) records carry that type when retracted, so its absence there means "not flagged".
      isRetracted: types.includes('retracted publication') ? true : source === 'MED' ? false : null,
      // MED (PubMed) and PMC hold journal literature; other sources (theses, patents, Agricola...) are unknown.
      isPreprint: source === 'PPR' || types.includes('preprint') ? true : source === 'MED' || source === 'PMC' ? false : null,
      foundIn: ['europepmc'],
      sourceRecords: [{ source: 'europepmc', id: safeId ?? id, url: safeId ? `https://europepmc.org/article/${safeId}` : null }],
      conflicts: [],
      similar: [],
    });
  }
  return out;
}

/** Europe PMC does not stem: "vaccines" misses "vaccination". A single word gets its Porter stem plus "*" when that is safely specific. */
function wildcard(w        )         {
  if (w.includes(' ')) return `"${w}"`;
  const st = porterStem(w);
  return st.length >= 5 && st !== w && w.startsWith(st) ? `${st}*` : w;
}

const SAFE_WORDING = /^[\p{L}\p{N}]+( [\p{L}\p{N}]+)*$/u;

/**
 * Europe PMC query restricted to title and abstract (TITLE_ABS). Without it the
 * search matches full text and returned mostly off-topic records in live tests.
 * Each concept becomes (wording OR "multi word wording"); concepts are ANDed.
 * Wordings come from the tokeniser or the curated lexicon (letters, digits and
 * single spaces only), so no query syntax can be injected; anything else is dropped.
 */
export function europePmcQuery(q                                         )         {
  const groups = (q.concepts ?? [])
    .map((c) =>
      c.wordings
        .map((w) => w.toLowerCase())
        .filter((w) => SAFE_WORDING.test(w) && !/^(and|or|not)$/.test(w))
        .map(wildcard),
    )
    .filter((g) => g.length > 0)
    .map((g) => (g.length === 1 ? g[0] : `(${g.join(' OR ')})`));
  if (groups.length > 0) return `TITLE_ABS:(${groups.join(' AND ')})`;
  const words = q.query.split(' ').filter((w) => SAFE_WORDING.test(w) && !/^(and|or|not)$/i.test(w));
  return `TITLE_ABS:(${words.join(' ')})`;
}

export const europePmcConnector                          = {
  id: 'europepmc',
  async search(q, ctx) {
    const url = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    url.searchParams.set('query', europePmcQuery(q));
    url.searchParams.set('format', 'json');
    url.searchParams.set('resultType', 'core');
    url.searchParams.set('pageSize', String(q.limit));
    return parseEuropePmc(await ctx.fetchJson(url));
  },
};


//# sourceURL=connectors/europepmc.ts
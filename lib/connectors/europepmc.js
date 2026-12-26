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
  const groups = (q.concepts ?? []).map(conceptGroup).filter((g) => g !== null);
  if (groups.length > 0) return `TITLE_ABS:(${groups.join(' AND ')})`;
  const words = q.query.split(' ').filter((w) => SAFE_WORDING.test(w) && !/^(and|or|not)$/i.test(w));
  return `TITLE_ABS:(${words.join(' ')})`;
}

function conceptGroup(c                        )                {
  const w = [...new Set(c.wordings.map((x) => x.toLowerCase()).filter((x) => SAFE_WORDING.test(x) && !/^(and|or|not)$/.test(x)).map(wildcard))];
  return w.length === 0 ? null : w.length === 1 ? w[0] : `(${w.join(' OR ')})`;
}

const REVIEWS = 'PUB_TYPE:("systematic review" OR "meta-analysis" OR "systematic-review")';
/** Records asked for by the reviews search and by the loosened search. */
const EXTRA = 25;
/** Below this many records the loosened search runs too. */
const ENOUGH = 20;
/** Share of the main concepts a record must have in the loosened search (at least two). */
const LOOSE_SHARE = 0.6;
const MAX_LOOSE_CONCEPTS = 6;

function choose   (xs     , k        )        {
  if (k === 0) return [[]];
  if (xs.length < k) return [];
  return [...choose(xs.slice(1), k - 1).map((c) => [xs[0], ...c]), ...choose(xs.slice(1), k)];
}

/**
 * The query with some concepts optional: any 60% of the exposure, outcome and topic concepts (at least two, with
 * one from each side when the claim has two sides). Population words are left out. Null when nothing can be dropped.
 * "Cutting down on salt lowers blood pressure" otherwise needs the word "cutting" in every record.
 */
export function europePmcLooseQuery(q                               )                {
  const main = (q.concepts ?? []).flatMap((c) => {
    const text = c.role === 'exposure' || c.role === 'outcome' || c.role === 'topic' ? conceptGroup(c) : null;
    return text ? [{ role: c.role, text }] : [];
  }).slice(0, MAX_LOOSE_CONCEPTS);
  const has = (g             , role        ) => g.some((c) => c.role === role);
  const twoSided = has(main, 'exposure') && has(main, 'outcome');
  const need = Math.max(2, Math.ceil(main.length * LOOSE_SHARE));
  if (main.length <= need) return null;
  const sets = choose(main, need).filter((g) => !twoSided || (has(g, 'exposure') && has(g, 'outcome')));
  return sets.length ? `TITLE_ABS:(${sets.map((g) => `(${g.map((c) => c.text).join(' AND ')})`).join(' OR ')})` : null;
}

/** Joins result lists. A record found by several searches keeps its best position. */
function joinLists(lists                  )                 {
  const out = new Map                      ();
  for (const list of lists) {
    for (const [i, e] of list.entries()) {
      const seen = out.get(e.id);
      const rank = Math.min(i + 1, seen?.sourceRecords[0].rank ?? Infinity);
      out.set(e.id, { ...(seen ?? e), sourceRecords: [{ ...(seen ?? e).sourceRecords[0], rank }] });
    }
  }
  return [...out.values()];
}

/**
 * Up to three searches: the full query; the same query limited to systematic reviews and meta-analyses, because
 * Europe PMC's own order often puts well-known reviews hundreds of places down; and, only when those find few
 * records, the loosened query. Chosen on development data (docs/EVALUATION.md, "Live search").
 */
export const europePmcConnector                          = {
  id: 'europepmc',
  async search(q, ctx) {
    const run = async (query        , limit        ) => {
      const url = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
      url.searchParams.set('query', query);
      url.searchParams.set('format', 'json');
      url.searchParams.set('resultType', 'core');
      url.searchParams.set('pageSize', String(limit));
      return parseEuropePmc(await ctx.fetchJson(url));
    };
    const strict = europePmcQuery(q);
    const results = await Promise.allSettled([run(strict, q.limit), run(`${strict} AND ${REVIEWS}`, EXTRA)]);
    const lists = () => results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const loose = europePmcLooseQuery(q);
    // Not after a failure: a struggling source gets no further requests.
    if (loose && lists().length === 2 && joinLists(lists()).length < ENOUGH) results.push(...(await Promise.allSettled([run(loose, EXTRA)])));
    const failed = results.find((r) => r.status === 'rejected');
    if (lists().length === 0 && failed) throw failed.reason;
    const items = joinLists(lists());
    return failed ? { items, note: 'part of the search failed, so some records may be missing' } : items;
  },
};


//# sourceURL=connectors/europepmc.ts
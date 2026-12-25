// Europe PMC REST API (biomedical and life sciences, no key required):
// https://europepmc.org/RestfulWebService

import { normalizeDoi } from '../core/dedupe.ts';
import { stripTags } from '../core/text.ts';
import type { Connector, EvidenceItem } from '../core/types.ts';
import { arr, bool, num, obj, str, year } from './parse.ts';

function pubTypes(r: Record<string, unknown>): string[] {
  const list = obj(r.pubTypeList).pubType;
  const values = Array.isArray(list) ? list : [list];
  return values.map((v) => str(v, 200)?.toLowerCase()).filter((v): v is string => !!v);
}

export function parseEuropePmc(json: unknown): EvidenceItem[] {
  const out: EvidenceItem[] = [];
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
    out.push({
      id: doi ? `doi:${doi}` : `europepmc:${source ?? 'X'}/${id}`,
      title,
      abstract: abstract ? stripTags(abstract) : null,
      year: year(r.pubYear),
      doi,
      url: doi
        ? `https://doi.org/${doi}`
        : source && /^[A-Z]{3}$/.test(source) && /^[\w.-]+$/.test(id)
          ? `https://europepmc.org/article/${source}/${id}`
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
      isRetracted: types.includes('retracted publication') ? true : null,
      isPreprint: source === 'PPR' || types.includes('preprint') ? true : source ? false : null,
      foundIn: ['europepmc'],
    });
  }
  return out;
}

export const europePmcConnector: Connector<EvidenceItem> = {
  id: 'europepmc',
  async search(q, ctx) {
    const url = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    url.searchParams.set('query', q.query);
    url.searchParams.set('format', 'json');
    url.searchParams.set('resultType', 'core');
    url.searchParams.set('pageSize', String(q.limit));
    return parseEuropePmc(await ctx.fetchJson(url));
  },
};

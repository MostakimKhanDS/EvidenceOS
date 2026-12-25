// Editorial notices (retractions, expressions of concern, corrections) from Crossref, which since 2023
// also carries the Retraction Watch database. One request per check, no key, CORS-enabled.
// API: https://api.crossref.org/works?filter=updates:<doi>,updates:<doi> (filters of one name are OR'd).
// Everything in the reply is untrusted: only DOIs we asked about are kept, and types are mapped
// to a closed set.

                                                                          
import { normalizeDoi } from '../core/dedupe.js';

/** At most this many DOIs per request (the records shown). */
export const CROSSREF_MAX_DOIS = 20;
/** Filter syntax uses commas, so DOIs containing a comma (rare, but legal) cannot be asked about safely. */
const SAFE_DOI = /^10\.\d{4,9}\/[^\s,]+$/;

const KIND                                                                   = {
  retraction: { kind: 'retraction', label: 'Retraction' },
  withdrawal: { kind: 'retraction', label: 'Withdrawal' },
  removal: { kind: 'retraction', label: 'Removal' },
  partial_retraction: { kind: 'concern', label: 'Partial retraction' },
  expression_of_concern: { kind: 'concern', label: 'Expression of concern' },
  correction: { kind: 'correction', label: 'Correction' },
  erratum: { kind: 'correction', label: 'Erratum' },
  corrigendum: { kind: 'correction', label: 'Corrigendum' },
};

export function askableDois(dois                      )           {
  const out           = [];
  for (const d of dois) {
    const n = normalizeDoi(d);
    if (n && SAFE_DOI.test(n) && !out.includes(n)) out.push(n);
    if (out.length >= CROSSREF_MAX_DOIS) break;
  }
  return out;
}

/** Notices per (normalised) DOI, for the DOIs asked about only. */
export function parseCrossrefUpdates(json         , asked          )                                 {
  const wanted = new Set(asked);
  const out = new Map                           (asked.map((d) => [d, []]));
  const items = (json                                     )?.message?.items;
  if (!Array.isArray(items)) throw new Error('Unexpected reply');
  for (const it of items) {
    const noticeDoi = normalizeDoi(typeof (it                     )?.DOI === 'string' ? (it                   ).DOI : null);
    const updates = (it                             )?.['update-to'];
    if (!noticeDoi || !Array.isArray(updates)) continue;
    for (const u of updates) {
      const target = normalizeDoi(typeof u?.DOI === 'string' ? u.DOI : null);
      const k = typeof u?.type === 'string' ? KIND[u.type.toLowerCase()] : undefined;
      if (!target || !wanted.has(target) || !k) continue;
      const dt = u?.updated?.['date-time'];
      const date = typeof dt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dt) ? dt.slice(0, 10) : null;
      const via = u?.source === 'retraction-watch' ? 'Retraction Watch' : 'publisher';
      const list = out.get(target) ;
      if (!list.some((n) => n.noticeDoi === noticeDoi && n.kind === k.kind)) list.push({ kind: k.kind, label: k.label, noticeDoi, date, via });
    }
  }
  return out;
}

export async function lookupEditorialNotices(dois          , ctx                  )                                          {
  if (!dois.length) return new Map();
  const url = new URL('https://api.crossref.org/works');
  url.searchParams.set('filter', dois.map((d) => `updates:${d}`).join(','));
  url.searchParams.set('rows', '100');
  url.searchParams.set('select', 'DOI,update-to');
  return parseCrossrefUpdates(await ctx.fetchJson(url), dois);
}


//# sourceURL=connectors/crossref.ts
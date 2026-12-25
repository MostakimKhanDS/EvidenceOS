import type { EvidenceItem } from './types.ts';

export function normalizeDoi(doi: string | null | undefined): string | null {
  if (!doi) return null;
  const d = doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/^doi:/, '');
  return /^10\.\d{4,9}\/\S+$/.test(d) ? d : null;
}

export function titleKey(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function mergeTwo(a: EvidenceItem, b: EvidenceItem): EvidenceItem {
  const longer = (x: string | null, y: string | null) => ((y?.length ?? 0) > (x?.length ?? 0) ? y : x);
  const anyTrue = (x: boolean | null, y: boolean | null) => (x === true || y === true ? true : x ?? y);
  return {
    id: a.doi ? a.id : b.doi ? b.id : a.id,
    title: a.title || b.title,
    abstract: longer(a.abstract, b.abstract),
    year: a.year ?? b.year,
    doi: a.doi ?? b.doi,
    url: a.url ?? b.url,
    venue: a.venue ?? b.venue,
    authors: a.authors.length >= b.authors.length ? a.authors : b.authors,
    citationCount:
      a.citationCount === null ? b.citationCount : b.citationCount === null ? a.citationCount : Math.max(a.citationCount, b.citationCount),
    isOpenAccess: anyTrue(a.isOpenAccess, b.isOpenAccess),
    publicationTypes: [...new Set([...a.publicationTypes, ...b.publicationTypes])],
    // A retraction flag from any source wins: false negatives are the costly error.
    isRetracted: anyTrue(a.isRetracted, b.isRetracted),
    // Peer-reviewed evidence from any source beats a preprint flag from another.
    isPreprint: a.isPreprint === false || b.isPreprint === false ? false : anyTrue(a.isPreprint, b.isPreprint),
    foundIn: [...new Set([...a.foundIn, ...b.foundIn])],
  };
}

/** Merges records describing the same work (same DOI, or same normalised title). */
export function dedupe(items: EvidenceItem[]): EvidenceItem[] {
  const byKey = new Map<string, EvidenceItem>();
  const titleToKey = new Map<string, string>();
  for (const item of items) {
    const doi = normalizeDoi(item.doi);
    const tk = titleKey(item.title);
    if (!tk) continue;
    const key = (doi && byKey.has(`doi:${doi}`) ? `doi:${doi}` : null) ?? titleToKey.get(tk) ?? (doi ? `doi:${doi}` : `t:${tk}`);
    const existing = byKey.get(key);
    const merged = existing ? mergeTwo(existing, item) : item;
    byKey.set(key, merged);
    titleToKey.set(tk, key);
  }
  return [...byKey.values()];
}

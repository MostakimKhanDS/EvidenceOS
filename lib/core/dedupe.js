// De-duplication across OpenAlex, Europe PMC and Semantic Scholar.
//
// Rules (docs/METHODOLOGY.md §3), conservative by design: a wrong merge hides a
// paper, a missed merge only shows it twice. Informed by the multi-field
// matching used in systematic-review deduplicators (e.g. ASySD, Hair et al. 2023).
//  1. Records sharing a DOI, PMID or PMCID are the same work, unless another
//     identifier of the same kind conflicts (two different DOIs never merge).
//  2. Records without a shared identifier merge on an identical normalised
//     title only if nothing contradicts it: no conflicting identifier, years
//     within one year of each other, and the same first-author surname when both
//     are known. Short titles (fewer than 4 words, e.g. "Editorial") need a
//     matching year AND first author.
//  3. Same-title records that fail rule 2 stay separate and point at each other
//     ("similar"), e.g. a preprint and its journal version with different DOIs.
//  4. Fields are combined from all members with every source kept (provenance).
//     Disagreements on year, retraction and preprint status are recorded.

                                                                           

export function normalizeDoi(doi                           )                {
  if (!doi) return null;
  const d = doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
    .replace(/^doi:/, '');
  return /^10\.\d{4,9}\/\S+$/.test(d) ? d : null;
}

/** Accepts "12345" or a pubmed.ncbi.nlm.nih.gov URL; returns digits without leading zeros. */
export function normalizePmid(v                           )                {
  if (!v) return null;
  const m = /^(?:https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?0*(\d{1,9})\/?$/.exec(v.trim());
  return m && m[1] !== '0' ? m[1] : null;
}

/** Accepts "PMC123", "123" with a PMC prefix elsewhere, or an NCBI PMC URL. Returns "PMC123". */
export function normalizePmcid(v                           )                {
  if (!v) return null;
  const m = /^(?:https?:\/\/(?:www\.)?ncbi\.nlm\.nih\.gov\/pmc\/articles\/)?PMC0*(\d{1,9})\/?$/i.exec(v.trim());
  return m ? `PMC${m[1]}` : null;
}

/** Letters and digits only, lower-cased, accents folded, without a leading article. */
export function titleKey(title        )         {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/^\s*(the|a|an)\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function titleWordCount(title        )         {
  return (title.match(/[\p{L}\p{N}]+/gu) ?? []).length;
}

/** Best-effort first-author surname: "Martineau AR" and "Adrian R. Martineau" both give "martineau". */
export function surname(author                    )                {
  if (!author) return null;
  const parts = author
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[.,]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return null;
  // Europe PMC style "Surname INITIALS": the last part is 1-3 capital letters.
  const last = parts[parts.length - 1];
  const name = parts.length > 1 && /^[A-Z]{1,3}$/.test(last) ? parts.slice(0, -1).join(' ') : last;
  return name.toLowerCase().replace(/[^a-z]/g, '') || null;
}

const ID_KINDS = ['doi', 'pmid', 'pmcid']         ;
                                                          

function idsOf(item              )      {
  const set = (v               ) => new Set(v ? [v] : []);
  return { doi: set(normalizeDoi(item.doi)), pmid: set(normalizePmid(item.pmid)), pmcid: set(normalizePmcid(item.pmcid)) };
}

/** False when both sides have an identifier of the same kind and none is shared. */
function compatible(a     , b     )          {
  for (const k of ID_KINDS) {
    if (a[k].size && b[k].size && ![...a[k]].some((v) => b[k].has(v))) return false;
  }
  return true;
}

class Groups {
  parent          ;
  ids       ;
  constructor(items                ) {
    this.parent = items.map((_, i) => i);
    this.ids = items.map(idsOf);
  }
  find(i        )         {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }
  /** Joins two groups if their identifiers are compatible. */
  union(a        , b        )       {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb || !compatible(this.ids[ra], this.ids[rb])) return;
    const [keep, drop] = ra < rb ? [ra, rb] : [rb, ra];
    for (const k of ID_KINDS) for (const v of this.ids[drop][k]) this.ids[keep][k].add(v);
    this.parent[drop] = keep;
  }
}

function yearsCompatible(a                , b                )                 {
  const ya = a.map((x) => x.year).filter((y)              => y !== null);
  const yb = b.map((x) => x.year).filter((y)              => y !== null);
  if (!ya.length || !yb.length) return null;
  return ya.some((x) => yb.some((y) => Math.abs(x - y) <= 1));
}

function authorsCompatible(a                , b                )                 {
  const sa = a.map((x) => surname(x.authors[0])).filter((s)              => !!s);
  const sb = b.map((x) => surname(x.authors[0])).filter((s)              => !!s);
  if (!sa.length || !sb.length) return null;
  return sa.some((x) => sb.includes(x));
}

function valuesBySource   (members                , get                               , fmt                  )                                             {
  const out                                             = [];
  for (const m of members) {
    const v = get(m);
    if (v !== null) out.push({ source: m.foundIn[0], value: fmt(v) });
  }
  return out;
}

/** Combines the members of one group into a single record. */
function fold(members                )               {
  const first = members[0];
  // A single record (possibly merged earlier) keeps its own conflicts and provenance.
  if (members.length === 1) return { ...first, similar: [] };
  const pick =    (get                               )           => {
    for (const m of members) {
      const v = get(m);
      if (v !== null) return v;
    }
    return null;
  };
  const conflicts                     = members.flatMap((m) => m.conflicts);

  // Year: earliest reported (online-first usually precedes print), disagreement shown.
  const years = valuesBySource(members, (e) => e.year, String);
  const distinctYears = [...new Set(years.map((y) => y.value))];
  const year = distinctYears.length ? Math.min(...distinctYears.map(Number)) : null;
  if (distinctYears.length > 1) conflicts.push({ field: 'year', values: years, resolution: `Showing the earliest year, ${year}.` });

  // Retraction: any "retracted" flag wins; a false negative is the costly error.
  const retr = valuesBySource(members, (e) => e.isRetracted, (v) => (v ? 'retracted' : 'not flagged'));
  const isRetracted = members.some((m) => m.isRetracted === true) ? true : members.some((m) => m.isRetracted === false) ? false : null;
  if (new Set(retr.map((r) => r.value)).size > 1) conflicts.push({ field: 'retraction', values: retr, resolution: 'Treated as retracted.' });

  // Preprint status: a disagreement is shown as unknown, never silently upgraded to "journal".
  const pre = valuesBySource(members, (e) => e.isPreprint, (v) => (v ? 'preprint' : 'journal publication'));
  const preSet = new Set(pre.map((p) => p.value));
  const isPreprint = preSet.size > 1 ? null : pick((e) => e.isPreprint);
  if (preSet.size > 1) conflicts.push({ field: 'preprint', values: pre, resolution: 'Publication status shown as unknown.' });

  const withAbstract = members.filter((m) => m.abstract).sort((a, b) => (b.abstract?.length ?? 0) - (a.abstract?.length ?? 0))[0];
  const doi = pick((e) => normalizeDoi(e.doi));
  const citations = members.map((m) => m.citationCount).filter((c)              => c !== null);
  const seen = new Set        ();

  return {
    id: doi ? `doi:${doi}` : first.id,
    title: first.title,
    abstract: withAbstract?.abstract ?? null,
    abstractSource: withAbstract?.abstractSource ?? null,
    year,
    doi,
    pmid: pick((e) => normalizePmid(e.pmid)),
    pmcid: pick((e) => normalizePmcid(e.pmcid)),
    url: doi ? `https://doi.org/${doi}` : pick((e) => e.url),
    venue: pick((e) => e.venue),
    authors: members.reduce((best, m) => (m.authors.length > best.length ? m.authors : best), first.authors),
    citationCount: citations.length ? Math.max(...citations) : null,
    // Open access means a free copy exists: one source finding it is enough.
    isOpenAccess: members.some((m) => m.isOpenAccess === true) ? true : members.some((m) => m.isOpenAccess === false) ? false : null,
    publicationTypes: [...new Set(members.flatMap((m) => m.publicationTypes))],
    isRetracted,
    isPreprint,
    foundIn: [...new Set(members.flatMap((m) => m.foundIn))],
    sourceRecords: members
      .flatMap((m) => m.sourceRecords)
      .filter((r) => {
        const k = `${r.source}:${r.id}`;
        return seen.has(k) ? false : (seen.add(k), true);
      }),
    conflicts,
    similar: [],
  };
}

/** Merges records describing the same work. See the rules at the top of this file. */
export function dedupe(items                )                 {
  const usable = items.filter((i) => titleKey(i.title));
  const g = new Groups(usable);

  // Rule 1: shared identifiers.
  const byId = new Map                ();
  usable.forEach((item, i) => {
    const ids = idsOf(item);
    for (const k of ID_KINDS) {
      for (const v of ids[k]) {
        const key = `${k}:${v}`;
        const prev = byId.get(key);
        if (prev === undefined) byId.set(key, i);
        else g.union(prev, i);
      }
    }
  });

  // Rule 2: identical normalised titles, if nothing contradicts the match.
  const byTitle = new Map                  ();
  usable.forEach((item, i) => {
    const k = titleKey(item.title);
    byTitle.set(k, [...(byTitle.get(k) ?? []), i]);
  });
  const membersOf = (root        ) => usable.filter((_, j) => g.find(j) === root);
  const notMerged                                  = [];
  for (const idxs of byTitle.values()) {
    for (let x = 1; x < idxs.length; x++) {
      for (let y = 0; y < x; y++) {
        const a = idxs[y];
        const b = idxs[x];
        const ra = g.find(a);
        const rb = g.find(b);
        if (ra === rb) continue;
        const ma = membersOf(ra);
        const mb = membersOf(rb);
        const yearsOk = yearsCompatible(ma, mb);
        const authorsOk = authorsCompatible(ma, mb);
        let reason                = null;
        if (!compatible(g.ids[ra], g.ids[rb])) reason = 'Same title but different identifiers: possibly a preprint and its journal version, or two different papers.';
        else if (yearsOk === false) reason = 'Same title but publication years more than one year apart.';
        else if (authorsOk === false) reason = 'Same title but different first authors.';
        else if (titleWordCount(usable[a].title) < 4 && !(yearsOk && authorsOk)) reason = 'Short, generic title without a matching year and first author.';
        if (reason) notMerged.push([a, b, reason]);
        else g.union(a, b);
      }
    }
  }

  // Fold each group, keeping first-seen order.
  const roots           = [];
  for (let i = 0; i < usable.length; i++) {
    const r = g.find(i);
    if (!roots.includes(r)) roots.push(r);
  }
  const folded = new Map                      (roots.map((r) => [r, fold(membersOf(r))]));
  // Ids must stay unique (the UI keys on them). Two groups can share a DOI only when
  // their other identifiers conflict; the later one is keyed by its source record.
  const usedIds = new Set        ();
  for (const e of folded.values()) {
    if (usedIds.has(e.id)) e.id = `${e.sourceRecords[0]?.source ?? 'record'}:${e.sourceRecords[0]?.id ?? usedIds.size}`;
    let n = 2;
    const base = e.id;
    while (usedIds.has(e.id)) e.id = `${base}#${n++}`;
    usedIds.add(e.id);
  }

  // Rule 3: cross-reference same-title records that stayed separate.
  for (const [a, b, reason] of notMerged) {
    const ea = folded.get(g.find(a));
    const eb = folded.get(g.find(b));
    if (!ea || !eb || ea === eb) continue;
    if (!ea.similar.some((s) => s.id === eb.id)) ea.similar.push({ id: eb.id, title: eb.title, reason });
    if (!eb.similar.some((s) => s.id === ea.id)) eb.similar.push({ id: ea.id, title: ea.title, reason });
  }
  return roots.map((r) => folded.get(r)                );
}


//# sourceURL=core/dedupe.ts
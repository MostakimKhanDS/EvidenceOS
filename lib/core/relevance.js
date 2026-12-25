// Lexical, concept-level relevance. It measures whether a record is ABOUT the
// claim's concepts. It says nothing about whether the record supports the claim.
//
//   coverage  = Σ weight(concept) × field(concept) / Σ weight(concept)
//               weight: exposure/outcome/topic 1, population 0.5, modifier 0.2
//               field:  1 if found in the title, 0.85 if only in the abstract, 0 if absent
//   together  = 1 if exposure and outcome (or all matched topic concepts) appear in the
//               same sentence or in the title, else 0
//   bm25      = Okapi BM25 over concept stems, normalised by the candidate maximum
//   relevance = 0.60 × coverage + 0.10 × together + 0.30 × bm25
//
// The weights were chosen on the SciFact train split (eval/README.md); before that they were
// 0.75 / 0.15 / 0.10. A record that fails the minimum-match rule is not dropped: it is
// tiered "weak", marked meetsMinimum = false and ranked after every record that passes.
//
// `relevance` is an ordinal ranking score in [0, 1]. It is not a probability and
// is not shown as a percentage. Users see a tier and the reasons instead.

import { matchConcept, matchStems,                                  } from './concepts.js';
import { splitSentences } from './findings.js';
                                                                     

export const TITLE_FIELD = 1;
export const ABSTRACT_FIELD = 0.85;
export const W_COVERAGE = 0.6;
export const W_TOGETHER = 0.1;
export const W_BM25 = 0.3;

export function bm25(queryTerms          , docs            , k1 = 1.2, b = 0.75)           {
  const n = docs.length;
  if (n === 0 || queryTerms.length === 0) return docs.map(() => 0);
  const avgdl = docs.reduce((s, d) => s + d.length, 0) / n || 1;
  const uniqueQ = [...new Set(queryTerms)];
  const df = new Map                ();
  const tfs = docs.map((d) => {
    const tf = new Map                ();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    return tf;
  });
  for (const q of uniqueQ) df.set(q, tfs.filter((tf) => tf.has(q)).length);
  return tfs.map((tf, i) => {
    const dl = docs[i].length;
    let score = 0;
    for (const q of uniqueQ) {
      const f = tf.get(q) ?? 0;
      if (f === 0) continue;
      const d = df.get(q) ?? 0;
      const idf = Math.log(1 + (n - d + 0.5) / (d + 0.5));
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * dl) / avgdl));
    }
    return score;
  });
}

                             
                
                          
 

                         
                    
                   
                                                                               
                
                                                                       
                   
                              
 

const isCore = (c         ) => c.role === 'exposure' || c.role === 'outcome' || c.role === 'topic';

function round(x        )         {
  return Math.round(x * 1000) / 1000;
}

/** Scores all candidate records for one analysed claim. */
export function scoreRecords(a               , records              )           {
  const concepts = a.concepts;
  const queryStems = [...new Set(concepts.flatMap((c) => c.alternatives.flat()))];
  const prepared = records.map((r) => ({ r, title: matchStems(r.title), abstract: r.abstract ? matchStems(r.abstract) : [] }));
  const raw = bm25(queryStems, prepared.map((p) => [...p.title, ...p.title, ...p.abstract]));
  const max = Math.max(0, ...raw);
  const totalWeight = concepts.reduce((s, c) => s + c.weight, 0) || 1;
  const exposure = concepts.filter((c) => c.role === 'exposure');
  const outcome = concepts.filter((c) => c.role === 'outcome');
  const hasRoles = exposure.length > 0 && outcome.length > 0;
  const core = concepts.filter(isCore);

  return prepared.map((p, i)         => {
    const matches                 = concepts.map((c) => {
      const t = matchConcept(c, p.title);
      const ab = t ? null : matchConcept(c, p.abstract);
      const hit = t ?? ab;
      const wording = hit ? c.wordings[hit.wording] : null;
      return { label: c.label, role: c.role, where: t ? 'title' : ab ? 'abstract' : null, via: wording && wording !== c.label ? wording : null };
    });
    const found = (c         ) => matches[concepts.indexOf(c)].where !== null;
    const covered = matches.reduce((s, m, k) => s + concepts[k].weight * (m.where === 'title' ? TITLE_FIELD : m.where === 'abstract' ? ABSTRACT_FIELD : 0), 0);
    const coverage = covered / totalWeight;
    const coreFound = core.filter(found);

    // Minimum-match rule: with exposure and outcome, each side needs at least one match;
    // otherwise at least half of the topic concepts (and at least two when the claim has two).
    const keep = hasRoles
      ? exposure.some(found) && outcome.some(found)
      : coreFound.length >= Math.min(2, core.length) && coreFound.length / Math.max(1, core.length) >= 0.5;

    // Same-sentence check: the strongest lexical sign that the record addresses the relationship.
    const units = [p.r.title, ...(p.r.abstract ? splitSentences(p.r.abstract).map((u) => u.text) : [])];
    const together = units.some((u) => {
      const s = matchStems(u);
      if (hasRoles) return exposure.some((c) => matchConcept(c, s)) && outcome.some((c) => matchConcept(c, s));
      return coreFound.length >= 2 && coreFound.every((c) => matchConcept(c, s));
    });

    const bm = max > 0 ? raw[i] / max : 0;
    const relevance = round(W_COVERAGE * coverage + W_TOGETHER * (together ? 1 : 0) + W_BM25 * bm);
    const coreShare = coreFound.length / Math.max(1, core.length);
    const tier                               = !keep ? 'weak' : coreShare === 1 && together ? 'strong' : coreShare >= 0.6 ? 'partial' : 'weak';

    const fmt = (m              ) => (m.via ? `${m.label} (as “${m.via}”)` : m.label);
    const inTitle = matches.filter((m) => m.where === 'title').map(fmt);
    const inAbstract = matches.filter((m) => m.where === 'abstract').map(fmt);
    const missing = matches.filter((m) => m.where === null).map((m) => m.label);
    const reasons           = [];
    if (inTitle.length) reasons.push(`In the title: ${inTitle.join(', ')}.`);
    if (inAbstract.length) reasons.push(`In the abstract only: ${inAbstract.join(', ')}.`);
    if (missing.length) reasons.push(`Not found: ${missing.join(', ')}.`);
    if (hasRoles) {
      reasons.push(together ? 'The exposure and the outcome are mentioned in the same sentence.' : 'The exposure and the outcome are never mentioned in the same sentence.');
    }
    if (!p.r.abstract) reasons.push('No abstract was available; relevance was judged from the title only.');
    if (!keep) {
      reasons.unshift(
        hasRoles
          ? `Possibly related only: it does not mention ${exposure.some(found) ? 'the outcome' : 'the exposure'} of the claim.`
          : 'Possibly related only: fewer than half of the claim’s key concepts were found.',
      );
    }

    return { relevance, coverage: round(coverage), keep, related: coreFound.length > 0, match: { tier, meetsMinimum: keep, concepts: matches, together, titleOnly: !p.r.abstract, reasons } };
  });
}


//# sourceURL=core/relevance.ts
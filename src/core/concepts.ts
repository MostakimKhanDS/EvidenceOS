// Claim analysis and concept matching.
//
// A claim such as "Coffee drinking reduces the risk of liver cancer" is split, by
// fixed rules, into:
//   predicate  "reduces"            -> direction "decrease"
//   exposure   coffee (+ modifier "drinking")
//   outcome    liver cancer          (synonyms: hepatocellular carcinoma, hepatoma, HCC)
//   ignored    risk                  (generic word)
// Concepts are then matched in titles, abstracts and single sentences using
// Porter stems and the curated synonym list. Nothing here is statistical or
// learned; every decision can be traced to a rule in this file or lexicon.ts.

import { CLAIM_NEGATORS, GENERIC_TERMS, HUMAN_TERMS, MODIFIER_TERMS, POPULATION_CLASSES, PREDICATES, SYNONYM_GROUPS, type Direction } from './lexicon.ts';
import { porterStem } from './stem.ts';
import { isStopword } from './text.ts';

export type ConceptRole = 'exposure' | 'outcome' | 'topic' | 'population' | 'modifier';

export interface Concept {
  /** The words as written in the claim. */
  label: string;
  role: ConceptRole;
  /** Display forms of every accepted wording (the claim's own first). */
  wordings: string[];
  /** Stem sequences for each wording, aligned with `wordings`. */
  alternatives: string[][];
  weight: number;
}

export interface ClaimAnalysis {
  concepts: Concept[];
  /** The claim, and its exposure side, as raw words (used for loss and comparison wording). */
  text: string;
  exposureText: string;
  /** null when the claim has no recognisable predicate ("reduces", "causes", ...). */
  direction: Direction | null;
  /** For a negated claim ("does not cause"), the direction that is being denied. */
  deniedDirection: Exclude<Direction, 'no-effect'> | null;
  predicate: string | null;
  /** Generic claim words that were not used for matching ("risk", "effect"). */
  ignored: string[];
  /** Population classes the claim names (children, adults, pregnancy, animals, laboratory). */
  populations: string[];
}

export const ROLE_WEIGHT: Record<ConceptRole, number> = { exposure: 1, outcome: 1, topic: 1, population: 0.5, modifier: 0.2 };

/** Lower-cases, drops possessive 's, and splits into word tokens (stop-words kept). */
export function rawTokens(s: string): string[] {
  return s.toLowerCase().replace(/['’]s\b/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

type Span = { stem: string; start: number };
// Bounded per-isolate cache: one check tokenises the same title/abstract several times.
const SPAN_CACHE = new Map<string, Span[]>();
const SPAN_CACHE_MAX = 500;

/** Matching tokens with their character offsets in `s` (stop-words removed, Porter-stemmed). Do not mutate the result. */
export function stemSpans(s: string): Span[] {
  const hit = SPAN_CACHE.get(s);
  if (hit) return hit;
  // Same length as `s`, so offsets stay valid: possessive 's becomes two spaces.
  const text = s.toLowerCase().replace(/['’]s\b/g, '  ');
  const out: Span[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (!isStopword(m[0])) out.push({ stem: porterStem(m[0]), start: m.index });
  }
  if (SPAN_CACHE.size >= SPAN_CACHE_MAX) SPAN_CACHE.clear();
  SPAN_CACHE.set(s, out);
  return out;
}

/** Tokens used for matching: stop-words removed, Porter-stemmed. */
export function matchStems(s: string): string[] {
  return stemSpans(s).map((x) => x.stem);
}

const SYNONYM_INDEX: Array<{ words: string[]; group: string[] }> = SYNONYM_GROUPS.flatMap((group) =>
  group.map((member) => ({ words: rawTokens(member).map(porterStem), group })),
).sort((a, b) => b.words.length - a.words.length); // longest phrase first

const POPULATION_INDEX: Array<{ words: string[]; cls: string }> = Object.entries(POPULATION_CLASSES)
  .flatMap(([cls, members]) => members.map((m) => ({ words: rawTokens(m).map(porterStem), label: m, cls })))
  .sort((a, b) => b.words.length - a.words.length);

const CHILD_WORDINGS = ['children', 'child', 'childhood', 'paediatric', 'pediatric', 'kids'];

const PREDICATE_INDEX = PREDICATES.map((p) => ({ ...p, words: rawTokens(p.phrase) })).sort((a, b) => b.words.length - a.words.length);

function startsWithAt(tokens: string[], i: number, words: string[]): boolean {
  if (i + words.length > tokens.length) return false;
  for (let k = 0; k < words.length; k++) if (tokens[i + k] !== words[k]) return false;
  return true;
}

function isShortToken(t: string): boolean {
  return t.length === 1 || /^\d+$/.test(t);
}

function makeConcept(label: string, role: ConceptRole, wordings: string[]): Concept {
  const uniq = [...new Set([label, ...wordings])];
  return { label, role, wordings: uniq, alternatives: uniq.map(matchStems).filter((a) => a.length > 0), weight: ROLE_WEIGHT[role] };
}

/** Extracts concepts from one side of the claim (subject or object). */
function extractConcepts(tokens: string[], role: ConceptRole, ignored: string[], populations: Set<string>): Concept[] {
  const out: Concept[] = [];
  const stems = tokens.map(porterStem);
  let i = 0;
  while (i < tokens.length) {
    const syn = SYNONYM_INDEX.find((s) => startsWithAt(stems, i, s.words));
    if (syn) {
      out.push(makeConcept(tokens.slice(i, i + syn.words.length).join(' '), role, syn.group));
      i += syn.words.length;
      continue;
    }
    const pop = POPULATION_INDEX.find((p) => startsWithAt(stems, i, p.words));
    if (pop) {
      populations.add(pop.cls);
      // Only the children class is a set of interchangeable words; "women" is not "men".
      const label = tokens.slice(i, i + pop.words.length).join(' ');
      out.push(makeConcept(label, 'population', pop.cls === 'children' ? CHILD_WORDINGS : []));
      i += pop.words.length;
      continue;
    }
    const t = tokens[i];
    i++;
    if (isStopword(t) || isStopword(porterStem(t))) continue;
    if (isShortToken(t)) {
      // "vitamin d", "type 2", "hepatitis b": a short token binds to the previous word.
      const prev = out[out.length - 1];
      if (prev && prev.role !== 'population' && prev.role !== 'modifier' && prev.wordings.length === 1) {
        out[out.length - 1] = makeConcept(`${prev.label} ${t}`, prev.role, []);
      }
      continue;
    }
    if (GENERIC_TERMS.has(t)) {
      ignored.push(t);
      continue;
    }
    if (MODIFIER_TERMS.has(t)) {
      out.push(makeConcept(t, 'modifier', []));
      continue;
    }
    out.push(makeConcept(t, role, []));
  }
  return out;
}

/** Splits a claim into predicate, direction and role-tagged concepts. Never throws. */
export function analyzeClaim(claim: string): ClaimAnalysis {
  const tokens = rawTokens(claim);
  let predIndex = -1;
  let pred: (typeof PREDICATE_INDEX)[number] | null = null;
  // Words inside a known phrase are never the verb: "birth control pills cause weight gain".
  const stems = tokens.map(porterStem);
  const inPhrase = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    const syn = SYNONYM_INDEX.find((s) => s.words.length > 1 && startsWithAt(stems, i, s.words));
    if (syn) {
      for (let k = 0; k < syn.words.length; k++) inPhrase.add(i + k);
      i += syn.words.length - 1;
    }
  }
  for (let i = 0; i < tokens.length && !pred; i++) {
    if (inPhrase.has(i)) continue;
    const p = PREDICATE_INDEX.find((x) => startsWithAt(tokens, i, x.words));
    if (p) {
      pred = p;
      predIndex = i;
    }
  }

  // "Cold weather makes joint pain worse": the verb is split around the outcome.
  const make = pred ? -1 : tokens.findIndex((t) => t === 'make' || t === 'makes');
  const last = tokens[tokens.length - 1];
  if (make > 0 && make < tokens.length - 2 && (last === 'worse' || last === 'better')) {
    pred = { phrase: `${tokens[make]} … ${last}`, direction: last === 'worse' ? 'increase' : 'benefit', words: [tokens[make]] };
    predIndex = make;
    tokens.pop();
  }

  const ignored: string[] = [];
  const populations = new Set<string>();
  let concepts: Concept[];
  let exposureText = '';
  let direction: Direction | null = null;
  let deniedDirection: ClaimAnalysis['deniedDirection'] = null;

  if (pred) {
    const negated = tokens.slice(Math.max(0, predIndex - 3), predIndex).some((t) => CLAIM_NEGATORS.includes(t));
    const after = tokens.slice(predIndex + pred.words.length);
    let subject = tokens.slice(0, predIndex);
    let object = after;
    if (pred.words[pred.words.length - 1] === 'by') {
      // Passive predicate phrase: "Activation is inhibited by ROS".
      subject = after;
      object = tokens.slice(0, predIndex);
    } else if (after[0] === 'by') {
      // Passive voice: "Heart attack risk is lowered by aspirin".
      subject = after.slice(1);
      object = tokens.slice(0, predIndex);
    } else if (pred.words.length >= 2 && pred.words[pred.words.length - 1] === 'between') {
      // "link between X and Y"
      const and = after.indexOf('and');
      subject = and > 0 ? after.slice(0, and) : after;
      object = and > 0 ? after.slice(and + 1) : [];
    }
    exposureText = subject.join(' ');
    const exposure = extractConcepts(subject, 'exposure', ignored, populations);
    const outcome = extractConcepts(object, 'outcome', ignored, populations);
    const hasRole = (cs: Concept[], r: ConceptRole) => cs.some((c) => c.role === r);
    if (hasRole(exposure, 'exposure') && hasRole(outcome, 'outcome')) {
      concepts = [...exposure, ...outcome];
      direction = negated ? 'no-effect' : pred.direction;
      deniedDirection = negated ? pred.direction : null;
    } else {
      // One side is empty ("It reduces cancer"): keep the words, but no direction can be checked.
      concepts = [...exposure, ...outcome].map((c) => (c.role === 'exposure' || c.role === 'outcome' ? { ...c, role: 'topic' as const } : c));
    }
  } else {
    concepts = extractConcepts(tokens, 'topic', ignored, populations);
  }

  // De-duplicate by label (first role wins).
  const seen = new Set<string>();
  concepts = concepts.filter((c) => (seen.has(c.label) ? false : (seen.add(c.label), true)));

  // A claim reduced to fewer than two topical concepts would search far too broadly:
  // put the generic words back as ordinary topic concepts.
  const core = concepts.filter((c) => c.role !== 'population' && c.role !== 'modifier');
  if (core.length < 2) {
    for (const g of ignored.splice(0)) if (!seen.has(g)) concepts.push(makeConcept(g, 'topic', []));
  }

  return {
    concepts,
    text: tokens.join(' '),
    exposureText,
    direction,
    deniedDirection,
    predicate: pred ? pred.phrase : null,
    ignored,
    populations: [...populations],
  };
}

// ---------- matching ----------

/** Finds `alt` in `stems`: adjacent for phrases with a short token, otherwise within a small window. */
export function findSequence(stems: string[], alt: string[]): number {
  if (alt.length === 0) return -1;
  const strict = alt.some(isShortToken);
  const window = strict ? alt.length : alt.length + 2;
  for (let i = 0; i < stems.length; i++) {
    if (stems[i] !== alt[0]) continue;
    let pos = i;
    let ok = true;
    for (let k = 1; k < alt.length; k++) {
      const limit = strict ? pos + 1 : Math.min(stems.length - 1, i + window - 1);
      let found = -1;
      for (let j = pos + 1; j <= limit && j < stems.length; j++) {
        if (stems[j] === alt[k]) {
          found = j;
          break;
        }
      }
      if (found < 0) {
        ok = false;
        break;
      }
      pos = found;
    }
    if (ok) return i;
  }
  return -1;
}

/** All start positions (and lengths in stems) of any wording of `c` in `stems`. */
export function findAll(c: Concept, stems: string[]): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const alt of c.alternatives) {
    for (let from = 0; from < stems.length; ) {
      const pos = findSequence(stems.slice(from), alt);
      if (pos < 0) break;
      out.push({ start: from + pos, end: from + pos + alt.length - 1 });
      from += pos + 1;
    }
  }
  return out;
}

/** Returns the index of the first matching wording, or -1. */
export function matchConcept(c: Concept, stems: string[]): { wording: number; position: number } | null {
  for (let w = 0; w < c.alternatives.length; w++) {
    const pos = findSequence(stems, c.alternatives[w]);
    if (pos >= 0) return { wording: w, position: pos };
  }
  return null;
}

/** Population words as stop-word-free stems ("in vitro" -> ["vitro"]), for matching cached spans. */
const POPULATION_SPAN_INDEX = new Map<string, Array<{ words: string[]; cls: string }>>();
for (const [cls, members] of Object.entries(POPULATION_CLASSES)) {
  for (const m of members) {
    const words = matchStemsUncached(m);
    if (words.length) POPULATION_SPAN_INDEX.set(words[0], [...(POPULATION_SPAN_INDEX.get(words[0]) ?? []), { words, cls }]);
  }
}

function matchStemsUncached(s: string): string[] {
  return rawTokens(s)
    .filter((t) => !isStopword(t))
    .map(porterStem);
}

/** Population classes mentioned in a text (matched on the cached stem spans, indexed by first stem). */
export function populationsIn(text: string): Set<string> {
  const tokens = matchStems(text);
  const found = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const candidates = POPULATION_SPAN_INDEX.get(tokens[i]);
    if (!candidates) continue;
    for (const p of candidates) if (startsWithAt(tokens, i, p.words)) found.add(p.cls);
  }
  return found;
}

/** Display words for the search APIs: one wording per concept, modifiers left out. */
export function searchWords(a: ClaimAnalysis, max: number): string[] {
  const words: string[] = [];
  for (const c of a.concepts) {
    if (c.role === 'modifier') continue;
    for (const w of c.label.split(' ')) if (!words.includes(w)) words.push(w);
  }
  return words.slice(0, max);
}

const HUMAN_STEMS = new Set(HUMAN_TERMS.map((h) => porterStem(rawTokens(h)[0])));

/** Whether a text mentions people (participants, patients, adults, cohort, ...). */
export function mentionsHumans(text: string): boolean {
  return stemSpans(text).some((x) => HUMAN_STEMS.has(x.stem));
}

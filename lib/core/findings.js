// Rule-based finding cues: does a sentence in the abstract (or the title) state a
// result about the claimed exposure -> outcome relationship, and does its wording
// point the same way as the claim?
//
// This is NOT semantic entailment. It is a transparent set of keyword rules:
// sentence selection (both concepts present, not a background/aim sentence),
// direction words, a NegEx-style negation window (Chapman et al. 2001), clause
// splitting at contrast words, and ratio/confidence-interval reading. Anything
// ambiguous returns "unclear". Every non-unclear label carries the verbatim
// sentence it came from, so a reader can check it.

import { findAll, matchConcept, matchStems, mentionsHumans, populationsIn, stemSpans,                                  } from './concepts.js';
                                              
                                                       

export const FINDINGS_METHOD = 'rules-v3';
const MAX_SENTENCE_CHARS = 600;
/** A cue counts only within this many characters of both an exposure and an outcome mention. */
const NEAR_CHARS = 90;
/**
 * A finding sentence may leave out part of a long concept list ("folic acid" for "folic acid and vitamin B12")
 * when the title and abstract together name the rest. Shares of the claim's exposure and outcome concepts
 * needed in the sentence itself, and in the whole record. Chosen on SciFact train (docs/EVALUATION.md).
 */
export const COVERAGE = { exposure: 0.5, outcome: 0.5, record: 0.8 };
/** Lists shorter than this must always match in full. */
const PARTIAL_FROM = 3;

                                                                                                                 
                                                            

const HEADER = /^(background|introduction|context|importance|objectives?|aims?|purpose|methods?|design|setting|participants|interventions?|main outcome measures?|measurements|results?|findings|conclusions?|interpretation|discussion|significance)\b[:.]?\s*/i;
const BACKGROUND_HEADERS = /^(background|introduction|context|importance|objectives?|aims?|purpose|methods?|design|setting|participants|interventions?|main outcome measures?|measurements)$/i;

/** Sentences that state aims, hypotheses or prior beliefs rather than findings. */
const NOT_A_FINDING = [
  /\b(we|this study|this review|the present study|the aim|our aim|our objective)\s+(aimed|aims|sought|seeks|investigated|investigates|examined|examines|assessed|assesses|evaluated|evaluates|explored|explores|is to|was to|were to)\b/i,
  /\b(to assess|to evaluate|to examine|to investigate|to determine|to explore|to compare|to quantify|to estimate)\b/i,
  /\bwhether\b/i,
  /\bhypothes/i,
  /\b(has|have) been (suggested|proposed|reported|hypothesi[sz]ed|claimed)\b/i,
  /\b(previous|prior|earlier) (studies|research|reports|work)\b/i,
  /\b(remains?|is|are) (unclear|unknown|controversial|debated|uncertain)\b/i,
  /\blittle is known\b/i,
  /\bfor (the )?(prevention|preventing|prevent|reducing|reduction|treating|treatment|management) of\b|\bfor (preventing|reducing|treating)\b/i,
  /\?\s*$/,
  // Reported beliefs, claims and history rather than results.
  /\b(misinformation|myths?|beliefs?|believed|blamed?|fears?|rumou?rs?|perceptions?|what'?s known|what is known|it is (widely )?(believed|thought))\b/i,
  /\b(described|claimed|argued|popularized|popularised|asserted) (that|the)\b/i,
  /\b(agree[sd]?|agreeing|endors\w*|thought) (with|that|to)\b/i,
  /^\s*despite\b/i,
  /\bclaim(s|ed|ing)? (that|the)\b/i,
  /\b(controvers(y|ies)|popular wisdom|protocol for)\b/i,
  // Purpose and advice ("a strategy to prevent ..."), not a measured result.
  /\b(strateg(y|ies)|rationale|measures?|polic(y|ies)|recommend\w*|advised|widely used|often)\b[^.;]{0,60}\bto (help )?(prevent|reduce|lower|protect)\b/i,
  // Advice to a risk group, and open disagreement ("effective, but there is disagreement about ...").
  /\b(are|is|be|were|was) (\w+ly )?(advised|recommended|encouraged|urged|instructed|told) (to|that)\b/i,
  /\b(disagreements?|debated?|dispute[sd]?|no consensus|unresolved)\b/i,
  // Standing opinion rather than a result.
  /\b((has|have) (long |often |traditionally |widely )?been|(is|are) (often|widely|commonly|generally|traditionally|usually)) (considered|regarded|thought|viewed|seen|said|assumed)\b/i,
  // "linked to other problems, such as X": a list of examples, not a result about X.
  /\b(other|various|many|several|numerous) ([\w-]+,? ){0,3}(such as|including|like)\b/i,
];

/** "might" and "could" state a possibility. ("may" is common in authors' conclusions: kept, and flagged as tentative.) */
const SPECULATIVE = /\b(might|could)\s+(\w+\s+){0,2}?(be|have|help|reduce|lower|decrease|prevent|protect|increase|raise|cause|improve|lead|contribute|play|explain)\b/i;
/** Comparing doses, or two arms that did equally well, says nothing about the exposure against none. */
const DOSE_OR_EQUAL = /\b(similarly|equally|comparably|as) effective\b|\bthan\s+(with\s+)?\d+(\.\d+)?\s?(mg|g|µg|mcg|iu|ml|units?)\b/i;
/** The people without the exposure ("adults who did not floss"), put before the exposure's name. */
const EXPOSURE_NEGATED = /\b(((did|do|does|had|have|has|who|were|was|are) (not|never))|(didn|don|doesn|hadn|haven|weren)['’]t|not|never)\s+((\w+ly|currently|ever)\s+)?((us|tak|receiv|eat|drink|drunk|consum|wear|get|got|given|giv|have|practi[cs]|undergo|perform|do|report|exposed|treated|supplement|vaccinat)\w*\s+(to\s+|with\s+|any\s+|the\s+|of\s+)*)?$/i;
/** The outcome word describes who was studied ("obese individuals"), not what changed. */
const OUTCOME_AS_GROUP = /^\s+(individuals|people|persons|patients|subjects|participants|adults|children|adolescents|teenagers|women|men|mothers|mice|rats)\b/i;
/** "to prevent X" states a purpose, unless it follows a verb of finding ("was found to prevent X"). */
const PURPOSE_BEFORE = /(\S+)\s+to\s+(\w+ly\s+)?$/i;
const FINDING_TO = /^(found|shown|seen|observed|reported|demonstrated|proved|proven|appear(s|ed)?|seem(s|ed)?|likely|unlikely|tend(s|ed)?|known|able|continue[sd]?|failed|fail|fails|help(s|ed)?|led|lead|confirmed|estimated|ability|due|related|linked|attributed)$/i;
const RATIO_POINT = /\b(?:RR|OR|HR|IRR|aOR|aHR|aRR)\b\s*[=:,]?\s*(\d+(?:\.\d+)?)/;
/** Words that mark a sentence as this study's own result. */
const OWN_RESULT = /\b(we|our|this (study|trial|review|analysis|meta-analysis|cohort)|these (results|findings|data)|the present study|results|findings|p\s*[<=>]|CI|RR|OR|HR)\b|\d\s?%/i;

/** Statements about earlier work ("Epidemiological studies have shown"), unless the subject is this study. */
function isPriorWork(text        )          {
  const m = /\b(studies|research|reports|literature|evidence) (have |has )?(shown|show|suggest|suggests|suggested|demonstrated|reported|found|indicated|indicate)\b/i.exec(text);
  if (!m) return false;
  return !/\b(our|these|this|the present|the current|included)\s+(\w+\s+)?$/i.test(text.slice(Math.max(0, m.index - 30), m.index));
}

/** "suggested that" is a finding only when the subject is the study itself ("our results suggested that"). */
function isReportedSuggestion(text        )          {
  const m = /\bsuggested that\b/i.exec(text);
  if (!m) return false;
  return !/\b(we|our|these|this|present|current|the (results?|findings|data|analys[ie]s|study|trial|review|meta-analysis))\b/i.test(text.slice(Math.max(0, m.index - 60), m.index));
}

/** Titles state a finding only with a verb ("reduces", "is not associated"); "for the prevention of" is a topic. */
const TITLE_FINDING = /\b(reduces|reduced|lowers|lowered|decreases|decreased|prevents|prevented|protects|protected|increases|increased|raises|raised|causes|caused|improves|improved|(is|are|was|were) (not )?(associated|linked|related)|not associated|no association|no effect|no link|does not|do not|did not|fails? to|failed to|unlikely to|inverse association|inversely associated|positive association|positively associated)\b/i;

/** Words after an exposure mention that make it a different topic ("vaccine hesitancy" is not "vaccines"). */
const DISTRACTOR_HEADS = new Set(
  'hesitancy hesitant refusal refusing uptake coverage attitude attitudes belief beliefs knowledge perception perceptions misinformation intention intentions acceptance decision decisions awareness policy policies market marketing advertising mandate mandates exemption exemptions safety myths'
    .split(' '),
);
/** An exposure named only as a comparator or background therapy ("versus aspirin", "plus aspirin", "aspirin alone"). */
const COMPARATOR_BEFORE = /\b(versus|vs\.?|compared (with|to)|than|plus|added to|in addition to|on top of|with or without|instead of)\s*$/i;
const COMPARATOR_AFTER = /^\s*(alone|monotherapy)\b/i;
/** Reversals: the sentence is about stopping or lacking the exposure, which flips the direction. */
const REVERSAL = /\b(low(er)?\s+(serum\s+|plasma\s+|blood\s+)?(\S+\s+){0,3}?(levels?|status|concentrations?)|insufficien\w*|inadequate (intake|levels?)|under-?vaccinat\w*|non-?(drinkers?|users?|smokers?|consumers?|vaccinated)|never[- ](drinkers?|users?|smokers?)|unvaccinated|abstainers?|discontinu\w*|withdraw\w*|cessation|stopping|interrupt\w*|deficien\w*|deprivation)\b/i;
/** Effects on severity or duration are not effects on occurrence. */
const MEASURE_AFTER = /^\W*(\w+\W+){0,3}?(severity|duration|length|symptoms?|intensity)\b/i;

const NEGATORS = /\b(not|no|without|neither|nor|never|cannot|fail(s|ed)? to|lack of|absence of|ineffective)\b|n't\b/i;

const CUES                                                                                                  = [
  {
    direction: 'decrease',
    re: /\b(reduc(e|es|ed|ing|tion|tions)|lower(ed|s|ing)?(?!\s+(respiratory|limb|back|urinary|extremit\w*|gastro\w*|airway|tract|abdominal|leg|body|esophag\w*|motor))|decreas(e|es|ed|ing)|prevent(s|ed|ing)?|protect(s|ed)?|protective|inverse(ly)?|declin(e|es|ed|ing)|attenuat(e|es|ed|ing)|fewer|less likely|diminish(es|ed)?|impair(s|ed|ing)?|block(s|ed|ing)?|abolish(es|ed)?|abrogat(e|es|ed)|reliev(e|es|ed|ing)|eas(e|es|ed)|alleviat(e|es|ed)|inhibit(s|ed)?|suppress(es|ed)?)\b/gi,
  },
  {
    direction: 'increase',
    re: /\b(increas(e|es|ed|ing)|higher|elevated|more likely|positively associated|positive association|excess risk|greater risk|rais(e|es|ed|ing)|caus(e|es|ed|ing)|activat(e|es|ed|ing)|stimulat(e|es|ed|ing)|enhanc(e|es|ed|ing)|accelerat(e|es|ed|ing)|induc(e|es|ed|ing)|promot(e|es|ed|ing)|exacerbat(e|es|ed|ing)|worsen(s|ed|ing)?|aggravat(e|es|ed))\b/gi,
  },
  { direction: 'benefit', re: /\b(improv(e|es|ed|ing|ement|ements)|effective|efficacious|beneficial|benefit(s|ed)?|superior)\b/gi },
  { direction: 'association', re: /\b(associated with|association (between|with)|associations with|linked (to|with)|related to|correlated with|correlation between)\b/gi },
];

const NULL_CUES = [
  /\bno\s+(\w+\s+){0,3}?(association|associations|effect|effects|difference|differences|evidence|increase|increased|reduction|decrease|benefit|link|relationship|correlation|impact|change|protective|role)\b/i,
  /\bnot\s+(\w+\s+){0,4}?(associated|related|linked|correlated|effective|efficacious|reduce|reduced|increase|increased|improve|improved|affect|affected|alter|altered|change|changed|prevent|prevented|lower|lowered|differ|different|beneficial|protective|cause|caused)\b/i,
  /\bfail(s|ed)? to\s+(\w+\s+){0,2}?(reduce|lower|increase|improve|prevent|show|demonstrate|affect)\b/i,
  /\b(unlikely to|unrelated to|independent of|did not differ|does not differ|no significant|non-?significant|not statistically significant|not significant)\b/i,
];

/** The sentence says evidence is missing or weak: absence of evidence, which is not a finding of no effect. */
const EVIDENCE_LACKING = [
  /\b(insufficient|inconclusive|inadequate|limited|scarce|sparse|conflicting|inconsistent|weak|low[- ]quality|poor[- ]quality|very low[- ]certainty|low[- ]certainty)\s+(\w+\s+){0,2}?(evidence|data|results|findings)\b/i,
  /\b(evidence|data|results|findings)\b[^.;]{0,120}?\b(is|are|was|were|remains?|remained)\s+(\w+\s+)?(lacking|insufficient|inconclusive|limited|scarce|sparse|conflicting|inconsistent|inadequate|weak|missing)\b/i,
  /\bthere (is|was|are|were) (currently |still |as yet )?(no|little) (\w+\s+){0,3}?evidence\b/i,
  /\b(lack|paucity|absence|dearth) of (\w+\s+){0,2}?(evidence|data|studies|trials)\b/i,
  /\b(not enough|too few|too little) (\w+\s+)?(evidence|data|studies|trials)\b/i,
  /\b(cannot|could not|can not|unable to) (\w+\s+)?(be )?(determined?|concluded?|established?|confirm(ed)?|exclud(e|ed)|rul(e|ed) out)\b/i,
];
/** Negation after the cue: "an association ... was not observed", "a reduction ... was absent". */
const NEGATED_AFTER = /^[^.;,]{0,80}?\b(was|were|is|are|has been|have been|could)\s+(not|never)\s+(be\s+)?(\w+ly\s+)?(observed|found|seen|detected|demonstrated|shown|confirmed|evident|apparent|present|noted|significant|identified)\b|^[^.;,]{0,80}?\b(was|were|is|are)\s+(absent|non-?significant)\b/i;
/** The change happened in the comparison arm ("increased in the placebo group"), unless the arms are being compared. */
const CONTROL_ARM = /^\W*(\w+\W+){0,4}?(in|among|with) (the )?(placebo|control|untreated|usual[- ]care|comparison|unexposed)( (group|arm|patients|participants|subjects|mice|rats))?\b/i;
/** Taking the exposure away (genetics, inhibitors) flips the meaning, unless the claim is about the same loss. Counted only next to an exposure mention. */
const LOSS = /\b(deplet\w*|deleti\w*|delet(e|ed|ing)|knock-?(out|down)\w*|knock(ed|ing) (out|down)|loss of|lack(s|ed|ing)?|absen(t|ce)|deficien\w*|inhibitors?|inhibition|inhibiting|blockade|blocking|antagonists?|silenc\w*|ablat\w*|disrupt\w*|downregulat\w*|without)\b|-\/-/i;
const LOSS_WORD = /^(loss|lack|absence|deficiency|depletion|deletion|knockout|knockdown|inhibition|inhibiting|blockade|blocking|silencing|ablation|disruption|downregulation)$/i;
const LOSS_BEFORE_CHARS = 25;
const LOSS_AFTER_CHARS = 20;
/** A claim comparing two things ("more effective than"): only a sentence naming everything in the claim can answer it. */
const COMPARATIVE = /\b(than|compared (with|to)|versus|vs)\b/i;
/** Causal wording in a claim, for the association-is-not-causation note. */
const ASSOCIATIONAL = /\b(associat\w*|correlat\w*|linked|link|relationship|related)\b/i;

/** Direction words that are part of a name or a noun phrase: "all-cause mortality", "a leading cause of death", "acne-promoting", "cognitive decline". */
function isNotACue(clause        , start        , end        )          {
  const before = clause.slice(Math.max(0, start - 24), start);
  const after = clause.slice(end, end + 60);
  if (/^caus/i.test(clause.slice(start, end)) && (/\b(all|any)[- ]$|\bleading $/i.test(before) || /^\s+of\s+([\w-]+\s+){0,2}?(deaths?|mortality|morbidity|disability)\b/i.test(after))) return true;
  if (/^declin/i.test(clause.slice(start, end)) && /\b(cognitive|functional|memory|intellectual) $/i.test(before)) return true;
  // "impaired cognition" in a list of conditions describes one of them.
  if (/^impaired$/i.test(clause.slice(start, end)) && /(,|\(|\b(and|or|with|of|for|to)) $/i.test(before)) return true;
  return /-$/.test(before) || /^-\w/.test(after);
}
/** Avoiding or cutting down the exposure is the opposite of the exposure ("avoidance of X", "reducing X"). */
const EXPOSURE_LOWERED = /\b(avoid(ing|ance)?|eradicat\w*|reduc(e|es|ed|ing|tion|tions)|limit(s|ed|ing)?|restrict\w*|cut(s|ting)?|quit(ting)?|stop(ping|ped)?|prevention)\s+((down|on|of|in|the|their|exposure|intake|use|to)\s+){0,4}$/i;

const HEDGES = /\b(may|might|could|possibly|possible|potential(ly)?|suggest\w*|appear\w*|seem\w*|likely)\b/i;

const RATIO = /\b(RR|OR|HR|IRR|aOR|aHR|aRR|SRR|risk ratio|relative risk|odds ratio|hazard ratio|rate ratio)\b[^0-9]{0,20}(\d+(?:\.\d+)?)[^0-9]{0,30}?\b(?:95\s?%\s?(?:CI|confidence interval)|CI)\b[^0-9]{0,10}(\d+(?:\.\d+)?)\s?(?:-|–|—|to|,)\s?(\d+(?:\.\d+)?)/;

/** Ratio intervals inside these limits count as "little or no effect" (the customary 0.8 to 1.25 equivalence range). */
export const NULL_CI = { low: 0.8, high: 1.25 };

                               
                
                          
                                  
                      
                              
                                                                        
                     
 

/** Exposure mentions that really name the exposure (not "vaccine hesitancy", "versus aspirin"). */
function realExposureStarts(exposure           , text        )           {
  const spans = stemSpans(text);
  const stems = spans.map((x) => x.stem);
  const starts           = [];
  for (const c of exposure) {
    for (const hit of findAll(c, stems)) {
      const startChar = spans[hit.start].start;
      const next = spans[hit.end + 1];
      const nextWord = next ? text.slice(next.start).match(/^[\p{L}\p{N}]+/u)?.[0].toLowerCase() : undefined;
      if (nextWord && DISTRACTOR_HEADS.has(nextWord)) continue;
      if (COMPARATOR_BEFORE.test(text.slice(Math.max(0, startChar - 30), startChar))) continue;
      const endWord = spans[hit.end];
      const afterEnd = endWord.start + (text.slice(endWord.start).match(/^[\p{L}\p{N}]+/u)?.[0].length ?? 0);
      if (COMPARATOR_AFTER.test(text.slice(afterEnd))) continue;
      starts.push(startChar);
    }
  }
  return starts.sort((x, y) => x - y);
}

                
               
                   
 

/**
 * "RESULTS Coffee reduced", "Results: coffee reduced" and "Results Coffee reduced" start a section;
 * "Participants took folate" is an ordinary sentence.
 */
function isHeading(h                 , s        )          {
  return /[:.]\s*$/.test(h[0]) || h[1] === h[1].toUpperCase() || /^[A-Z0-9]/.test(s.slice(h[0].length));
}

/** Splits an abstract into sentences, tagging structured-abstract sections. */
export function splitSentences(abstract        )         {
  const raw = abstract.split(/(?<=[.!?])\s+(?=[A-Z0-9(\[“"])/);
  const out         = [];
  let section          = 'other';
  let background = false;
  for (const s0 of raw) {
    let s = s0.trim();
    const h = HEADER.exec(s);
    if (h && s.length > h[0].length && isHeading(h, s)) {
      const name = h[1].toLowerCase();
      background = BACKGROUND_HEADERS.test(name);
      section = /^(results?|findings)$/.test(name) ? 'results' : /^(conclusions?|interpretation|discussion|significance)$/.test(name) ? 'conclusion' : 'other';
      s = s.slice(h[0].length);
    }
    if (background || !s) continue;
    out.push({ text: s, section });
  }
  return out;
}

/** Share of the concepts a text names (0 to 1). */
function share(concepts           , stems          )         {
  return concepts.length ? concepts.filter((c) => matchConcept(c, stems) !== null).length / concepts.length : 0;
}

function hasAny(concepts           , stems          )          {
  return concepts.some((c) => matchConcept(c, stems) !== null);
}

/** Reads one clause's direction. Cues before the exposure mention describe the exposure ("higher coffee intake"), not the result. */
                                                                                       

function clauseDirection(clause        , exposureStart        , measureOk         , near                         , actsOnExposure                          )                {
  const ratio = RATIO.exec(clause);
  if (ratio && near(ratio.index)) {
    const lo = Number(ratio[3]);
    const hi = Number(ratio[4]);
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi) {
      if (hi < 1) return { dir: 'decrease', cue: ratio[0], at: ratio.index };
      if (lo > 1) return { dir: 'increase', cue: ratio[0], at: ratio.index };
      // An interval that includes 1 shows "little or no effect" only when it is narrow; a wide one is inconclusive.
      return { dir: lo >= NULL_CI.low && hi <= NULL_CI.high ? 'null' : 'inconclusive', cue: ratio[0], at: ratio.index };
    }
  }
  for (const re of NULL_CUES) {
    const m = re.exec(clause);
    if (m && near(m.index) && (measureOk || !MEASURE_AFTER.test(clause.slice(m.index + m[0].length)))) return { dir: 'null', cue: m[0], at: m.index };
  }
  const found = new Map                           ();
  const at = new Map                           ();
  for (const { direction, re } of CUES) {
    re.lastIndex = 0;
    let m                        ;
    while ((m = re.exec(clause))) {
      if (exposureStart >= 0 && m.index < exposureStart) continue;
      if (isNotACue(clause, m.index, m.index + m[0].length)) continue;
      const purpose = PURPOSE_BEFORE.exec(clause.slice(Math.max(0, m.index - 40), m.index));
      if (direction !== 'association' && purpose && !FINDING_TO.test(purpose[1])) continue;
      if (!near(m.index) || (direction !== 'association' && actsOnExposure(m.index + m[0].length))) continue;
      if (!measureOk && direction !== 'association' && MEASURE_AFTER.test(clause.slice(m.index + m[0].length))) continue;
      const before = clause.slice(Math.max(0, m.index - 30), m.index);
      if (NEGATORS.test(before.split(/\s+/).slice(-4).join(' '))) return { dir: 'null', cue: `${before.trim().split(/\s+/).slice(-3).join(' ')} ${m[0]}`, at: m.index };
      const rest = clause.slice(m.index + m[0].length);
      if (NEGATED_AFTER.test(rest)) return { dir: 'null', cue: m[0] + (NEGATED_AFTER.exec(rest)?.[0] ?? ''), at: m.index };
      if (direction !== 'association' && CONTROL_ARM.test(rest)) continue;
      if (!found.has(direction)) {
        found.set(direction, m[0]);
        at.set(direction, m.index);
      }
    }
  }
  // "associated with a lower risk" is a decrease; bare "associated with" is undirected.
  const directional = [...found.keys()].filter((d) => d !== 'association');
  if (directional.length > 1) {
    // "improved ... reduced" both describe benefit-type results only if no increase is present.
    const set = new Set(directional);
    if (set.has('increase') && (set.has('decrease') || set.has('benefit'))) return { dir: 'mixed', cue: [...found.values()].join(' / '), at: -1 };
    const d = set.has('decrease') ? 'decrease' : 'benefit';
    return { dir: d, cue: found.get(d) ?? null, at: at.get(d) ?? -1 };
  }
  if (directional.length === 1) return { dir: directional[0], cue: found.get(directional[0]) ?? null, at: at.get(directional[0]) ?? -1 };
  if (found.has('association')) return { dir: 'association', cue: found.get('association') ?? null, at: at.get('association') ?? -1 };
  return { dir: null, cue: null, at: -1 };
}

/** Compares a sentence direction with the claim. */
function compare(claim           , denied                                  , s                   )                                    {
  if (s === 'mixed' || s === 'inconclusive') return null;
  switch (claim) {
    case 'decrease':
      return s === 'decrease' ? 'supports' : s === 'increase' || s === 'null' ? 'contradicts' : null;
    case 'increase':
      return s === 'increase' ? 'supports' : s === 'decrease' || s === 'null' ? 'contradicts' : null;
    case 'benefit':
      // "reduced" or "increased" alone cannot tell us whether the change is a benefit.
      return s === 'benefit' ? 'supports' : s === 'null' ? 'contradicts' : null;
    case 'association':
      return s === 'null' ? 'contradicts' : s === 'decrease' || s === 'increase' || s === 'association' ? 'supports' : null;
    case 'no-effect':
      if (s === 'null') return 'supports';
      return denied && s === denied ? 'contradicts' : null;
  }
}

const DIRECTION_WORDS                            = {
  decrease: 'a decrease',
  increase: 'an increase',
  benefit: 'a benefit',
  association: 'an association',
  'no-effect': 'no effect',
};

function describeSentence(s                   )         {
  return s === 'null' ? 'no clear effect or association' : s === 'mixed' ? 'changes in both directions' : s === 'inconclusive' ? 'an inconclusive result (the interval includes both a benefit and a harm of meaningful size)' : DIRECTION_WORDS[s];
}

function unclear(directness                          , reasons          , extra                      = {})             {
  return { stance: 'unclear', directness, sentence: null, sentenceFrom: null, section: null, source: null, cue: null, hedged: false, reasons, method: FINDINGS_METHOD, ...extra };
}

/** Assesses one record against an analysed claim. Never throws. */
export function assessFinding(a               , item              )             {
  const named = a.concepts.filter((c) => c.role === 'exposure');
  // Names such as "proton pump inhibitors" are the exposure, not a loss of it.
  const names = named.flatMap((c) => c.wordings).filter((w) => /inhibitor|antagonist|blocker/i.test(w)).map((w) => new RegExp(w.replace(/[^\p{L}\p{N}]+/gu, '[^\\p{L}\\p{N}]+'), 'giu'));
  const hasLoss = (text        ) => LOSS.test(names.reduce((t, re) => t.replace(re, 'X'), text));
  const claimLoss = hasLoss(a.exposureText);
  const withoutLoss = claimLoss ? named.filter((c) => !LOSS_WORD.test(c.label)) : named;
  // "loss of leptin": the loss is checked by its own rule, in any wording ("deletion of leptin"), so it need not match as a word.
  const exposure = withoutLoss.length ? withoutLoss : named;
  const outcome = a.concepts.filter((c) => c.role === 'outcome');
  if (!a.direction || exposure.length === 0 || outcome.length === 0) {
    return unclear('related', ['The claim has no recognisable direction (such as "reduces" or "causes"), so findings cannot be compared with it.']);
  }

  if (item.isNotice) {
    return unclear('related', ['This is a correction, retraction or concern notice, not a study.']);
  }
  const units         = [{ text: item.title, section: 'title' }, ...(item.abstract ? splitSentences(item.abstract) : [])];
                                                                                                                                    
  const hits        = [];
  let coMentions = 0;
  let lacking              = null;
  // In an abstract without section headings the first two sentences are usually background.
  const body = units.slice(1);
  const opening = new Set(body.length >= 4 && body.every((u) => u.section === 'other') ? body.slice(0, 2) : []);
  const recordStems = matchStems(`${item.title} ${item.abstract ?? ''}`);
  const recordOk = share([...exposure, ...outcome], recordStems) >= COVERAGE.record;
  const claimLowered = /\b(avoid|eradicat|reduc|limit|restrict|cut|quit|stop|prevent)/i.test(a.exposureText);
  const comparative = COMPARATIVE.test(a.text);
  // Short lists must match in full: "bladder cancer" says nothing about "prostate cancer".
  const need = (cs           , partial        ) => (comparative || cs.length < PARTIAL_FROM ? 1 : partial);
  const needExposure = need(exposure, COVERAGE.exposure);
  const needOutcome = need(outcome, COVERAGE.outcome);
  const measureOk = /\b(severity|duration|length|symptoms?|intensity)\b/i.test(a.concepts.map((c) => c.label).join(' '));
  for (const unit of units) {
    if (unit.text.length > MAX_SENTENCE_CHARS) continue;
    const stems = matchStems(unit.text);
    const [ce, co] = [share(exposure, stems), share(outcome, stems)];
    if (ce === 0 || co === 0 || ce < needExposure || co < needOutcome || !recordOk) continue;
    coMentions++;
    if (unit.section === 'title' && !TITLE_FINDING.test(unit.text)) continue;
    if (EVIDENCE_LACKING.some((re) => re.test(unit.text))) {
      lacking ??= unit;
      continue;
    }
    if (NOT_A_FINDING.some((re) => re.test(unit.text)) || isReportedSuggestion(unit.text) || isPriorWork(unit.text)) continue;
    if (REVERSAL.test(unit.text) || SPECULATIVE.test(unit.text) || DOSE_OR_EQUAL.test(unit.text)) continue;
    if (opening.has(unit) && !OWN_RESULT.test(unit.text)) continue;
    const exposureStarts = realExposureStarts(exposure, unit.text);
    if (exposureStarts.length === 0) continue;
    if (exposureStarts.some((x) => EXPOSURE_NEGATED.test(unit.text.slice(Math.max(0, x - 50), x)))) continue;
    if (!claimLowered && exposureStarts.some((x) => EXPOSURE_LOWERED.test(unit.text.slice(Math.max(0, x - 50), x)))) continue;
    if (exposureStarts.some((x) => hasLoss(unit.text.slice(Math.max(0, x - LOSS_BEFORE_CHARS), x + LOSS_AFTER_CHARS))) !== claimLoss) continue;
    const spans = stemSpans(unit.text);
    const outcomeStarts = outcome.flatMap((c) => findAll(c, spans.map((x) => x.stem)).flatMap((h) => {
      const last = spans[h.end].start;
      const after = unit.text.slice(last + (unit.text.slice(last).match(/^[\p{L}\p{N}]+/u)?.[0].length ?? 0));
      return OUTCOME_AS_GROUP.test(after) ? [] : [spans[h.start].start];
    }));
    if (outcomeStarts.length === 0) continue;
    // Clauses split at contrast words and coordinated predicates; only clauses naming the outcome are read.
    const clauses = unit.text.split(/;|\s(?=(?:but|however|whereas|while|although|though|despite|without)\b)|,?\s(?=and (?:was|were|is|are|did|had|has|showed|resulted|led)\b)/i);
    const dirs                                                        = [];
    let offset = 0;
    for (const clause of clauses) {
      const start = unit.text.indexOf(clause, offset);
      offset = start + clause.length;
      if (!hasAny(outcome, matchStems(clause))) continue;
      const inClause = exposureStarts.find((x) => x >= start && x < start + clause.length);
      // Proximity: the cue must sit near an exposure mention and an outcome mention (within NEAR_CHARS).
      const near = (cueAt        ) => {
        const abs = start + cueAt;
        return exposureStarts.some((x) => Math.abs(x - abs) <= NEAR_CHARS) && outcomeStarts.some((x) => Math.abs(x - abs) <= NEAR_CHARS);
      };
      // "induced IL-10 production": the change is to the exposure itself, not to the outcome.
      const actsOnExposure = (end        ) => {
        const abs = start + end;
        const nextOutcome = Math.min(...outcomeStarts.filter((x) => x >= abs));
        return exposureStarts.some((x) => x >= abs && x - abs <= 12 && x < nextOutcome);
      };
      const r = clauseDirection(clause, inClause === undefined ? -1 : inClause - start, measureOk, near, actsOnExposure);
      if (r.dir) dirs.push({ dir: r.dir, cue: r.cue });
    }
    if (dirs.length === 0) continue;
    // "reduced caries (RR 2.74)": the words and the number point opposite ways, so neither is trusted.
    const point = Number(RATIO_POINT.exec(unit.text)?.[1] ?? NaN);
    if (dirs.some((d) => (d.dir === 'decrease' && point > 1) || (d.dir === 'increase' && point < 1))) {
      hits.push({ unit, dir: 'mixed', cue: dirs[0].cue, stance: null, hedged: false });
      continue;
    }
    const kinds = new Set(dirs.map((d) => d.dir));
    const dir                    = kinds.size === 1 ? dirs[0].dir : 'mixed';
    hits.push({ unit, dir, cue: dir === 'mixed' ? dirs.map((d) => d.cue).join(' / ') : dirs[0].cue, stance: compare(a.direction, a.deniedDirection, dir), hedged: HEDGES.test(unit.text) });
  }

  if (hits.length === 0) {
    if (lacking) {
      const l = lacking        ;
      return unclear('related', ['The record says the evidence is missing, weak or inconsistent. That is absence of evidence, not evidence that there is no effect.'], {
        sentence: l.text, sentenceFrom: l.section === 'title' ? 'title' : 'abstract', section: l.section,
        source: l.section === 'title' ? (item.foundIn[0] ?? null) : item.abstractSource,
      });
    }
    return unclear('related', [
      coMentions === 0
        ? 'No single sentence mentions enough of both the exposure and the outcome.'
        : 'Sentences mention the exposure and the outcome, but none states a result about them in words these rules recognise.',
    ]);
  }

  const rank                          = { conclusion: 0, results: 1, title: 2, other: 3 };
  const directional = hits.filter((h) => h.stance !== null).sort((x, y) => rank[x.unit.section] - rank[y.unit.section]);
  const primary = directional[0] ?? hits.sort((x, y) => rank[x.unit.section] - rank[y.unit.section])[0];
  const quote = {
    sentence: primary.unit.text,
    sentenceFrom: primary.unit.section === 'title' ? ('title'         ) : ('abstract'         ),
    section: primary.unit.section,
    source: primary.unit.section === 'title' ? (item.foundIn[0] ?? null) : item.abstractSource,
    cue: primary.cue,
    hedged: primary.hedged,
  };

  const stances = new Set(directional.map((h) => h.stance));
  if (stances.size === 0) {
    return unclear('related', [`The sentence reports ${describeSentence(primary.dir)}, which cannot be compared with a claim of ${DIRECTION_WORDS[a.direction]}.`], quote);
  }
  if (stances.size > 1) {
    return unclear('direct', ['Different sentences in this record point in different directions.'], quote);
  }

  // Directness checks (GRADE "indirectness": population differs from the claim's).
  const text = `${item.title} ${item.abstract ?? ''}`;
  const recordPops = populationsIn(text);

  const claimAboutLab = a.populations.includes('animals') || a.populations.includes('laboratory');
  const stance = [...stances][0]                              ;
  const lean = stance === 'supports' ? 'agree with' : 'disagree with';
  if (!claimAboutLab && (recordPops.has('animals') || recordPops.has('laboratory')) && !mentionsHumans(text)) {
    return unclear('indirect', [`The sentence appears to ${lean} the claim, but the study looks like an animal or laboratory study, which is indirect evidence for people.`], quote);
  }
  const wanted = a.populations.filter((p) => p !== 'animals' && p !== 'laboratory');
  if (wanted.length > 0 && !wanted.some((p) => recordPops.has(p))) {
    return unclear('indirect', [`The sentence appears to ${lean} the claim, but the record does not mention the claim's population (${wanted.join(', ')}).`], quote);
  }
  if (item.isRetracted) {
    return unclear('direct', ['The record is flagged as retracted, so its findings should not be relied on.'], quote);
  }

  const reasons = [
    `The ${quote.sentenceFrom === 'title' ? 'title' : `${primary.unit.section === 'other' ? '' : primary.unit.section + ' '}sentence`} reports ${describeSentence(primary.dir)} (cue: "${primary.cue}"), and the claim states ${DIRECTION_WORDS[a.direction]}.`,
  ];
  if (primary.dir === 'null') reasons.push('A result of "no clear effect" can also come from a study that was too small to detect one.');
  if (/\b(caus|lead|result|trigger|induc|giv)/i.test(a.predicate ?? '') && primary.dir !== 'null' && ASSOCIATIONAL.test(primary.unit.text)) {
    reasons.push('The claim is about cause, but the sentence reports an association, which does not show cause on its own.');
  }
  if (lacking) reasons.push('Another sentence in this record says the evidence is limited or inconsistent.');
  if (primary.hedged) reasons.push('The sentence is tentatively worded (for example "may" or "suggest").');
  if (!item.abstract) reasons.push('No abstract was available; this reading comes from the title alone.');
  return { stance, directness: 'direct', ...quote, reasons, method: FINDINGS_METHOD };
}


//# sourceURL=core/findings.ts
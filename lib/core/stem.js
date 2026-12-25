// Porter stemmer (M. F. Porter, "An algorithm for suffix stripping", Program 14(3), 1980).
// Written from the published algorithm description. Used for local matching only:
// "vaccine", "vaccines", "vaccination" and "vaccinated" all become "vaccin".
// Known limitation of the algorithm: occasional over-stemming ("university" and
// "universe" both become "univers"). Tokens shorter than 3 characters are unchanged.

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

function isConsonant(w        , i        )          {
  const c = w[i];
  if (VOWELS.has(c)) return false;
  if (c === 'y') return i === 0 ? true : !isConsonant(w, i - 1);
  return true;
}

/** m() in the paper: the number of vowel-consonant sequences in w[0..end). */
function measure(w        , end = w.length)         {
  let n = 0;
  let i = 0;
  while (i < end && isConsonant(w, i)) i++;
  while (i < end) {
    while (i < end && !isConsonant(w, i)) i++;
    if (i >= end) break;
    while (i < end && isConsonant(w, i)) i++;
    n++;
  }
  return n;
}

function hasVowel(w        , end = w.length)          {
  for (let i = 0; i < end; i++) if (!isConsonant(w, i)) return true;
  return false;
}

function endsDoubleConsonant(w        )          {
  const n = w.length;
  return n >= 2 && w[n - 1] === w[n - 2] && isConsonant(w, n - 1);
}

/** *o: stem ends consonant-vowel-consonant, where the last consonant is not w, x or y. */
function endsCvc(w        , end = w.length)          {
  if (end < 3) return false;
  const c = w[end - 1];
  return isConsonant(w, end - 3) && !isConsonant(w, end - 2) && isConsonant(w, end - 1) && c !== 'w' && c !== 'x' && c !== 'y';
}

/** Replaces suffix `s` with `r` if the remaining stem has measure > m. */
function replaceIf(w        , s        , r        , m        )                {
  if (!w.endsWith(s)) return null;
  const stemEnd = w.length - s.length;
  return measure(w, stemEnd) > m ? w.slice(0, stemEnd) + r : w;
}

const STEP2                          = [
  ['ational', 'ate'], ['tional', 'tion'], ['enci', 'ence'], ['anci', 'ance'], ['izer', 'ize'], ['abli', 'able'],
  ['alli', 'al'], ['entli', 'ent'], ['eli', 'e'], ['ousli', 'ous'], ['ization', 'ize'], ['ation', 'ate'],
  ['ator', 'ate'], ['alism', 'al'], ['iveness', 'ive'], ['fulness', 'ful'], ['ousness', 'ous'], ['aliti', 'al'],
  ['iviti', 'ive'], ['biliti', 'ble'],
];
const STEP3                          = [
  ['icate', 'ic'], ['ative', ''], ['alize', 'al'], ['iciti', 'ic'], ['ical', 'ic'], ['ful', ''], ['ness', ''],
];
const STEP4 = ['al', 'ance', 'ence', 'er', 'ic', 'able', 'ible', 'ant', 'ement', 'ment', 'ent', 'ion', 'ou', 'ism', 'ate', 'iti', 'ous', 'ive', 'ize'];

function step1ab(w        )         {
  if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('ies')) w = w.slice(0, -2);
  else if (!w.endsWith('ss') && w.endsWith('s')) w = w.slice(0, -1);

  if (w.endsWith('eed')) {
    if (measure(w, w.length - 3) > 0) w = w.slice(0, -1);
    return w;
  }
  let cut                = null;
  if (w.endsWith('ed') && hasVowel(w, w.length - 2)) cut = w.slice(0, -2);
  else if (w.endsWith('ing') && hasVowel(w, w.length - 3)) cut = w.slice(0, -3);
  if (cut === null) return w;
  w = cut;
  if (w.endsWith('at') || w.endsWith('bl') || w.endsWith('iz')) return w + 'e';
  if (endsDoubleConsonant(w) && !/[lsz]$/.test(w)) return w.slice(0, -1);
  if (measure(w) === 1 && endsCvc(w)) return w + 'e';
  return w;
}

// Memoised: abstracts repeat the same words many times. Bounded, so memory stays flat.
const CACHE = new Map                ();
const CACHE_MAX = 20_000;

export function porterStem(word        )         {
  const hit = CACHE.get(word);
  if (hit !== undefined) return hit;
  const out = stemUncached(word);
  if (CACHE.size >= CACHE_MAX) CACHE.clear();
  CACHE.set(word, out);
  return out;
}

function stemUncached(word        )         {
  let w = word.toLowerCase();
  if (w.length < 3 || !/^[a-z]+$/.test(w)) return w;

  w = step1ab(w);
  // Step 1c
  if (w.endsWith('y') && hasVowel(w, w.length - 1)) w = w.slice(0, -1) + 'i';
  // Step 2
  for (const [s, r] of STEP2) {
    if (w.endsWith(s)) {
      w = replaceIf(w, s, r, 0) ?? w;
      break;
    }
  }
  // Step 3
  for (const [s, r] of STEP3) {
    if (w.endsWith(s)) {
      w = replaceIf(w, s, r, 0) ?? w;
      break;
    }
  }
  // Step 4
  for (const s of STEP4) {
    if (!w.endsWith(s)) continue;
    const stemEnd = w.length - s.length;
    if (measure(w, stemEnd) > 1) {
      if (s === 'ion') {
        if (/[st]$/.test(w.slice(0, stemEnd))) w = w.slice(0, stemEnd);
      } else {
        w = w.slice(0, stemEnd);
      }
    }
    break;
  }
  // Step 5a
  if (w.endsWith('e')) {
    const m = measure(w, w.length - 1);
    if (m > 1 || (m === 1 && !endsCvc(w, w.length - 1))) w = w.slice(0, -1);
  }
  // Step 5b
  if (measure(w) > 1 && endsDoubleConsonant(w) && w.endsWith('l')) w = w.slice(0, -1);
  return w;
}


//# sourceURL=core/stem.ts
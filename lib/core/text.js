// Text utilities: tokenising, stop-words, light stemming and HTML stripping.

const STOPWORDS = new Set(
  (
    'a about above after again against all also am an and any are as at be because been before being below between ' +
    'both but by can could did do does doing down during each few for from further had has have having he her here ' +
    'hers herself him himself his how i if in into is it its itself just like may me might more most must my myself ' +
    'no nor not of off on once only or other our ours ourselves out over own same she should so some such than that ' +
    'the their theirs them themselves then there these they this those through to too under until up very was we ' +
    'were what when where which while who whom why will with would you your yours yourself yourselves ' +
    // contraction fragments left by tokenising (it's -> it + s)
    's t ll re ve m ' +
    // claim-framing words that carry no topical meaning
    'true false really actually claim claims fact facts people say says said know known proven prove proves ' +
    'evidence study studies research show shows shown cause'
  ).split(/\s+/),
);
// Note: "cause" is deliberately a stop-word for *retrieval* (it matches almost
// everything in medicine) but the full claim is always kept for display and AI.

export function normalizeWhitespace(s        )         {
  return s.replace(/\s+/g, ' ').trim();
}

const ENTITIES                         = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

function fromCodePoint(n        )         {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

/** Removes markup and decodes common entities. Output is plain text, never HTML. */
function decodeEntities(s        )         {
  return s
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, d        ) => fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h        ) => fromCodePoint(parseInt(h, 16)));
}

/**
 * A real tag: a name, then only name="value" attributes. A bare "<" is text. Abstracts are full of "p < 0.05", and a
 * looser pattern deleted everything from there to the next tag (18% of Europe PMC abstracts, up to version 1.1.0).
 */
const TAG = /<!--[\s\S]*?-->|<\/?[a-z][\w:.-]*(\s+[\w:.-]+\s*=\s*("[^"<>]*"|'[^'<>]*'))*\s*\/?>/gi;

/**
 * Removes markup and decodes common entities. Output is plain text, never HTML.
 * Some sources double-encode markup ("&lt;i&gt;In vivo&lt;/i&gt;"); tags revealed by
 * decoding are stripped too when they are common formatting tags (one extra round).
 */
export function stripTags(s        )         {
  const once = decodeEntities(s.replace(TAG, ' '));
  // Only common formatting tags: decoded text such as "<script>" or "p<0.05" stays visible as text.
  const twice = once.replace(/<\/?(i|b|u|em|strong|sup|sub|sc|span|p|br|h[1-6]|italic|bold)(\s[^<>]*)?\/?>/gi, ' ');
  return normalizeWhitespace(twice);
}

export function tokenize(s        )           {
  return s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Very light English stemming: enough to match plurals, nothing clever. */
export function stem(t        )         {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 3 && t.endsWith('s') && !/(ss|us|is)$/.test(t)) return t.slice(0, -1);
  return t;
}

export function isStopword(t        )          {
  return STOPWORDS.has(t);
}

/** Topical words in original form (for search APIs), de-duplicated, order kept. */
export function keywordTokens(s        )           {
  const seen = new Set        ();
  const out           = [];
  for (const t of tokenize(s)) {
    // Single letters/digits are kept: "vitamin D", "hepatitis B", "type 2 diabetes".
    if (isStopword(t) || isStopword(stem(t))) continue;
    const k = stem(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** Stemmed content terms used for local scoring. */
export function contentTerms(s        )           {
  return keywordTokens(s).map(stem);
}

/** Stemmed tokens of a document (stop-words removed). */
export function docTerms(s        )           {
  return tokenize(s)
    .filter((t) => !isStopword(t))
    .map(stem);
}


//# sourceURL=core/text.ts
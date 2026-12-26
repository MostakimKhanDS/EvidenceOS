import { analyzeClaim, searchWords,                                      } from './concepts.js';
import { contentTerms, normalizeWhitespace } from './text.js';

export const CLAIM_MIN_CHARS = 8;
export const CLAIM_MAX_CHARS = 500;
export const MAX_QUERY_TERMS = 8;

                                                                                         

/** Validates and normalises a user-supplied claim. Never throws. */
export function validateClaim(input         )                  {
  if (typeof input !== 'string') return { ok: false, error: 'Claim must be text.' };
  // Replace control characters (including newlines) with spaces.
  const cleaned = normalizeWhitespace(input.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' '));
  if (cleaned.length < CLAIM_MIN_CHARS) {
    return { ok: false, error: `Claim is too short (minimum ${CLAIM_MIN_CHARS} characters).` };
  }
  if (cleaned.length > CLAIM_MAX_CHARS) {
    return { ok: false, error: `Claim is too long (maximum ${CLAIM_MAX_CHARS} characters).` };
  }
  if (contentTerms(cleaned).length < 2) {
    return { ok: false, error: 'Claim needs at least two topical words to search for evidence.' };
  }
  return { ok: true, claim: cleaned };
}

export const MAX_WORDINGS_PER_CONCEPT = 4;

/**
 * Builds the search request from the analysed claim. Direction words ("reduces"),
 * generic words ("risk") and exposure modifiers ("drinking") are left out of the
 * query: Europe PMC requires every query word to appear, and live tests showed
 * these words cut its matches by 90% or more (docs/TEST_RESULTS.md).
 */
export function buildQuery(claim        )                                                                                                                          {
  const analysis = analyzeClaim(claim);
  const query = searchWords(analysis, MAX_QUERY_TERMS).join(' ');
  const terms = [...new Set(analysis.concepts.flatMap((c) => c.alternatives[0] ?? []))];
  const concepts = analysis.concepts
    .filter((c) => c.role !== 'modifier')
    .map((c) => ({ role: c.role, wordings: c.wordings.slice(0, MAX_WORDINGS_PER_CONCEPT) }));
  return { query, terms, analysis, concepts };
}


//# sourceURL=core/claim.ts
import { contentTerms, keywordTokens, normalizeWhitespace } from './text.ts';

export const CLAIM_MIN_CHARS = 8;
export const CLAIM_MAX_CHARS = 500;
export const MAX_QUERY_TERMS = 8;

export type ClaimValidation = { ok: true; claim: string } | { ok: false; error: string };

/** Validates and normalises a user-supplied claim. Never throws. */
export function validateClaim(input: unknown): ClaimValidation {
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

export function buildQuery(claim: string): { query: string; terms: string[] } {
  const keywords = keywordTokens(claim).slice(0, MAX_QUERY_TERMS);
  return { query: keywords.join(' '), terms: contentTerms(claim) };
}

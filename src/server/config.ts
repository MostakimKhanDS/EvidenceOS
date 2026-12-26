// Runtime configuration. Every value comes from environment variables. No
// secret is hard-coded, logged or returned to clients.
//
// Production (Cloudflare Worker) defaults to EVIDENCEOS_CHALLENGE=required and
// refuses uncached checks when the challenge is not fully configured (fail
// closed). The local Node dev server defaults to "off".

import type { GuardLimits } from '../guard/core.ts';
import { MIN_PASS_SECRET_LENGTH } from '../guard/pass.ts';

export type ChallengeMode = 'off' | 'required';

export interface AppConfig {
  keys: { openAlex?: string; semanticScholar?: string; factCheck?: string };
  userAgent: string;
  /** Per-isolate burst limit for uncached checks (first, cheapest layer). */
  checksPerMinute: number;
  /** Per-isolate limit for cached responses (protects the Workers request quota). */
  cacheHitsPerMinute: number;
  maxInflightPerClient: number;
  cacheTtlMs: number;
  cacheEntries: number;
  https: boolean;
  challenge: {
    mode: ChallengeMode;
    siteKey?: string;
    secretKey?: string;
    expectedHostnames: string[];
    maxAgeMs: number;
    action: string;
  };
  pass: { secret?: string; ttlMs: number; maxUses: number };
  guard: GuardLimits;
}

type Env = Record<string, string | undefined>;

function clean(v: string | undefined): string | undefined {
  const s = v?.trim();
  return s ? s : undefined;
}

function int(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function loadConfig(env: Env, defaults: { challenge?: ChallengeMode } = {}): AppConfig {
  const contact = clean(env.EVIDENCEOS_CONTACT);
  const modeRaw = clean(env.EVIDENCEOS_CHALLENGE)?.toLowerCase();
  // Anything other than an explicit "off" means required: a typo must not disable protection.
  const mode: ChallengeMode = modeRaw === undefined ? (defaults.challenge ?? 'off') : modeRaw === 'off' ? 'off' : 'required';
  const passMaxUses = int(env.EVIDENCEOS_PASS_MAX_USES, 20, 1, 1000);
  return {
    keys: {
      openAlex: clean(env.OPENALEX_API_KEY),
      semanticScholar: clean(env.SEMANTIC_SCHOLAR_API_KEY),
      factCheck: clean(env.FACTCHECK_API_KEY),
    },
    userAgent: `EvidenceOS/0.1 (open-source evidence checker${contact ? `; ${contact.slice(0, 200)}` : ''})`,
    checksPerMinute: int(env.EVIDENCEOS_CHECKS_PER_MINUTE, 10, 1, 1000),
    cacheHitsPerMinute: int(env.EVIDENCEOS_CACHE_HITS_PER_MINUTE, 60, 1, 10_000),
    maxInflightPerClient: int(env.EVIDENCEOS_MAX_INFLIGHT_PER_CLIENT, 2, 1, 50),
    cacheTtlMs: int(env.EVIDENCEOS_CACHE_TTL_SECONDS, 6 * 3600, 0, 7 * 86400) * 1000,
    cacheEntries: int(env.EVIDENCEOS_CACHE_ENTRIES, 500, 0, 100_000),
    https: env.EVIDENCEOS_HTTPS === '1',
    challenge: {
      mode,
      siteKey: clean(env.TURNSTILE_SITE_KEY),
      secretKey: clean(env.TURNSTILE_SECRET_KEY),
      expectedHostnames: (clean(env.TURNSTILE_EXPECTED_HOSTNAMES) ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
      maxAgeMs: int(env.TURNSTILE_MAX_AGE_SECONDS, 300, 10, 3600) * 1000,
      action: 'check',
    },
    pass: {
      secret: clean(env.EVIDENCEOS_PASS_SECRET),
      ttlMs: int(env.EVIDENCEOS_PASS_TTL_SECONDS, 1800, 60, 86_400) * 1000,
      maxUses: passMaxUses,
    },
    guard: {
      clientPerMinute: int(env.EVIDENCEOS_CLIENT_PER_MINUTE, 10, 1, 1000),
      clientPerDay: int(env.EVIDENCEOS_CLIENT_PER_DAY, 500, 1, 100_000),
      globalChecksPerDay: int(env.EVIDENCEOS_GLOBAL_CHECKS_PER_DAY, 2000, 1, 1_000_000),
      providerPerDay: {
        // Counted per check. One check makes one request per source, except Europe PMC: up to three.
        openalex: int(env.EVIDENCEOS_BUDGET_OPENALEX, 500, 0, 1_000_000),
        europepmc: int(env.EVIDENCEOS_BUDGET_EUROPEPMC, 3000, 0, 1_000_000),
        semanticscholar: int(env.EVIDENCEOS_BUDGET_SEMANTICSCHOLAR, 1000, 0, 1_000_000),
        wikipedia: int(env.EVIDENCEOS_BUDGET_WIKIPEDIA, 3000, 0, 1_000_000),
        factcheck: int(env.EVIDENCEOS_BUDGET_FACTCHECK, 1000, 0, 1_000_000),
        // One request per check, for the retraction check of the shown records.
        crossref: int(env.EVIDENCEOS_BUDGET_CROSSREF, 2000, 0, 1_000_000),
      },
      identicalClaimWindowMs: int(env.EVIDENCEOS_IDENTICAL_CLAIM_WINDOW_SECONDS, 20, 0, 3600) * 1000,
      clientRepeatClaimPer10Min: int(env.EVIDENCEOS_CLIENT_REPEAT_CLAIM_PER_10MIN, 3, 1, 1000),
      passMaxUses,
      tokenReplayTtlMs: 10 * 60_000,
    },
  };
}

/** Configuration errors that must block uncached checks. Messages never contain secret values. */
export function configProblems(c: AppConfig): string[] {
  const p: string[] = [];
  if (c.challenge.mode === 'required') {
    if (!c.challenge.siteKey) p.push('TURNSTILE_SITE_KEY is not set');
    if (!c.challenge.secretKey) p.push('TURNSTILE_SECRET_KEY is not set');
    if (!c.pass.secret) p.push('EVIDENCEOS_PASS_SECRET is not set');
    else if (c.pass.secret.length < MIN_PASS_SECRET_LENGTH) p.push(`EVIDENCEOS_PASS_SECRET must be at least ${MIN_PASS_SECRET_LENGTH} characters`);
  }
  return p;
}

/** Cloudflare's public Turnstile test secrets accept dummy tokens. Never allow them on a real deployment. */
export function usesTestTurnstileSecret(c: AppConfig): boolean {
  return /^[123]x0{30,}AA$/.test(c.challenge.secretKey ?? '');
}

// Runtime configuration. All keys are optional; every one has a free tier.
// Secrets come from environment variables only and are never logged or
// returned to clients.

export interface AppConfig {
  keys: { openAlex?: string; semanticScholar?: string; factCheck?: string };
  userAgent: string;
  checksPerMinute: number;
  cacheTtlMs: number;
  cacheEntries: number;
  https: boolean;
}

type Env = Record<string, string | undefined>;

function clean(v: string | undefined): string | undefined {
  const s = v?.trim();
  return s ? s : undefined;
}

function int(v: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function loadConfig(env: Env): AppConfig {
  // Contact info in the User-Agent is optional (some APIs ask for it). It is
  // deliberately not defaulted to anyone's personal address.
  const contact = clean(env.EVIDENCEOS_CONTACT);
  return {
    keys: {
      openAlex: clean(env.OPENALEX_API_KEY),
      semanticScholar: clean(env.SEMANTIC_SCHOLAR_API_KEY),
      factCheck: clean(env.FACTCHECK_API_KEY),
    },
    userAgent: `EvidenceOS/0.1 (open-source evidence checker${contact ? `; ${contact.slice(0, 200)}` : ''})`,
    checksPerMinute: int(env.EVIDENCEOS_CHECKS_PER_MINUTE, 10, 1, 1000),
    cacheTtlMs: int(env.EVIDENCEOS_CACHE_TTL_SECONDS, 6 * 3600, 0, 7 * 86400) * 1000,
    cacheEntries: int(env.EVIDENCEOS_CACHE_ENTRIES, 500, 0, 100_000),
    https: env.EVIDENCEOS_HTTPS === '1',
  };
}

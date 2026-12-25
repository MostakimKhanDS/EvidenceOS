// GuardCore: the abuse-protection state machine.
//
// Pure, synchronous and storage-agnostic. In production it runs inside ONE
// Cloudflare Durable Object, so every Worker isolate shares the same counters
// (a Durable Object processes its requests one at a time). In Node and in tests
// it runs in-process, which protects only that single process.
//
// Daily budgets and provider cooldowns are persisted (snapshot/restore). Per-client
// counts, replay markers and pass use counts are memory-only: they RESET on
// eviction or restart and are not durable protection (see ARCHITECTURE.md). This keeps
// storage writes well inside the free tier.

import type { SourceId } from '../core/types.ts';
import { BoundedMap } from './bounded-map.ts';

export type ProviderVerdict = 'ok' | 'budget' | 'cooldown';

export interface GuardLimits {
  clientPerMinute: number;
  clientPerDay: number;
  globalChecksPerDay: number;
  providerPerDay: Record<SourceId, number>;
  /** The same claim may trigger an upstream fan-out at most once per window, globally. */
  identicalClaimWindowMs: number;
  /** Max times one client may submit the same claim per 10 minutes. */
  clientRepeatClaimPer10Min: number;
  passMaxUses: number;
  tokenReplayTtlMs: number;
}

export const EVIDENCE_PROVIDERS: SourceId[] = ['openalex', 'europepmc', 'semanticscholar'];

export interface AdmitRequest {
  clientKey: string;
  claimKey: string;
  providers: SourceId[];
  /** sha256 of a Turnstile token that siteverify just accepted (replay guard). */
  tokenHash?: string;
  /** A signature-verified pass presented by the client. */
  pass?: { id: string; exp: number };
}

export type DenyCode =
  | 'client_rate'
  | 'client_daily'
  | 'global_daily'
  | 'repeat_claim'
  | 'duplicate_recent'
  | 'capacity'
  | 'challenge_replayed'
  | 'pass_exhausted';

export type AdmitDecision =
  | { ok: true; providers: Partial<Record<SourceId, ProviderVerdict>>; passUsesLeft: number | null }
  | { ok: false; code: DenyCode; retryAfterSec: number };

export type ProviderOutcome = { provider: SourceId; outcome: 'ok' | 'rate_limited' | 'error' };

export interface PersistedState {
  v: 1;
  day: string;
  globalChecks: number;
  providerCounts: Partial<Record<SourceId, number>>;
  cooldowns: Partial<Record<SourceId, { until: number; level: number }>>;
}

const MINUTE = 60_000;
const TEN_MIN = 10 * MINUTE;
// Every in-memory map is a BoundedMap (O(1) worst case, total <= MAX_ENTRIES).
// Earlier versions swept on every call, then evicted with an iterator per
// entry. The flood test found both to be CPU-exhaustion DoS vectors.
export const MAX_ENTRIES = 50_000;
const COOLDOWN_BASE_MS = MINUTE;
const COOLDOWN_MAX_MS = 15 * MINUTE;

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function secondsUntilUtcMidnight(ms: number): number {
  const d = new Date(ms);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - ms) / 1000));
}

type Window = { start: number; count: number };

export class GuardCore {
  readonly limits: GuardLimits;
  private now: () => number;
  private state: PersistedState;
  private clientMinute = new BoundedMap<Window>(MAX_ENTRIES);
  private clientDay = new BoundedMap<number>(MAX_ENTRIES);
  private clientClaim = new BoundedMap<Window>(MAX_ENTRIES);
  private recentClaims = new BoundedMap<number>(MAX_ENTRIES);
  private tokens = new BoundedMap<number>(MAX_ENTRIES);
  private passes = new BoundedMap<{ uses: number; exp: number }>(MAX_ENTRIES);

  constructor(limits: GuardLimits, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
    this.state = { v: 1, day: utcDay(now()), globalChecks: 0, providerCounts: {}, cooldowns: {} };
  }

  snapshot(): PersistedState {
    return structuredClone(this.state);
  }

  restore(s: unknown): void {
    const o = s as PersistedState | null;
    if (o && o.v === 1 && typeof o.day === 'string' && typeof o.globalChecks === 'number') this.state = structuredClone(o);
  }

  private rollDay(t: number): void {
    const day = utcDay(t);
    if (day !== this.state.day) {
      this.state = { ...this.state, day, globalChecks: 0, providerCounts: {} };
      this.clientDay.clear();
    }
  }

  private static windowCount(map: BoundedMap<Window>, key: string, t: number, span: number): Window | null {
    const w = map.get(key);
    return w && t - w.start < span ? w : null;
  }

  private static bump(map: BoundedMap<Window>, key: string, t: number, span: number): void {
    const w = GuardCore.windowCount(map, key, t, span);
    if (w) w.count += 1;
    else map.set(key, { start: t, count: 1 });
  }

  private providerVerdict(p: SourceId, t: number): ProviderVerdict {
    const cd = this.state.cooldowns[p];
    if (cd && cd.until > t) return 'cooldown';
    const used = this.state.providerCounts[p] ?? 0;
    return used >= (this.limits.providerPerDay[p] ?? 0) ? 'budget' : 'ok';
  }

  /**
   * Atomically decides whether one uncached check may run, and if so reserves
   * the client, global and provider budgets it will use. Nothing is mutated on
   * a denial (except replay markers, which must stick).
   */
  admit(req: AdmitRequest): AdmitDecision {
    const t = this.now();
    this.rollDay(t);
    const L = this.limits;

    // 1. Challenge replay and pass usage (cheap, and must be decided first).
    if (req.tokenHash) {
      const exp = this.tokens.get(req.tokenHash);
      if (exp !== undefined && exp > t) return { ok: false, code: 'challenge_replayed', retryAfterSec: 0 };
      this.tokens.set(req.tokenHash, t + L.tokenReplayTtlMs);
    }
    let passUsesLeft: number | null = null;
    if (req.pass) {
      const p = this.passes.get(req.pass.id) ?? { uses: 0, exp: req.pass.exp };
      if (p.uses >= L.passMaxUses) return { ok: false, code: 'pass_exhausted', retryAfterSec: 0 };
      passUsesLeft = L.passMaxUses - p.uses - 1; // committed below only if admitted
    }

    // 2. Per-client limits.
    const minute = GuardCore.windowCount(this.clientMinute, req.clientKey, t, MINUTE);
    if (minute && minute.count >= L.clientPerMinute) {
      return { ok: false, code: 'client_rate', retryAfterSec: Math.max(1, Math.ceil((minute.start + MINUTE - t) / 1000)) };
    }
    if ((this.clientDay.get(req.clientKey) ?? 0) >= L.clientPerDay) {
      return { ok: false, code: 'client_daily', retryAfterSec: secondsUntilUtcMidnight(t) };
    }
    const ccKey = `${req.clientKey}\u0000${req.claimKey}`;
    const repeat = GuardCore.windowCount(this.clientClaim, ccKey, t, TEN_MIN);
    if (repeat && repeat.count >= L.clientRepeatClaimPer10Min) {
      return { ok: false, code: 'repeat_claim', retryAfterSec: Math.max(1, Math.ceil((repeat.start + TEN_MIN - t) / 1000)) };
    }

    // 3. Global limits.
    const last = this.recentClaims.get(req.claimKey);
    if (last !== undefined && t - last < L.identicalClaimWindowMs) {
      return { ok: false, code: 'duplicate_recent', retryAfterSec: Math.max(1, Math.ceil((last + L.identicalClaimWindowMs - t) / 1000)) };
    }
    if (this.state.globalChecks >= L.globalChecksPerDay) {
      return { ok: false, code: 'global_daily', retryAfterSec: secondsUntilUtcMidnight(t) };
    }

    // 4. Provider budgets: at least one evidence provider must be available.
    const verdicts: Partial<Record<SourceId, ProviderVerdict>> = {};
    for (const p of req.providers) verdicts[p] = this.providerVerdict(p, t);
    const evidenceOk = req.providers.some((p) => EVIDENCE_PROVIDERS.includes(p) && verdicts[p] === 'ok');
    if (!evidenceOk) {
      const cds = EVIDENCE_PROVIDERS.map((p) => this.state.cooldowns[p]?.until ?? 0).filter((u) => u > t);
      const allCooling = EVIDENCE_PROVIDERS.every((p) => verdicts[p] === 'cooldown');
      const retry = allCooling && cds.length ? Math.ceil((Math.min(...cds) - t) / 1000) : secondsUntilUtcMidnight(t);
      return { ok: false, code: 'capacity', retryAfterSec: Math.max(1, retry) };
    }

    // 5. Commit.
    GuardCore.bump(this.clientMinute, req.clientKey, t, MINUTE);
    this.clientDay.set(req.clientKey, (this.clientDay.get(req.clientKey) ?? 0) + 1);
    GuardCore.bump(this.clientClaim, ccKey, t, TEN_MIN);
    this.recentClaims.set(req.claimKey, t);
    this.state.globalChecks += 1;
    for (const p of req.providers) {
      if (verdicts[p] === 'ok') this.state.providerCounts[p] = (this.state.providerCounts[p] ?? 0) + 1;
    }
    if (req.pass) {
      const p = this.passes.get(req.pass.id) ?? { uses: 0, exp: req.pass.exp };
      p.uses += 1;
      this.passes.set(req.pass.id, p);
    }
    return { ok: true, providers: verdicts, passUsesLeft };
  }

  /** Records upstream outcomes. A 429 puts that provider in exponential global cooldown. Returns true if state changed. */
  report(outcomes: ProviderOutcome[]): boolean {
    const t = this.now();
    let changed = false;
    for (const { provider, outcome } of outcomes) {
      const cd = this.state.cooldowns[provider];
      if (outcome === 'rate_limited') {
        const level = Math.min((cd?.level ?? 0) + 1, 10);
        const ms = Math.min(COOLDOWN_BASE_MS * 2 ** (level - 1), COOLDOWN_MAX_MS);
        this.state.cooldowns[provider] = { until: t + ms, level };
        changed = true;
      } else if (outcome === 'ok' && cd) {
        delete this.state.cooldowns[provider];
        changed = true;
      }
    }
    return changed;
  }

  /** Remaining daily budget per provider (for tests and operator visibility; never sent to clients). */
  usage(): { day: string; globalChecks: number; providerCounts: Partial<Record<SourceId, number>> } {
    this.rollDay(this.now());
    return { day: this.state.day, globalChecks: this.state.globalChecks, providerCounts: { ...this.state.providerCounts } };
  }
}

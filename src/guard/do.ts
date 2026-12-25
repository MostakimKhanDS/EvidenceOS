// Production guard: ONE Durable Object instance shared by every Worker isolate.
// A Durable Object processes requests one at a time (with input/output gates),
// so admit() decisions are serialised and counters are globally consistent.
// Daily budgets and cooldowns are persisted after every change, so they
// survive eviction and restarts. Short windows stay in memory (see core.ts).
//
// Cost on the Workers Free plan: about 2 Durable Object requests and at most 2
// storage writes per uncached check. Free limits are hard stops, not overage
// charges, and the app fails closed if this object becomes unavailable.

import { DurableObject } from 'cloudflare:workers';
import { loadConfig } from '../server/config.ts';
import type { GuardClient } from './client.ts';
import { GuardCore, type AdmitDecision, type AdmitRequest, type ProviderOutcome } from './core.ts';

const STATE_KEY = 'state';
export const GUARD_INSTANCE_NAME = 'evidenceos-guard-v1';

export class GuardDurableObject extends DurableObject<Record<string, string | undefined>> {
  private core: GuardCore;

  constructor(ctx: DurableObjectState, env: Record<string, string | undefined>) {
    super(ctx, env);
    this.core = new GuardCore(loadConfig(env).guard);
    void ctx.blockConcurrencyWhile(async () => {
      this.core.restore(await ctx.storage.get(STATE_KEY));
    });
  }

  async admit(req: AdmitRequest): Promise<AdmitDecision> {
    const d = this.core.admit(req);
    if (d.ok) await this.ctx.storage.put(STATE_KEY, this.core.snapshot());
    return d;
  }

  async report(outcomes: ProviderOutcome[]): Promise<void> {
    if (this.core.report(outcomes)) await this.ctx.storage.put(STATE_KEY, this.core.snapshot());
  }

  /** Operator/test visibility only. Not exposed through the public API. */
  async usage() {
    return this.core.usage();
  }
}

interface GuardStub {
  admit(req: AdmitRequest): Promise<AdmitDecision>;
  report(outcomes: ProviderOutcome[]): Promise<void>;
}

export class DurableObjectGuardClient implements GuardClient {
  readonly scope = 'global' as const;
  private ns: DurableObjectNamespace<GuardStub>;
  constructor(ns: DurableObjectNamespace<GuardStub>) {
    this.ns = ns;
  }
  // A fresh stub per call: stubs can break after errors, and creating one is cheap.
  private stub(): GuardStub {
    return this.ns.get(this.ns.idFromName(GUARD_INSTANCE_NAME));
  }
  admit(req: AdmitRequest): Promise<AdmitDecision> {
    return this.stub().admit(req);
  }
  report(outcomes: ProviderOutcome[]): Promise<void> {
    return this.stub().report(outcomes);
  }
}

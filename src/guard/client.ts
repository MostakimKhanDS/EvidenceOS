// GuardClient: the async interface the request handler uses. Two
// implementations:
//  - LocalGuardClient: GuardCore in this process (Node dev server, tests). It
//    protects ONE process only.
//  - DurableObjectGuardClient (src/guard/do.ts): one Durable Object shared by
//    every Worker isolate, which is the production configuration.

import { GuardCore, type AdmitDecision, type AdmitRequest, type ProviderOutcome } from './core.ts';

export interface GuardClient {
  readonly scope: 'process' | 'global';
  admit(req: AdmitRequest): Promise<AdmitDecision>;
  report(outcomes: ProviderOutcome[]): Promise<void>;
}

export class LocalGuardClient implements GuardClient {
  readonly scope = 'process' as const;
  readonly core: GuardCore;
  constructor(core: GuardCore) {
    this.core = core;
  }
  async admit(req: AdmitRequest): Promise<AdmitDecision> {
    return this.core.admit(req);
  }
  async report(outcomes: ProviderOutcome[]): Promise<void> {
    this.core.report(outcomes);
  }
}

// Cloudflare Workers entry point. Tested locally with `wrangler dev` (workerd).
// NOT deployed. See docs/ARCHITECTURE.md for the production checklist.

import { DurableObjectGuardClient, GuardDurableObject } from '../guard/do.ts';
import { createApp, type App, type BurstLimiter } from './app.ts';
import { configProblems, loadConfig, usesTestTurnstileSecret } from './config.ts';

export { GuardDurableObject };

interface WorkerEnv {
  GUARD?: DurableObjectNamespace<any>;
  RATE_LIMITER?: RateLimitBinding;
  [key: string]: unknown;
}

let app: App | undefined;

function stringEnv(env: WorkerEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string') out[k] = v;
  return out;
}

export default {
  async fetch(req: Request, env: WorkerEnv): Promise<Response> {
    if (!app) {
      const config = loadConfig({ ...stringEnv(env), EVIDENCEOS_HTTPS: '1' }, { challenge: 'required' });
      for (const p of configProblems(config)) console.warn(`config: ${p} (uncached checks will be refused)`);
      if (usesTestTurnstileSecret(config)) console.warn('config: Turnstile TEST secret in use: local testing only');
      const burst: BurstLimiter | undefined = env.RATE_LIMITER
        ? { limit: async (key) => (await env.RATE_LIMITER!.limit({ key })).success }
        : undefined;
      if (!env.GUARD) {
        // Fail closed: without the shared guard, budgets would be per isolate only.
        console.error('config: GUARD Durable Object binding missing (uncached checks will be refused)');
      }
      app = createApp({
        config,
        burst,
        guard: env.GUARD
          ? new DurableObjectGuardClient(env.GUARD)
          : { scope: 'global', admit: async () => Promise.reject(new Error('no guard')), report: async () => undefined },
      });
    }
    // Cloudflare sets this header itself; clients cannot spoof it through Cloudflare.
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    return app.handle(req, ip);
  },
};

// Minimal ambient types for the Cloudflare Workers APIs this project uses.
// Kept deliberately small instead of adding @cloudflare/workers-types.

declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    protected ctx: DurableObjectState;
    protected env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}

interface DurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

interface DurableObjectState {
  readonly storage: DurableObjectStorage;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}

interface DurableObjectId {}

interface DurableObjectNamespace<T = unknown> {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): T;
}

/** Workers Rate Limiting binding (per Cloudflare location, not global). */
interface RateLimitBinding {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

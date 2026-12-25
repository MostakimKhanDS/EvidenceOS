// Cloudflare Workers entry point. NOT YET DEPLOYED OR TESTED on Cloudflare:
// it needs the `wrangler` CLI, which is not installed (awaiting approval).
// Static files in web/ are meant to be served by Workers Static Assets.

import { createApp, type App } from './app.ts';
import { loadConfig } from './config.ts';

let app: App | undefined;

export default {
  async fetch(req: Request, env: Record<string, string | undefined>): Promise<Response> {
    app ??= createApp({ config: loadConfig({ ...env, EVIDENCEOS_HTTPS: '1' }) });
    // Cloudflare sets this header itself; clients cannot spoof it through Cloudflare.
    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
    return app.handle(req, ip);
  },
};

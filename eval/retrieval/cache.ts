// A fetch that stores every successful reply on disk (eval/data/live-cache, git-ignored), so repeated evaluation
// runs do not spend the free quotas of public databases and always see the same replies. Failed replies are not
// stored. Requests to one host are spaced out.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const DIR = new URL('../data/live-cache/', import.meta.url);
// Parallel requests per host, and the pause after each one: about 5 requests a second at most for Europe PMC.
const LANES: Record<string, number> = { 'www.ebi.ac.uk': 4 };
const GAP_MS: Record<string, number> = { 'www.ebi.ac.uk': 250, 'api.openalex.org': 300 };
const queue = new Map<string, Promise<unknown>>();
let turn = 0;
export const stats = { network: 0, cached: 0 };

/** `offline`: never touch the network; an uncached request fails. */
export function cachedFetch(offline = false): typeof fetch {
  mkdirSync(DIR, { recursive: true });
  return async (input, init) => {
    const url = new URL(String(input));
    const file = new URL(`${createHash('sha256').update(url.href).digest('hex').slice(0, 32)}.json`, DIR);
    if (existsSync(file)) {
      stats.cached++;
      return new Response((JSON.parse(readFileSync(file, 'utf8')) as { body: string }).body);
    }
    if (offline) throw new Error('not cached');
    const lane = `${url.hostname}#${turn++ % (LANES[url.hostname] ?? 1)}`;
    const before = queue.get(lane) ?? Promise.resolve();
    const run = before.then(async () => {
      stats.network++;
      const once = () => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      let res = await once();
      for (let left = 2; res.status >= 500 && left > 0; left--) { await new Promise((r) => setTimeout(r, 1500)); res = await once(); }
      const body = await res.text();
      if (res.ok) writeFileSync(file, JSON.stringify({ url: url.href, date: new Date().toISOString(), body }));
      await new Promise((r) => setTimeout(r, GAP_MS[url.hostname] ?? 1000));
      return new Response(body, { status: res.status, headers: res.headers });
    });
    queue.set(lane, run.catch(() => undefined));
    return run;
  };
}

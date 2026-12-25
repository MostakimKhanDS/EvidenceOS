// Local development server (Node 24+, no dependencies).
// Serves web/ as static files and /api/* through the shared handler.
// Binds to 127.0.0.1 by default so it is not exposed to the local network.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { configProblems, loadConfig, usesTestTurnstileSecret } from './config.ts';
import { applySecurityHeaders } from './headers.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export const WEB_ROOT = resolve(fileURLToPath(new URL('../../web/', import.meta.url)));

/** Maps a URL path to a file inside `root`, or null if it escapes or is not servable. */
export function resolveStaticPath(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const rel = decoded.endsWith('/') ? `${decoded}index.html` : decoded;
  const full = resolve(root, `.${rel.startsWith('/') ? rel : `/${rel}`}`);
  if (full !== root && !full.startsWith(root + sep)) return null;
  if (!(extname(full) in MIME)) return null;
  // No dotfiles (e.g. .env) even inside the web root.
  if (full.slice(root.length).split(sep).some((part) => part.startsWith('.'))) return null;
  return full;
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string, turnstile: boolean): Promise<void> {
  const file = resolveStaticPath(WEB_ROOT, pathname);
  const headers = applySecurityHeaders(new Headers(), { turnstile });
  try {
    if (!file || !(await stat(file)).isFile()) throw new Error('missing');
    const body = await readFile(file);
    headers.set('Content-Type', MIME[extname(file)]);
    headers.set('Cache-Control', 'no-cache');
    res.writeHead(200, Object.fromEntries(headers));
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    headers.set('Content-Type', 'text/plain; charset=utf-8');
    res.writeHead(404, Object.fromEntries(headers));
    res.end('Not found');
  }
}

export function startServer(port: number, host: string) {
  const config = loadConfig(process.env, { challenge: 'off' });
  const turnstile = config.challenge.mode === 'required';
  for (const p of configProblems(config)) console.warn(`config: ${p} (uncached checks will be refused)`);
  if (turnstile && usesTestTurnstileSecret(config)) console.warn('config: using a Cloudflare Turnstile TEST secret (accepts dummy tokens): never use this in production');
  const app = createApp({
    config,
    log: (e) => console.log(`${new Date().toISOString()} ${e.status} ${e.path} ${e.ms}ms${e.cached ? ' (cached)' : ''}${e.code ? ` ${e.code}` : ''}`),
  });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}:${port}`);
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, Object.fromEntries(applySecurityHeaders(new Headers({ Allow: 'GET, HEAD' }))));
          res.end();
          return;
        }
        await serveStatic(req, res, url.pathname, turnstile);
        return;
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      // Request bodies are never read: the API is GET-only.
      const request = new Request(url, { method: req.method, headers });
      const response = await app.handle(request, req.socket.remoteAddress ?? 'unknown');
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.listen(port, host, () => console.log(`EvidenceOS dev server: http://${host}:${port}`));
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.PORT) || 8787;
  startServer(port, process.env.HOST || '127.0.0.1');
}

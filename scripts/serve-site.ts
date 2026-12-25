// Serves the built static site (./site) locally, like a static host would: plain files,
// no API and no custom security headers (GitHub Pages sends none), so tests exercise the
// CSP <meta> tag the build adds.
//
//   node scripts/build-site.ts && node scripts/serve-site.ts   # http://127.0.0.1:8792
//
// Optional BASE_PATH (e.g. /EvidenceOS/) mimics a GitHub Pages project URL.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../site/', import.meta.url));
const PORT = Number(process.env.PORT ?? 8792);
const HOST = process.env.HOST ?? '127.0.0.1';
const BASE = process.env.BASE_PATH ?? '/';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://local');
    if (!url.pathname.startsWith(BASE)) {
      res.writeHead(404).end('not found');
      return;
    }
    let rel = decodeURIComponent(url.pathname.slice(BASE.length));
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(ROOT, rel));
    if (!file.startsWith(ROOT.endsWith(sep) ? ROOT : ROOT + sep) && file !== ROOT) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) {
      const notFound = await readFile(join(ROOT, '404.html')).catch(() => null);
      res.writeHead(404, { 'Content-Type': TYPES['.html'] }).end(notFound ?? 'not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(500).end('error');
  }
}).listen(PORT, HOST, () => console.log(`Static site on http://${HOST}:${PORT}${BASE}`));

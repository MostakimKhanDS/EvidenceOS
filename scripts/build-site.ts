// Builds the static site (GitHub Pages or any static host) into ./site.
//
//   node scripts/build-site.ts [--out site]
//
// - copies web/ (the same UI the server serves)
// - type-strips src/core, src/connectors and src/client to plain ES modules in site/lib
//   with Node's built-in stripTypeScriptTypes (no bundler, no new dependency)
// - marks every page data-mode="static" and adds a Content-Security-Policy <meta>,
//   because static hosts such as GitHub Pages cannot send custom headers
//
// The pipeline then runs in the visitor's browser (src/client/browser.ts).

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const outArg = process.argv.indexOf('--out');
const OUT = join(ROOT, outArg > 0 ? process.argv[outArg + 1] : 'site');
const LIB_DIRS = ['core', 'connectors', 'client'];

/** Scholarly APIs the browser calls, plus the optional bring-your-own-key AI providers (same list as the server CSP). */
export const STATIC_CONNECT_SRC = [
  "'self'",
  'https://api.openalex.org',
  'https://www.ebi.ac.uk',
  'https://api.semanticscholar.org',
  'https://en.wikipedia.org',
  'https://api.crossref.org',
  'https://api.groq.com',
  'https://generativelanguage.googleapis.com',
  'https://openrouter.ai',
  'http://localhost:11434',
  'http://127.0.0.1:11434',
];

export const STATIC_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src ${STATIC_CONNECT_SRC.join(' ')}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

function stripModule(code: string, file: string): string {
  const js = stripTypeScriptTypes(code, { mode: 'strip', sourceUrl: file });
  // Relative .ts specifiers become .js; type-only imports were already removed.
  return js.replace(/(from\s+['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2').replace(/(import\(\s*['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2');
}

function build(): void {
  if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  cpSync(join(ROOT, 'web'), OUT, { recursive: true, filter: (src) => !src.endsWith('_headers') });

  let modules = 0;
  for (const dir of LIB_DIRS) {
    const srcDir = join(ROOT, 'src', dir);
    const outDir = join(OUT, 'lib', dir);
    mkdirSync(outDir, { recursive: true });
    for (const f of readdirSync(srcDir).filter((x) => x.endsWith('.ts'))) {
      const code = readFileSync(join(srcDir, f), 'utf8');
      if (/from\s+['"]node:/.test(code)) throw new Error(`${dir}/${f} imports a Node built-in and cannot run in browsers`);
      writeFileSync(join(outDir, f.replace(/\.ts$/, '.js')), stripModule(code, `${dir}/${f}`));
      modules++;
    }
  }

  let pages = 0;
  for (const f of readdirSync(OUT).filter((x) => x.endsWith('.html'))) {
    let html = readFileSync(join(OUT, f), 'utf8');
    if (!html.includes('<html lang="en">')) throw new Error(`${f}: expected <html lang="en">`);
    html = html.replace('<html lang="en">', '<html lang="en" data-mode="static">');
    html = html.replace(
      '<meta charset="utf-8">',
      `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${STATIC_CSP}">\n  <meta name="referrer" content="no-referrer">`,
    );
    writeFileSync(join(OUT, f), html);
    pages++;
  }
  // GitHub Pages: serve files as-is (no Jekyll processing).
  writeFileSync(join(OUT, '.nojekyll'), '');
  console.log(`Built ${OUT}: ${pages} pages, ${modules} modules (static mode).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) build();

// Live smoke test against the real public APIs (read-only GET requests).
// Usage: npm run smoke -- "your claim here"
// Uses keys from .env if present; works without them (some sources may be limited).

import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';

const claim = process.argv.slice(2).join(' ') || 'Vitamin D supplements reduce the risk of respiratory infections';
const app = createApp({ config: loadConfig(process.env) });
const t0 = Date.now();
const res = await app.handle(new Request(`http://localhost/api/check?claim=${encodeURIComponent(claim)}`), 'smoke');
const body = (await res.json()) as any;
console.log(`HTTP ${res.status} in ${Date.now() - t0} ms`);
if (!body.ok) {
  console.log(body.error);
  process.exit(1);
}
const r = body.result;
console.log(`claim: ${r.claim}\nquery: ${r.query}`);
for (const s of r.sources) console.log(`  ${s.source.padEnd(16)} ${s.ok ? `ok ${s.count} results ${s.ms}ms` : s.skipped ? `skipped: ${s.skipped}` : `FAILED: ${s.error}`}`);
console.log(`overview: ${JSON.stringify({ ...r.overview, notes: undefined })}`);
for (const n of r.overview.notes) console.log(`  note: ${n}`);
for (const e of r.evidence.slice(0, 8)) {
  console.log(`- [${e.relevance.toFixed(2)}] ${e.title.slice(0, 100)} (${e.year ?? 'n.d.'}) {${e.foundIn.join(',')}} ${e.signals.map((s: any) => s.label).join(' | ')}`);
}
for (const c of r.context) console.log(`  context: ${c.title}`);

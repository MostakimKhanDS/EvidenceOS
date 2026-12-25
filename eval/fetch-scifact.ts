// Downloads SciFact (Wadden et al. 2020) from AllenAI's official release bucket into
// eval/data/scifact (git-ignored), verifies its SHA-256, and extracts it.
//
//   node eval/fetch-scifact.ts
//
// Licences (from https://github.com/allenai/scifact/blob/master/LICENSE.md):
// claims and evidence annotations CC BY 4.0; abstracts (from S2ORC) ODC-By 1.0.
// The data is not redistributed with EvidenceOS.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const URL_ = 'https://scifact.s3-us-west-2.amazonaws.com/release/latest/data.tar.gz';
const SHA256 = '11c621288d41ac144d29b13b0f8503b3820b7d6e8b1f6ff24dff335c196d76be';
const dir = fileURLToPath(new URL('./data/scifact/', import.meta.url));

if (existsSync(`${dir}data/corpus.jsonl`)) {
  console.log('SciFact already present in eval/data/scifact/data');
  process.exit(0);
}
mkdirSync(dir, { recursive: true });
const res = await fetch(URL_, { redirect: 'error' });
if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
const sum = createHash('sha256').update(buf).digest('hex');
if (sum !== SHA256) throw new Error(`checksum mismatch: got ${sum}, expected ${SHA256}. Refusing to extract.`);
writeFileSync(`${dir}data.tar.gz`, buf);
execFileSync('tar', ['-xzf', 'data.tar.gz', '--exclude', '._*', '--exclude', '*/._*'], { cwd: dir, stdio: 'inherit' });
console.log(`SciFact ${(buf.length / 1e6).toFixed(1)} MB verified (sha256 ${sum.slice(0, 12)}…) and extracted to eval/data/scifact/data`);

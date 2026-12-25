// Downloads SciFact-Open (Wadden et al. 2022) from AllenAI's official SciFact release bucket into
// eval/data/scifact-open (git-ignored), verifies its SHA-256, and extracts the data/ folder only.
//
//   node eval/fetch-scifact-open.ts
//
// 287 MB download, 1 GB extracted. Licences: the claims are SciFact test-split claims (CC BY 4.0, from
// https://github.com/allenai/scifact/blob/master/LICENSE.md); the abstracts come from S2ORC (ODC-By 1.0).
// The SciFact-Open repository (github.com/dwadden/scifact-open) states no licence for its added
// annotations. EvidenceOS uses the data only to compute metrics and does not redistribute it.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const URL_ = 'https://scifact.s3.us-west-2.amazonaws.com/scifact-open/latest/scifact_open.tar.gz';
const SHA256 = '8f4dc238b2eff422bab5c7918fcbddb6996b29d37cb887942ef6ee1a16fb3415';
const dir = fileURLToPath(new URL('./data/scifact-open/', import.meta.url));
const archive = `${dir}scifact_open.tar.gz`;

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

if (existsSync(`${dir}data/corpus.jsonl`) && existsSync(`${dir}data/claims.jsonl`)) {
  console.log('SciFact-Open already present in eval/data/scifact-open/data');
  process.exit(0);
}
mkdirSync(dir, { recursive: true });
if (!existsSync(archive) || (await sha256(archive)) !== SHA256) {
  const res = await fetch(URL_, { redirect: 'error' });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(archive));
}
const sum = await sha256(archive);
if (sum !== SHA256) throw new Error(`checksum mismatch: got ${sum}, expected ${SHA256}. Refusing to extract.`);
execFileSync('tar', ['-xzf', 'scifact_open.tar.gz', 'data'], { cwd: dir, stdio: 'inherit' });
console.log(`SciFact-Open verified (sha256 ${sum.slice(0, 12)}…) and extracted to eval/data/scifact-open/data`);

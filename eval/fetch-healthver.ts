// Downloads HealthVer (Sarrouti et al., Findings of EMNLP 2021) from the authors' repository at a pinned
// commit into eval/data/healthver (git-ignored), and verifies each file's SHA-256.
//
//   node eval/fetch-healthver.ts
//
// Licence: CC BY 4.0 (stated in https://github.com/sarrouti/HealthVer README; the Hugging Face mirror's
// "cc-by-nc-2.0" tag is not the authors' statement). Used only to compute metrics; not redistributed.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const COMMIT = 'b5feab16b849e78164ef30ea4f41972ebebc42c8';
const FILES: Record<string, string> = {
  'healthver_train.csv': '57668949f79d0f46e66d74df4b0bc9812cad4d5ad7c5dd03dfba008a608b3f2a',
  'healthver_dev.csv': '6f8ea31cbcf2ea5a2d3c82d65587d66e96de4f70e72642bbf7f61fec6ef8a93a',
  'healthver_test.csv': 'cf457d2dcddd7a736408082d0037527884f7ca3bda06729e1da5ec9e3b135819',
};
const dir = fileURLToPath(new URL('./data/healthver/', import.meta.url));
mkdirSync(dir, { recursive: true });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
for (const [name, expected] of Object.entries(FILES)) {
  const path = `${dir}${name}`;
  if (existsSync(path) && sha(readFileSync(path)) === expected) continue;
  const res = await fetch(`https://raw.githubusercontent.com/sarrouti/HealthVer/${COMMIT}/data/${name}`, { redirect: 'error' });
  if (!res.ok) throw new Error(`download failed for ${name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha(buf);
  if (got !== expected) throw new Error(`checksum mismatch for ${name}: got ${got}, expected ${expected}`);
  writeFileSync(path, buf);
}
console.log(`HealthVer verified at commit ${COMMIT.slice(0, 7)} in eval/data/healthver`);

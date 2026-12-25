// Commits the built ./site to the local gh-pages branch (an orphan branch holding only the site).
// It never pushes: run `git push origin gh-pages` yourself after checking the result.
// It always rebuilds the site first, so the deploy matches the commit it names (an earlier version copied
// whatever ./site held, which could be a stale build from a test run).
//
//   node scripts/publish-pages.ts

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITE = join(ROOT, 'site');
const git = (args: string[], cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

if (git(['status', '--porcelain', '--', 'src', 'web', 'scripts', 'package.json']) !== '') throw new Error('Commit your changes first: the site must match a commit.');
execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-site.ts')], { cwd: ROOT, stdio: 'inherit' });
if (!existsSync(join(SITE, 'index.html'))) throw new Error('site build produced no index.html');
const commit = git(['rev-parse', '--short', 'HEAD']);
const version = JSON.parse(execFileSync('node', ['-p', 'JSON.stringify(require("./package.json").version)'], { cwd: ROOT, encoding: 'utf8' }));

// The worktree lives inside the project (git-ignored), not in the system temp folder.
const dir = join(ROOT, '.pages-worktree');
if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
git(['worktree', 'prune']);
try {
  const hasBranch = git(['branch', '--list', 'gh-pages']) !== '';
  if (hasBranch) git(['worktree', 'add', dir, 'gh-pages']);
  else git(['worktree', 'add', '--orphan', '-b', 'gh-pages', dir]);
  for (const f of readdirSync(dir)) if (f !== '.git') rmSync(join(dir, f), { recursive: true, force: true });
  cpSync(SITE, dir, { recursive: true });
  git(['add', '-A'], dir);
  if (git(['status', '--porcelain'], dir) === '') console.log('gh-pages already up to date.');
  else {
    git(['commit', '-q', '-m', `Deploy EvidenceOS ${version} (site built from ${commit})`], dir);
    console.log(`gh-pages: committed site built from ${commit}. Push with: git push origin gh-pages`);
  }
} finally {
  git(['worktree', 'remove', '--force', dir]);
}

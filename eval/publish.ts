// Publishes verified evaluation numbers: reads eval/results/scifact-{train,dev,open}.json and writes
// them between the EVAL markers of web/evaluation.html and docs/EVALUATION.md.
// Refuses to publish runs made with uncommitted source changes or from different commits.
//
//   npm run eval:train && npm run eval:dev && npm run eval:open && node eval/publish.ts

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const APP_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
import type { ClassificationReport, Label, RankingReport } from './metrics.ts';

const ROOT = new URL('../', import.meta.url);
interface Run {
  meta: { split: string; methodology: string; findingsMethod: string; commit: string; srcDirty: boolean; date: string; pool: number };
  taskA: {
    evidenceos: ClassificationReport; keywordBaseline: ClassificationReport; majority: ClassificationReport;
    evidenceosClaimsWithDirection: ClassificationReport; rationaleHits: number; correctDirectional: number;
    claimsWithDirection: number; claims: number; missReasons: Record<string, number>;
  };
  taskB: { queries: number; bm25: RankingReport; evidenceos: RankingReport; goldInPool: number; goldTotal: number; goldKept: number; meanKept: number; meanMs: number };
  errors: { signErrors: Array<{ claim: string; gold: Label; pred: Label; sentence: string | null; cue: string | null }> };
}

const load = (split: string): Run => JSON.parse(readFileSync(new URL(`eval/results/scifact-${split}.json`, ROOT), 'utf8')) as Run;
const train = load('train');
const dev = load('dev');
for (const r of [train, dev]) if (r.meta.srcDirty) throw new Error(`${r.meta.split} run has uncommitted src changes: commit, re-run, then publish`);
if (train.meta.commit !== dev.meta.commit) throw new Error(`train (${train.meta.commit}) and dev (${dev.meta.commit}) runs come from different commits`);
interface Cmp { queries: number; bm25: RankingReport; evidenceos: RankingReport; significance: Record<'ndcg10' | 'mrr' | 'recall10', Sig> }
interface OpenRun {
  meta: { commit: string; srcDirty: boolean; methodology: string; pool: number; corpusSize: number };
  claims: { total: number; withEvidence: number; excludedOverlap: number; evaluated: number };
  goldTotal: number; goldInPool: number; goldShown: number; meanMs: number; all: Cmp; citationOnly: Cmp;
}
// SciFact-Open (npm run eval:open) is required: the page must not show a stale or missing held-out result.
const open = JSON.parse(readFileSync(new URL('eval/results/scifact-open.json', ROOT), 'utf8')) as OpenRun;
if (open.meta.srcDirty) throw new Error('SciFact-Open run has uncommitted src changes: commit, re-run, then publish');
if (open.meta.commit !== dev.meta.commit) throw new Error(`SciFact-Open (${open.meta.commit}) and dev (${dev.meta.commit}) runs come from different commits`);
// HealthVer (npm run eval:healthver) is required for the same reason.
interface HvRun {
  meta: { commit: string; srcDirty: boolean };
  pairs: number; claims: number; claimsWithDirection: number;
  evidenceos: ClassificationReport; keywordBaseline: ClassificationReport; majority: ClassificationReport;
  intervals: Record<'evidenceos' | 'keywordBaseline', Record<'directionalPrecision' | 'coverage', { low: number; high: number } | null>>;
}
const hv = JSON.parse(readFileSync(new URL('eval/results/healthver.json', ROOT), 'utf8')) as HvRun;
if (hv.meta.srcDirty) throw new Error('HealthVer run has uncommitted src changes: commit, re-run, then publish');
if (hv.meta.commit !== dev.meta.commit) throw new Error(`HealthVer (${hv.meta.commit}) and dev (${dev.meta.commit}) runs come from different commits`);
// The page says the evaluated code is unchanged in the release: check it, do not assume it.
const EVAL_CODE = ['src', 'eval/scifact.ts', 'eval/scifact-open.ts', 'eval/healthver.ts', 'eval/baselines.ts', 'eval/csv.ts', 'eval/metrics.ts'];
try {
  execFileSync('git', ['diff', '--quiet', dev.meta.commit, 'HEAD', '--', ...EVAL_CODE], { cwd: ROOT });
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--', ...EVAL_CODE], { cwd: ROOT });
} catch {
  throw new Error(`code under ${EVAL_CODE.join(', ')} changed since the evaluated commit ${dev.meta.commit}: re-run the evaluations, then publish`);
}

const p = (x: number | null) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
const f = (x: number | null) => (x === null ? 'n/a' : x.toFixed(3));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Table = { head: string[]; rows: string[][] };

type Sig = { diff: number; p: number };
function one(name: string, x: Sig): string {
  const d = `${x.diff >= 0 ? '+' : '\u2212'}${Math.abs(x.diff).toFixed(3)}`;
  const verdict = x.diff === 0 ? 'no difference' : x.p < 0.05 ? (x.diff > 0 ? 'better than BM25' : 'worse than BM25') : 'not distinguishable from chance';
  // Show a fourth decimal when three would round across the 0.05 line (0.0498 is not "0.050").
  const p3 = x.p.toFixed(3);
  const pText = x.p < 0.001 ? '< 0.001' : (x.p < 0.05) !== (Number(p3) < 0.05) ? x.p.toFixed(4) : p3;
  return `${name} ${d} (p = ${pText}; ${verdict})`;
}
/** Generated wording for the ranking comparison: per metric, the difference and whether it is distinguishable from chance. */
function rankingVerdict(run: any, split: 'dev' | 'train'): string {
  const rb = run.taskB;
  const sig = rb.significance as Record<'ndcg10' | 'mrr' | 'recall10', Sig>;
  const lead = split === 'dev'
    ? 'EvidenceOS orders records by blending each database\'s own search order (here the BM25 order, since BM25 stands in for the databases) with its concept-matching score, so on this benchmark it is BM25 plus concept features. '
    : '';
  return `${lead}Against BM25 alone on the ${split} split (${rb.queries} claims; EvidenceOS minus BM25, two-sided paired randomization test): ${one('nDCG@10', sig.ndcg10)}; ${one('MRR', sig.mrr)}; ${one('Recall@10', sig.recall10)}.` +
    (split === 'dev'
      ? ` The weight of the databases' order (0.5) and the fusion constant (60) were chosen on the train split only. Records that miss a key concept of the claim keep their place and are labelled "possibly related". Gold abstracts in the candidate list: ${rb.goldInPool} of ${rb.goldTotal}; shown by EvidenceOS: ${rb.goldKept}. Mean ranking time: ${rb.meanMs.toFixed(1)} ms per claim for ${run.meta.pool} records.`
      : '');
}

// Wide tables scroll horizontally on narrow screens or wide fonts; the scroll region must be reachable and
// named for keyboard and screen-reader users (axe: scrollable-region-focusable).
let tableNo = 0;
function html(t: Table): string {
  const label = `Table ${++tableNo}: ${t.head.join(', ')}`;
  return `<div class="table-scroll" role="region" tabindex="0" aria-label="${esc(label)}">\n<table>\n<thead><tr>${t.head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>\n<tbody>\n${t.rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('\n')}\n</tbody>\n</table>\n</div>`;
}
function md(t: Table): string {
  return [`| ${t.head.join(' | ')} |`, `|${t.head.map(() => '---').join('|')}|`, ...t.rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

function classTable(r: Run): Table {
  const row = (name: string, c: ClassificationReport) => [
    name, String(c.n), p(c.coverage), p(c.directionalPrecision), String(c.signErrors),
    `${f(c.perClass.SUPPORT.precision)} / ${f(c.perClass.SUPPORT.recall)}`,
    `${f(c.perClass.CONTRADICT.precision)} / ${f(c.perClass.CONTRADICT.recall)}`,
    f(c.macroF1Directional), p(c.accuracy),
  ];
  return {
    head: ['System', 'Pairs', 'Labelled (coverage)', 'Correct when labelled', 'Sign errors', 'SUPPORT P / R', 'CONTRADICT P / R', 'Macro-F1 (S, C)', 'Accuracy'],
    rows: [row('EvidenceOS rules', r.taskA.evidenceos), row('Keyword overlap + negation (baseline)', r.taskA.keywordBaseline), row('Always "not enough info" (baseline)', r.taskA.majority)],
  };
}
function confusion(c: ClassificationReport): Table {
  const L: Label[] = ['SUPPORT', 'CONTRADICT', 'NOINFO'];
  return { head: ['Gold label \\ EvidenceOS', 'Appears to agree', 'Appears to disagree', 'Unclear'], rows: L.map((g) => [g, ...L.map((x) => String(c.confusion[g][x]))]) };
}
function rankTable(r: Run): Table {
  const row = (name: string, x: RankingReport) => [name, f(x.recallAt[1]), f(x.recallAt[5]), f(x.recallAt[10]), f(x.recallAt[20]), f(x.mrr), f(x.ndcg10)];
  return { head: ['Order', 'Recall@1', 'Recall@5', 'Recall@10', 'Recall@20', 'MRR@20', 'nDCG@10'], rows: [row('BM25 (baseline)', r.taskB.bm25), row('EvidenceOS', r.taskB.evidenceos)] };
}

function openTable(c: Cmp): Table {
  const row = (name: string, x: RankingReport) => [name, f(x.recallAt[1]), f(x.recallAt[5]), f(x.recallAt[10]), f(x.recallAt[20]), f(x.mrr), f(x.ndcg10)];
  return { head: ['Order', 'Recall@1', 'Recall@5', 'Recall@10', 'Recall@20', 'MRR@20', 'nDCG@10'], rows: [row('BM25 (baseline)', c.bm25), row('EvidenceOS', c.evidenceos)] };
}

function hvTable(r: HvRun): Table {
  const ci = (x: { low: number; high: number } | null) => (x ? `${p(x.low)}–${p(x.high)}` : 'n/a');
  const row = (name: string, c: ClassificationReport, i: HvRun['intervals']['evidenceos'] | null) => [
    name, String(c.n), `${p(c.coverage)}${i ? ` (${ci(i.coverage)})` : ''}`, `${p(c.directionalPrecision)}${i ? ` (${ci(i.directionalPrecision)})` : ''}`, String(c.signErrors), p(c.accuracy),
  ];
  return {
    head: ['System', 'Pairs', 'Labelled (95% CI)', 'Correct when labelled (95% CI)', 'Sign errors', 'Accuracy'],
    rows: [row('EvidenceOS rules', r.evidenceos, r.intervals.evidenceos), row('Keyword overlap + negation (baseline)', r.keywordBaseline, r.intervals.keywordBaseline), row('Always "neutral" (baseline)', r.majority, null)],
  };
}

function sections(render: (t: Table) => string, para: (s: string) => string, h: (s: string) => string): string {
  const a = dev.taskA.evidenceos;
  const labelled = Math.round(a.coverage * a.n);
  const correct = Math.round((a.directionalPrecision ?? 0) * labelled);
  const rb = dev.taskB;
  return [
    h('Status'),
    para(`EvidenceOS ${APP_VERSION}. Methodology ${dev.meta.methodology} (the methodology version changes only when ranking, matching or signals change), finding rules ${dev.meta.findingsMethod}. Runs made at code commit ${dev.meta.commit} on ${dev.meta.date}; the code that affects these numbers is unchanged in the release. Benchmark: SciFact (Wadden et al., 2020), expert-written scientific claims checked against research abstracts. Rules were adjusted using the train split only; the dev split is held out and was not used to change any rule. The SciFact test split has no public labels; its claims are used only through SciFact-Open (below), as a ranking test that nothing was tuned on.`),
    para(`Headline (held-out dev split): EvidenceOS gave an agree/disagree label to ${labelled} of ${a.n} claim–abstract pairs (${p(a.coverage)}), and ${correct} of those ${labelled} matched the expert label. It left the rest "unclear". The rules are built to stay silent rather than guess, so they rarely label anything on this benchmark; a simple keyword baseline labels far more pairs but is wrong much more often (${dev.taskA.keywordBaseline.signErrors} sign errors against ${a.signErrors}). The very small number of labels means the "correct when labelled" figure is uncertain.`),
    h('Task A: reading findings from an abstract'),
    para('For each SciFact claim and each abstract the annotators judged, EvidenceOS reads the abstract as it would on the site. "Unclear" is scored as SciFact\'s "not enough info". A sign error is "agrees" where the experts say "contradicts", or the reverse: the most harmful mistake.'),
    h('Dev split (held out)'),
    render(classTable(dev)),
    render(confusion(dev.taskA.evidenceos)),
    h('Train split (used for development)'),
    render(classTable(train)),
    para(`Only ${p(dev.taskA.claimsWithDirection / dev.taskA.claims)} of dev claims contain a direction word EvidenceOS recognises (such as "reduces" or "increases"). SciFact claims are mostly about molecular and cell biology ("X regulates Y"), unlike the everyday health claims EvidenceOS is designed for, so these numbers say little about how often it helps on such claims; no benchmark of everyday claims has been run.`),
    h('Task B: ranking'),
    para(`For each of the ${rb.queries} dev claims with evidence, a standard BM25 search takes the top ${dev.meta.pool} of the 5,183 SciFact abstracts, standing in for the research databases' own search. EvidenceOS then re-orders that same list (at most 20 shown, as on the site). Recall@k is the share of the experts' evidence abstracts found in the first k results.`),
    render(rankTable(dev)),
    para(rankingVerdict(dev, 'dev')),
    h('Train split ranking'),
    render(rankTable(train)),
    para(rankingVerdict(train, 'train')),
    h('Second held-out check: SciFact-Open'),
    para(`SciFact-Open (Wadden et al., 2022) re-uses the claims of the SciFact test split, which was never used for development, so it is a second held-out test from the same claim set rather than an independent benchmark. It searches them against ${open.meta.corpusSize.toLocaleString('en')} research abstracts, with evidence judged by experts (from citations) and by pooling the top results of several retrieval models. This is a larger, harder search than the 5,183-abstract SciFact corpus. The protocol was fixed before the first run and the run was not used to change anything: BM25 takes the top ${open.meta.pool} abstracts, EvidenceOS re-orders them with the same code as the site, and nDCG@10 is the primary metric. ${open.claims.evaluated} claims with evidence are evaluated (${open.claims.excludedOverlap} excluded because the same claim text appears in the SciFact train or dev split). Unjudged abstracts count as not relevant.`),
    render(openTable(open.all)),
    para(`Against BM25 alone (${open.all.queries} claims, two-sided paired randomization test): ${one('nDCG@10', open.all.significance.ndcg10)}; ${one('MRR', open.all.significance.mrr)}; ${one('Recall@10', open.all.significance.recall10)}. Counting only the expert-cited evidence (${open.citationOnly.queries} claims): ${one('nDCG@10', open.citationOnly.significance.ndcg10)}; ${one('Recall@10', open.citationOnly.significance.recall10)}. Gold abstracts in the BM25 candidate list: ${open.goldInPool} of ${open.goldTotal}; the rest cannot be found by any re-ordering. Mean ranking time: ${open.meanMs.toFixed(1)} ms per claim.`),
    h('Everyday health claims: HealthVer (held out)'),
    para(`HealthVer (Sarrouti et al., 2021; CC BY 4.0) pairs real-world COVID-19 health claims, collected from web search results, with evidence passages from research papers, each labelled by annotators as supporting, refuting or neutral. It is independent of SciFact, and nothing in EvidenceOS was tuned on it. Only the ${hv.pairs.toLocaleString('en')} pairs of the test split (${hv.claims} claims) are used, with the protocol fixed before the single run: EvidenceOS reads each passage as it would read an abstract on the site. This measures finding cues on given passages only; HealthVer has no search corpus, so it says nothing about retrieval or ranking. Intervals are 95% bootstrap intervals that resample whole claims.`),
    render(hvTable(hv)),
    para(`EvidenceOS gave an agree/disagree label to only ${Math.round(hv.evidenceos.coverage * hv.pairs)} of ${hv.pairs.toLocaleString('en')} pairs, so on everyday claims of this kind its finding cues are almost always "unclear", and the "correct when labelled" figure rests on too few labels to mean anything. ${hv.claimsWithDirection} of the ${hv.claims} claims contain a direction word EvidenceOS recognises; many HealthVer claims are statements such as "masks are better than…" or "there is no evidence that…", which the rules do not read. The keyword baseline labels more pairs (${p(hv.keywordBaseline.coverage)}) but makes ${hv.keywordBaseline.signErrors} sign errors, against ${hv.evidenceos.signErrors} for EvidenceOS. The practical reading: the site's agree/disagree cues are rare and should not be relied on; the records and quoted sentences are what it offers.`),
    h('What each number measures'),
    para('Retrieval and ranking: SciFact Task B and SciFact-Open (nDCG@10, MRR, Recall@k). Finding detection and stance on a known-relevant abstract or passage: SciFact Task A and HealthVer (coverage, correctness when labelled, sign errors). Source quality (retraction, concern and correction notices; preprint and journal labels): not benchmarked; covered by unit and browser tests against recorded replies, and checked live against known retracted papers. These are separate measurements and are never combined into one accuracy figure.'),
    h('What was not measured'),
    para('Live retrieval from OpenAlex, Europe PMC and Semantic Scholar (their search is not reproducible over time); duplicate merging across providers (no public labelled set; covered by unit tests only); non-English text; the optional AI reading. There is no human evaluation of EvidenceOS output yet: the annotation tools in eval/annotate (blinded labelling page, Cohen and Fleiss agreement) are ready, but no labels have been collected, and none have been made up.'),
  ].join('\n\n');
}

const htmlBlock = sections(
  (t) => html(t),
  (s) => `    <p>${esc(s)}</p>`,
  (s) => `    <h2>${esc(s)}</h2>`,
);
const mdBlock = sections(md, (s) => s, (s) => `## ${s}`);

function replaceBetween(file: string, block: string): void {
  const url = new URL(file, ROOT);
  const s = readFileSync(url, 'utf8');
  const a = s.indexOf('<!-- EVAL:START -->');
  const b = s.indexOf('<!-- EVAL:END -->');
  if (a < 0 || b < a) throw new Error(`${file}: EVAL markers missing`);
  writeFileSync(url, `${s.slice(0, a)}<!-- EVAL:START -->\n${block}\n${s.slice(b)}`);
}
replaceBetween('web/evaluation.html', htmlBlock);
replaceBetween('docs/EVALUATION.md', mdBlock);
console.log(`Published SciFact, SciFact-Open and HealthVer results from commit ${dev.meta.commit} (methodology ${dev.meta.methodology}).`);

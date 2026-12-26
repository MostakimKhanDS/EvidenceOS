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
const EVAL_CODE = ['src', 'eval/scifact.ts', 'eval/scifact-open.ts', 'eval/healthver.ts', 'eval/baselines.ts', 'eval/csv.ts', 'eval/metrics.ts', 'eval/retrieval/run.ts', 'eval/retrieval/build-set.ts'];
try {
  execFileSync('git', ['diff', '--quiet', dev.meta.commit, 'HEAD', '--', ...EVAL_CODE], { cwd: ROOT });
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--', ...EVAL_CODE], { cwd: ROOT });
} catch {
  throw new Error(`code under ${EVAL_CODE.join(', ')} changed since the evaluated commit ${dev.meta.commit}: re-run the evaluations, then publish`);
}

type Confusion = Record<Label, Record<Label, number>>;
type Counts = [given: number, correct: number, wrongWay: number, fromNone: number, missed: number];
const previous = JSON.parse(readFileSync(new URL('eval/previous-rules.json', ROOT), 'utf8')) as Record<'rules-v1' | 'rules-v2', Record<'dev' | 'train' | 'healthver', Counts>>;
interface Search { set: string; claims: number; targets: number; targetsRetrieved: number; meta: { commit: string; dirty: boolean }; systems: Record<'previous' | 'current' | 'bm25', { targetsInTop10: number; targetsInTop20: number; claimsWithNoRecords: number; meanReviews: number }>; currentVsPrevious: { gained: number; lost: number; p: number }; currentVsBm25: { gained: number; lost: number; p: number } }
const search = (set: string) => JSON.parse(readFileSync(new URL(`eval/results/retrieval-${set}.json`, ROOT), 'utf8')) as Search;
const [revDev, sciTrain, revTest, health] = ['reviews-dev', 'scifact-train', 'reviews-test', 'health-references'].map(search);
const shownRecords = (JSON.parse(readFileSync(new URL('eval/health-claims/system-readings.json', ROOT), 'utf8')) as { shown: { records: number; agree: number; disagree: number } }).shown;
const readings = Object.values((JSON.parse(readFileSync(new URL('eval/health-claims/system-readings.json', ROOT), 'utf8')) as { readings: Record<string, { stance: string }> }).readings);
const given = readings.filter((r) => r.stance !== 'unclear').length;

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
/** False positives (a label where the experts give another, or none) apart from false negatives (expert label missed). */
function errorTable(rows: Array<[string, Counts]>): Table {
  return {
    head: ['Test and rules', 'Labels given', 'Correct', 'False positive: wrong direction', 'False positive: experts say not enough info', 'False negative: expert label missed'],
    rows: rows.map(([name, c]) => [name, ...c.map(String)]),
  };
}
function counts(c: Confusion): Counts {
  const [S, C, N] = ['SUPPORT', 'CONTRADICT', 'NOINFO'] as const;
  const [right, wrongWay, fromNone] = [c[S][S] + c[C][C], c[S][C] + c[C][S], c[N][S] + c[N][C]];
  return [right + wrongWay + fromNone, right, wrongWay, fromNone, c[S][N] + c[C][N]];
}
function searchTable(rows: Array<[string, Search]>): Table {
  return {
    head: ['Test', 'Claims', 'Known papers', 'Shown by 1.1.0', 'Shown now', 'Same records in BM25 order', 'Found but not shown', 'Not found'],
    rows: rows.map(([name, x]) => [name, x.claims, x.targets, x.systems.previous.targetsInTop20, x.systems.current.targetsInTop20, x.systems.bm25.targetsInTop20, x.targetsRetrieved - x.systems.current.targetsInTop20, x.targets - x.targetsRetrieved].map(String)),
  };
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
  const pv = (x: number) => (x < 0.001 ? 'p < 0.001' : `p = ${x.toFixed(3)}`);
  return [
    h('Status'),
    para(`EvidenceOS ${APP_VERSION}. Methodology ${dev.meta.methodology} (the methodology version changes only when ranking, matching or signals change), finding rules ${dev.meta.findingsMethod}. Runs made at code commit ${dev.meta.commit} on ${dev.meta.date}; the code that affects these numbers is unchanged in the release. Benchmark: SciFact (Wadden et al., 2020), expert-written scientific claims checked against research abstracts. Rules were adjusted using the train split only; the dev split was set aside for testing, but it is no longer a clean test of the finding rules: one error seen there in an earlier release is of a type the rules now handle (see the comparison below). The SciFact test split has no public labels; its claims are used only through SciFact-Open (below), as a ranking test that nothing was tuned on.`),
    para(`Headline (dev split): EvidenceOS gave an agree/disagree label to ${labelled} of ${a.n} claim–abstract pairs (${p(a.coverage)}), and ${correct} of those ${labelled} matched the expert label. It left the rest "unclear". The rules are built to stay silent rather than guess, so they rarely label anything on this benchmark; a simple keyword baseline labels far more pairs but is wrong much more often (${dev.taskA.keywordBaseline.signErrors} sign errors against ${a.signErrors}). The very small number of labels means the "correct when labelled" figure is uncertain.`),
    h('Who produced which numbers'),
    render({ head: ['Kind', 'What', 'Status'], rows: [
      ['Labels by human experts', 'SciFact, SciFact-Open and HealthVer (made by the datasets\' authors)', 'Used to score EvidenceOS below'],
      ['Labels by people for this project', 'Everyday health claims', `None yet (0 of ${readings.length})`],
      ['Automatic predictions', 'EvidenceOS\'s agree, disagree and unclear labels', 'Never used as the truth'],
      ['Automatic matching', 'Live search: known papers found by identifier or title', 'Reproducible from stored replies'],
      ['Not verified', 'Accuracy on everyday claims; the optional AI reading', 'Unknown'],
    ] }),
    h('Task A: reading findings from an abstract'),
    para('For each SciFact claim and each abstract the annotators judged, EvidenceOS reads the abstract as it would on the site. "Unclear" is scored as SciFact\'s "not enough info". A sign error is "agrees" where the experts say "contradicts", or the reverse: the most harmful mistake.'),
    h('Dev split (test split; seen in earlier releases)'),
    render(classTable(dev)),
    render(confusion(dev.taskA.evidenceos)),
    h('Finding rules: previous version against current'),
    para('False positives and false negatives are counted separately, because they are different harms: a wrong label misleads, a missed one only leaves you to read the abstract. The numbers of labels are very small, so the differences between versions may be chance.'),
    para('Important: the wrong-direction labels that rules-v1 gave on dev (1) and HealthVer (2) had been seen in earlier runs, and the rules have handled that type of sentence since rules-v2 ("evidence … was lacking", "there is no evidence that"). So the drop to zero wrong directions on these two sets is expected and is not evidence of better accuracy on new text. A fair test of these rules needs data nobody has looked at, which is what the human labelling is for.'),
    render(errorTable([
      ...(['dev', 'healthver', 'train'] as const).flatMap((k): Array<[string, Counts]> => {
        const name = { dev: 'SciFact dev', healthver: 'HealthVer', train: 'SciFact train (development)' }[k];
        const now = { dev: dev.taskA.evidenceos, healthver: hv.evidenceos, train: train.taskA.evidenceos }[k].confusion;
        return [[`${name}, rules-v1`, previous['rules-v1'][k]], [`${name}, rules-v2`, previous['rules-v2'][k]], [`${name}, ${dev.meta.findingsMethod}`, counts(now)]];
      }),
    ])),
    h('Train split (used for development)'),
    render(classTable(train)),
    para(`Only ${p(dev.taskA.claimsWithDirection / dev.taskA.claims)} of dev claims contain a direction word EvidenceOS recognises (such as "reduces" or "increases"). SciFact claims are mostly about molecular and cell biology ("X regulates Y"), unlike the everyday health claims EvidenceOS is designed for, so these numbers say little about how often it helps on such claims; everyday claims are covered below.`),
    h('Task B: ranking'),
    para(`For each of the ${rb.queries} dev claims with evidence, a standard BM25 search takes the top ${dev.meta.pool} of the 5,183 SciFact abstracts, standing in for the research databases' own search. EvidenceOS then re-orders that same list (at most 20 shown, as on the site). Recall@k is the share of the experts' evidence abstracts found in the first k results.`),
    render(rankTable(dev)),
    para(rankingVerdict(dev, 'dev')),
    h('Train split ranking'),
    render(rankTable(train)),
    para(rankingVerdict(train, 'train')),
    h('Second held-out check: SciFact-Open'),
    para(`SciFact-Open (Wadden et al., 2022) re-uses the claims of the SciFact test split, which was never used for development, so it is a second held-out test from the same claim set rather than an independent benchmark. It searches them against ${open.meta.corpusSize.toLocaleString('en')} research abstracts, with evidence judged by experts (from citations) and by pooling the top results of several retrieval models. This is a larger, harder search than the 5,183-abstract SciFact corpus. The protocol was fixed before the first run, no run was used to change anything, and it is repeated for each release: BM25 takes the top ${open.meta.pool} abstracts, EvidenceOS re-orders them with the same code as the site, and nDCG@10 is the primary metric. ${open.claims.evaluated} claims with evidence are evaluated (${open.claims.excludedOverlap} excluded because the same claim text appears in the SciFact train or dev split). Unjudged abstracts count as not relevant.`),
    render(openTable(open.all)),
    para(`Against BM25 alone (${open.all.queries} claims, two-sided paired randomization test): ${one('nDCG@10', open.all.significance.ndcg10)}; ${one('MRR', open.all.significance.mrr)}; ${one('Recall@10', open.all.significance.recall10)}. Counting only the expert-cited evidence (${open.citationOnly.queries} claims): ${one('nDCG@10', open.citationOnly.significance.ndcg10)}; ${one('Recall@10', open.citationOnly.significance.recall10)}. Gold abstracts in the BM25 candidate list: ${open.goldInPool} of ${open.goldTotal}; the rest cannot be found by any re-ordering. Mean ranking time: ${open.meanMs.toFixed(1)} ms per claim.`),
    h('Everyday health claims: HealthVer test split'),
    para(`HealthVer (Sarrouti et al., 2021; CC BY 4.0) pairs real-world COVID-19 health claims, collected from web search results, with evidence passages from research papers, each labelled by annotators as supporting, refuting or neutral. It is independent of SciFact. No rule was fitted to its numbers, but two of its errors had been seen before the rules were last changed (see the comparison above). Only the ${hv.pairs.toLocaleString('en')} pairs of the test split (${hv.claims} claims) are used, with the protocol fixed before the first run and repeated for each release: EvidenceOS reads each passage as it would read an abstract on the site. This measures finding cues on given passages only; HealthVer has no search corpus, so it says nothing about retrieval or ranking. Intervals are 95% bootstrap intervals that resample whole claims.`),
    render(hvTable(hv)),
    para(`EvidenceOS gave an agree/disagree label to only ${Math.round(hv.evidenceos.coverage * hv.pairs)} of ${hv.pairs.toLocaleString('en')} pairs, so on everyday claims of this kind its finding cues are almost always "unclear", and the "correct when labelled" figure rests on too few labels to mean anything. ${hv.claimsWithDirection} of the ${hv.claims} claims contain a direction word EvidenceOS recognises; many HealthVer claims are statements such as "masks are better than…" or "there is no evidence that…", which the rules do not read. The keyword baseline labels more pairs (${p(hv.keywordBaseline.coverage)}) but makes ${hv.keywordBaseline.signErrors} sign errors, against ${hv.evidenceos.signErrors} for EvidenceOS. The practical reading: do not rely on the agree/disagree cues; the records and quoted sentences are what the site offers.`),
    h('Live search: are known papers found?'),
    para('The tests above give EvidenceOS a fixed list of abstracts. This one asks the live question: when someone types a claim, does a paper known to be about it appear among the 20 records shown? It uses Europe PMC only, because its replies can be collected without using up a small daily quota; OpenAlex and Semantic Scholar were not measured. Replies are stored, so every system sees the same ones.'),
    para(`What went wrong before: of the 100 references of the everyday claims, version 1.1.0 showed ${health.systems.previous.targetsInTop20} from Europe PMC. Every missing one was lost at the search step, none by our ordering or by merging duplicates. The query demanded every word of the claim ("cutting", "long term"), and Europe PMC's own order put many well-known reviews below 200th place while we read only the first 15. The search now also asks for reviews and meta-analyses separately, and drops part of the claim when too little is found.`),
    render(searchTable([['Known reviews, held-out half', revTest], ['References of the everyday claims', health], ['Known reviews, development half', revDev], ['SciFact train papers (development)', sciTrain]])),
    para(`On the held-out half, ${revTest.currentVsPrevious.gained} more claims show their review and ${revTest.currentVsPrevious.lost} fewer (exact sign test, ${pv(revTest.currentVsPrevious.p)}). On the everyday claims, ${health.currentVsPrevious.gained} more claims show at least one reference and ${health.currentVsPrevious.lost} fewer (${pv(health.currentVsPrevious.p)}). The held-out half was run once when the search was final (92 shown) and again after the lost-text defect below was fixed (90 shown); the search itself did not change in between. The SciFact papers are mostly single studies; they are there to check that reviews do not push such papers out.`),
    para(`Limits. The known reviews were picked by a fixed rule from Europe PMC, and their claims are made from the review titles, so they are easier than claims in everyday words. The everyday references are the realistic test, and about three in four are still missing. Their failures were studied before the change, so that row is not held out. The gain comes from finding more, not from ordering better: BM25 orders the same records equally well (held-out half: ${revTest.currentVsBm25.gained} claims better, ${revTest.currentVsBm25.lost} worse, ${pv(revTest.currentVsBm25.p)}). Many other papers about a claim may be just as useful as the listed ones, so a missing reference does not mean the results are bad.`),
    h('Everyday health claims: waiting for human labels'),
    para(`Fifty everyday health claims were written for this project, each with a reason for including it and two published references checked against PubMed records. ${readings.length} claim–paper pairs are ready for people to label on the Contribute page. No human labels exist yet, so EvidenceOS's accuracy on these claims is unknown. Of the ${shownRecords.records} records it shows for the 50 claims, its rules label ${shownRecords.agree} as agreeing and ${shownRecords.disagree} as disagreeing (${p((shownRecords.agree + shownRecords.disagree) / shownRecords.records)}). ${given} of the ${readings.length} pairs have such a label: more than their share, on purpose, because the main question is how often those labels are right.`),
    para('How the rules were last changed: the project\'s automated assistant read the 28 labels that rules-v2 gave on the previous set of 200 pairs. In its reading about 12 were wrong, one of them reversed ("adults who did not floss had more caries" was read as evidence against flossing). That is not a human evaluation. Each type of mistake became a rule and a test, and the rules now stay silent in those cases. The pairs were then replaced with new ones whose readings nobody has looked at. One known mistake remains: a study of light therapy given through glasses is read as being about blue light glasses.'),
    para('A defect was found on the way: up to version 1.1.0, text between a "less than" sign and the next formatting mark was deleted from Europe PMC abstracts, for example after "p < 0.05". This affected 18% of 22,016 abstracts, and could remove results from what was shown, quoted and read. It is fixed. The SciFact and HealthVer figures were not affected, because those texts have no formatting marks.'),
    h('What each number measures'),
    para('Retrieval and ranking: SciFact Task B and SciFact-Open (nDCG@10, MRR, Recall@k). Live search: known papers among the 20 records shown. Finding detection and stance on a known-relevant abstract or passage: SciFact Task A and HealthVer (coverage, correctness when labelled, sign errors). Source quality (retraction, concern and correction notices; preprint and journal labels): not benchmarked; covered by unit and browser tests against recorded replies, and checked live against known retracted papers. These are separate measurements and are never combined into one accuracy figure.'),
    h('What was not measured'),
    para('Live search in OpenAlex and Semantic Scholar; duplicate merging across providers (no public labelled set; covered by unit tests only); non-English text; the optional AI reading, which has been tested only against a fake provider. There is no human evaluation of EvidenceOS output yet: the Contribute page and the agreement tools (Cohen and Fleiss kappa, disagreement list) are ready, but no labels have been collected, and none have been made up.'),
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
for (const x of [revDev, sciTrain, revTest, health]) if (x.meta.commit !== dev.meta.commit || x.meta.dirty) throw new Error(`live search results for ${x.set} are not from commit ${dev.meta.commit}`);
replaceBetween('web/evaluation.html', htmlBlock);
replaceBetween('docs/EVALUATION.md', mdBlock);
console.log(`Published SciFact, SciFact-Open and HealthVer results from commit ${dev.meta.commit} (methodology ${dev.meta.methodology}).`);

// @ts-check
import { extLink, h } from './dom.js';
import { exportFileName, findingLabel, toMarkdown } from './export.js';
import { assessItem, forgetAiSettings, loadAiSettings, saveAiSettings } from './llm.js';
import { PROVIDERS } from './llm-core.js';
import { challengeHeaders, challengeRequired, clearPass, isChallengeError, loadChallengeConfig, storePass } from './challenge.js';

const REPO_URL = 'https://github.com/MostakimKhanDS/EvidenceOS';

/** The static build (GitHub Pages) has no server: checks run in the browser. */
const STATIC_MODE = document.documentElement.dataset.mode === 'static';
/** Kept in a variable so the type checker does not resolve a file that only exists in the built site. */
const BROWSER_MODULE = './lib/client/browser.js';

/** @typedef {import('../src/core/types.ts').CheckResult} CheckResult */
/** @typedef {{provider: string, model: string, apiKey: string, remember: boolean}} AiSettings */

const HISTORY_KEY = 'evidenceos.history';
const HISTORY_ON_KEY = 'evidenceos.history.enabled';
const MAX_HISTORY = 20;
const AI_TOP_N = 5;

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {CheckResult | null} */ let current = null;
/** @type {AbortController | null} */ let aiAbort = null;
/** @type {Map<string, any>} */ const assessments = new Map();
let checkSeq = 0;
/** @type {'all' | 'supports' | 'contradicts' | 'unclear'} */ let stanceFilter = 'all';

/** @type {Record<string, string>} */
const SOURCE_NAMES = {
  openalex: 'OpenAlex',
  europepmc: 'Europe PMC',
  semanticscholar: 'Semantic Scholar',
  wikipedia: 'Wikipedia',
  factcheck: 'Google Fact Check Tools',
  crossref: 'Crossref',
};

/** @param {string} text */
function setStatus(text, isError = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

// ---------- history (opt-in, local only) ----------

function historyEnabled() {
  return localStorage.getItem(HISTORY_ON_KEY) === '1';
}

function readHistory() {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x?.claim === 'string').slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

/** @param {string} claim */
function addHistory(claim) {
  if (!historyEnabled()) return;
  const items = readHistory().filter((x) => x.claim !== claim);
  items.unshift({ claim, at: new Date().toISOString() });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY)));
  renderHistory();
}

function renderHistory() {
  const list = $('history-list');
  list.replaceChildren(
    ...readHistory().map((x) =>
      h('li', {}, h('button', { type: 'button', class: 'chip', onclick: () => startCheck(x.claim) }, x.claim)),
    ),
  );
}

// ---------- rendering ----------

/** @type {Record<string, string>} */
const DIRECTION_TEXT = {
  decrease: 'a decrease',
  increase: 'an increase',
  benefit: 'a benefit',
  association: 'an association',
  'no-effect': 'no effect',
};

/** @type {Record<string, string>} */
const ROLE_TEXT = { exposure: 'Exposure', outcome: 'Outcome', topic: 'Topic', population: 'Population', modifier: 'Detail' };

/** Shows how the claim was read, so the user can spot a misreading. @param {CheckResult} r */
function renderClaimReading(r) {
  const a = r.claimAnalysis;
  if (!a) return null;
  const roles = ['exposure', 'outcome', 'topic', 'population', 'modifier']
    .map((role) => ({ role, items: a.concepts.filter((c) => c.role === role) }))
    .filter((g) => g.items.length);
  return h(
    'details',
    { class: 'claim-reading' },
    h('summary', {}, 'How EvidenceOS read this claim'),
    h(
      'p',
      { class: 'small' },
      a.direction
        ? `The claim states ${DIRECTION_TEXT[a.direction] ?? a.direction} (from “${a.predicate}”). Finding sentences are compared with that direction.`
        : 'No direction word (such as “reduces” or “causes”) was recognised, so records are matched by topic only and no finding cues are read.',
    ),
    h(
      'ul',
      { class: 'small' },
      roles.map((g) =>
        h(
          'li',
          {},
          h('strong', {}, `${ROLE_TEXT[g.role]}: `),
          g.items.map((c) => (c.synonyms.length ? `${c.label} (also matched: ${c.synonyms.join(', ')})` : c.label)).join('; '),
        ),
      ),
      a.ignored.length ? h('li', {}, h('strong', {}, 'Ignored as too generic: '), a.ignored.join(', ')) : null,
    ),
  );
}

/** @param {CheckResult} r */
function renderOverview(r) {
  const o = r.overview;
  const years = o.oldestYear ? (o.oldestYear === o.newestYear ? String(o.oldestYear) : `${o.oldestYear}–${o.newestYear}`) : '—';
  const stat = (/** @type {string | number} */ n, /** @type {string} */ label) => h('div', { class: 'stat' }, h('b', {}, String(n)), h('span', { class: 'muted small' }, label));
  const f = o.findings;
  $('overview').replaceChildren(
    h('h2', { id: 'overview-h' }, 'Evidence overview'),
    h('p', { class: 'muted small' }, 'Claim: ', h('q', {}, r.claim)),
    h(
      'div',
      { class: 'stats' },
      stat(o.total, 'relevant records'),
      stat(o.synthesis, 'reviews / meta-analyses'),
      stat(o.trials, 'clinical trials'),
      stat(o.preprints, 'preprints'),
      stat(o.retracted, 'retracted'),
      stat(years, 'publication years'),
      f ? stat(f.supports, 'finding cues: agree') : null,
      f ? stat(f.contradicts, 'finding cues: disagree') : null,
    ),
    h(
      'div',
      { class: 'toolbar export' },
      h('button', { type: 'button', class: 'secondary', onclick: copyLink }, 'Copy link'),
      h('button', { type: 'button', class: 'secondary', id: 'export-md', onclick: () => downloadMarkdown(r) }, 'Download as Markdown'),
      h('button', { type: 'button', class: 'secondary', onclick: () => print() }, 'Print or save as PDF'),
    ),
    h('ul', { class: 'notes' }, o.notes.map((n) => h('li', {}, n))),
    ...[renderClaimReading(r)].filter((x) => x !== null),
  );
}

/** @param {CheckResult} r */
function renderFactChecks(r) {
  const el = $('factchecks');
  if (!r.factChecks.length) {
    el.replaceChildren();
    return;
  }
  el.replaceChildren(
    h('h2', { id: 'factchecks-h' }, 'Published fact-checks'),
    h(
      'ul',
      { class: 'evidence-list' },
      r.factChecks.map((f) =>
        h(
          'li',
          { class: 'ev' },
          h('h3', {}, extLink(f.url, f.claimText)),
          h('p', { class: 'meta' }, [f.publisher, f.claimant ? `claim by ${f.claimant}` : null, f.reviewDate?.slice(0, 10)].filter(Boolean).join(' · ')),
          f.rating ? h('p', {}, 'Rating: ', h('strong', {}, f.rating)) : null,
        ),
      ),
    ),
  );
}

/** @param {string} id */
function renderAssessment(id) {
  const a = assessments.get(id);
  if (!a) return null;
  if (a.pending) return h('div', { class: 'assessment muted' }, 'AI analysis running…');
  if (a.error) return h('div', { class: 'assessment muted' }, `AI analysis failed: ${a.error}`);
  if (!a.ok) return h('div', { class: 'assessment muted' }, `AI analysis unusable: ${a.reason}`);
  const label = a.stance === 'unverified' ? `unverified (model said "${a.claimedStance}")` : a.stance;
  return h(
    'div',
    { class: 'assessment' },
    h('strong', {}, `AI reading of this abstract: ${label}`),
    a.verified ? h('span', { class: 'muted small' }, ' · quote verified in abstract (the wording, not the interpretation)') : null,
    a.quote ? h('blockquote', {}, `“${a.quote}”`) : null,
    a.rationale ? h('div', { class: 'muted small' }, 'AI explanation, not checked: ', a.rationale) : null,
    a.note ? h('div', { class: 'muted small' }, a.note) : null,
  );
}

/** @type {Record<string, string>} */
const TIER_TEXT = { strong: 'Strong topical match', partial: 'Partial topical match', weak: 'Weak topical match' };

/** @type {Record<string, string>} */
const DESIGN_TEXT = {
  'meta-analysis': 'Meta-analysis',
  'systematic-review': 'Systematic review',
  rct: 'Randomised controlled trial',
  'clinical-trial': 'Clinical trial',
  review: 'Review article',
  'case-report': 'Case report',
  observational: 'Observational study',
  'animal-or-lab': 'Animal or laboratory study',
  'primary-study': 'Primary study',
  unknown: 'Not reported',
};

/** @type {Record<string, string>} */
const BASIS_TEXT = {
  'publication-type': 'from publication-type metadata',
  'title-keywords': 'guessed from title words; may be wrong',
  'abstract-keywords': 'guessed from abstract words; may be wrong',
  none: '',
};

/** @param {CheckResult['evidence'][number]} e */
function renderMatch(e) {
  const m = e.match;
  if (!m) return null;
  return h(
    'details',
    { class: `why tier-${m.tier}` },
    h('summary', {}, h('span', { class: 'tier' }, TIER_TEXT[m.tier] ?? m.tier), h('span', { class: 'muted small' }, ' · why this record?')),
    h('ul', { class: 'small' }, m.reasons.map((x) => h('li', {}, x))),
    h('p', { class: 'muted small' }, 'Matching is by words and listed synonyms, not by meaning. It shows what a record is about, not whether it is right.'),
  );
}

/** @param {CheckResult['evidence'][number]} e */
function renderFinding(e) {
  const f = e.finding;
  if (!f) return null;
  const label = findingLabel(f);
  const from = f.sentenceFrom === 'title' ? 'the title' : 'the abstract';
  return h(
    'div',
    { class: `finding stance-${f.stance}` },
    h('strong', {}, label),
    f.hedged && f.stance !== 'unclear' ? h('span', { class: 'muted small' }, ' · tentatively worded') : null,
    f.sentence ? h('blockquote', {}, `“${f.sentence}”`) : null,
    f.sentence ? h('div', { class: 'muted small' }, `Quoted from ${from}${f.source ? ` as supplied by ${SOURCE_NAMES[f.source] ?? f.source}` : ''}.`) : null,
    h('details', { class: 'reasons' }, h('summary', {}, 'Why this label?'), h('ul', { class: 'small' }, f.reasons.map((x) => h('li', {}, x)))),
  );
}

/** @param {CheckResult['evidence'][number]} e */
function renderFacts(e) {
  const facts = e.facts;
  if (!facts) return null;
  /** @type {Array<[string, any]>} */
  const rows = [
    ['Year', facts.year],
    ['Study type', `${DESIGN_TEXT[e.design] ?? e.design}${BASIS_TEXT[e.designBasis] ? ` (${BASIS_TEXT[e.designBasis]})` : ''}`],
    ['Publication', facts.publication],
    ['Open access', facts.openAccess],
    ['Retraction', facts.retraction],
  ];
  const ids = [
    e.doi ? extLink(e.url, `DOI ${e.doi}`) : null,
    e.pmid && /^\d+$/.test(e.pmid) ? extLink(`https://pubmed.ncbi.nlm.nih.gov/${e.pmid}/`, `PMID ${e.pmid}`) : null,
    e.pmcid && /^PMC\d+$/.test(e.pmcid) ? extLink(`https://pmc.ncbi.nlm.nih.gov/articles/${e.pmcid}/`, e.pmcid) : null,
  ].filter(Boolean);
  rows.push(['Identifiers', ids.length ? ids.flatMap((x, i) => (i ? [' · ', x] : [x])) : 'No DOI or PubMed ID reported']);
  const recs = e.sourceRecords ?? [];
  if (recs.length) {
    rows.push(['Found in', recs.flatMap((rec, i) => [i ? ' · ' : null, rec.url ? extLink(rec.url, SOURCE_NAMES[rec.source] ?? rec.source) : SOURCE_NAMES[rec.source] ?? rec.source])]);
  }
  for (const c of e.conflicts ?? []) {
    rows.push(['Sources disagree', `${c.field}: ${c.values.map((v) => `${v.value} (${SOURCE_NAMES[v.source] ?? v.source})`).join(' vs ')}. ${c.resolution}`]);
  }
  for (const sim of e.similar ?? []) {
    rows.push(['Same title, kept separate', `“${sim.title}”: ${sim.reason}`]);
  }
  return h(
    'details',
    { class: 'facts' },
    h('summary', {}, 'Record details and sources'),
    h('dl', {}, rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
  );
}

/** @param {CheckResult} r */
function renderEvidence(r) {
  const el = $('evidence');
  if (!r.evidence.length) {
    el.replaceChildren(h('h2', { id: 'evidence-h' }, 'Research records'), h('p', { class: 'muted' }, 'No relevant records found.'),
      h(
        'div',
        { class: 'card' },
        h('p', {}, 'This does not mean the claim is false. You could try:'),
        h('ul', {}, h('li', {}, 'a shorter claim with one cause and one effect, such as “Coffee reduces liver cancer”'), h('li', {}, 'the medical name of a condition or medicine'), h('li', {}, 'checking the spelling'), h('li', {}, 'trying again later, if a source below is marked unavailable')),
      ),
    );
    return;
  }
  /** @param {CheckResult['evidence'][number]} e */
  const item = (e) =>
    h(
      'li',
      { class: e.isRetracted ? 'ev retracted' : 'ev' },
      h('h3', {}, extLink(e.url, e.title)),
      e.match?.meetsMinimum === false
        ? h('p', { class: 'related-note small' }, h('strong', {}, 'Possibly related only: '), 'it misses the exposure, the outcome or most key concepts of the claim.')
        : null,
      h(
        'p',
        { class: 'meta' },
        [e.authors.slice(0, 3).join(', ') + (e.authors.length > 3 ? ' et al.' : ''), e.venue, e.year ?? 'year unknown'].filter(Boolean).join(' · '),
      ),
      h(
        'ul',
        { class: 'badges', 'aria-label': 'Quality signals' },
        e.signals.map((s) => h('li', { class: `badge tone-${s.tone}`, title: `${s.detail} (${s.basis})` }, s.label)),
      ),
      renderMatch(e),
      renderFinding(e),
      e.abstract ? h('details', { class: 'abstract' }, h('summary', {}, 'Abstract'), h('p', {}, e.abstract)) : null,
      renderFacts(e),
      renderAssessment(e.id),
    );
  // One list in ranked order: "possibly related" records keep their place and are labelled.
  const shown = r.evidence.filter((e) => stanceFilter === 'all' || (e.finding?.stance ?? 'unclear') === stanceFilter);
  const count = (/** @type {string} */ s) => r.evidence.filter((e) => (e.finding?.stance ?? 'unclear') === s).length;
  /** @type {Array<[typeof stanceFilter, string, number]>} */
  const filters = [['all', 'All', r.evidence.length], ['supports', 'Appears to agree', count('supports')], ['contradicts', 'Appears to disagree', count('contradicts')], ['unclear', 'Unclear or no finding', count('unclear')]];
  const bar = h(
    'div',
    { class: 'filters', role: 'group', 'aria-label': 'Filter records by finding' },
    filters.map(([key, label, n]) =>
      h('button', { type: 'button', class: 'chip', id: `filter-${key}`, 'aria-pressed': String(stanceFilter === key), disabled: n === 0, onclick: () => { stanceFilter = key; renderEvidence(r); $(`filter-${key}`).focus(); setStatus(`Showing ${n} of ${r.evidence.length} records.`); } }, `${label} (${n})`),
    ),
  );
  el.replaceChildren(
    h('h2', { id: 'evidence-h' }, `Research records (${r.evidence.length})`),
    h('p', { class: 'muted small' }, 'Labels are an automatic keyword reading of single sentences, not a judgement of the study. Always read the quoted sentence.'),
    bar,
    h('ol', { class: 'evidence-list' }, shown.map(item)),
  );
}

/** @param {CheckResult} r */
function renderContext(r) {
  const el = $('context');
  if (!r.context.length) {
    el.replaceChildren();
    return;
  }
  el.replaceChildren(
    h('h2', { id: 'context-h' }, 'Background (not evidence)'),
    ...r.context.map((c) => h('div', { class: 'card' }, h('h3', {}, extLink(c.url, c.title)), h('p', { class: 'small' }, c.extract), h('p', { class: 'muted small' }, 'From Wikipedia. Background only, not evidence.'))),
  );
}

/** @param {CheckResult} r */
function feedbackUrl(r) {
  const u = new URL(`${REPO_URL}/issues/new`);
  u.searchParams.set('template', 'result-feedback.yml');
  u.searchParams.set('claim', r.claim);
  u.searchParams.set('version', `methodology ${r.methodologyVersion}, ${STATIC_MODE ? 'public site' : 'server'}`);
  return u.toString();
}

/**
 * @param {CheckResult} r
 * @param {boolean} cached
 */
function renderSources(r, cached) {
  const parts = r.sources.map((s) => {
    const name = SOURCE_NAMES[s.source] ?? s.source;
    if (s.skipped) return `${name}: skipped (${s.skipped})`;
    if (s.source === 'crossref') {
      if (!s.ok) return `Crossref retraction check: unavailable (${s.error ?? 'error'})`;
      const n = r.evidence.filter((e) => (e.editorialNotices ?? []).length > 0).length;
      return `Crossref retraction check: ${s.count} DOIs checked, ${n} with notices, in ${s.ms} ms`;
    }
    if (!s.ok) return `${name}: unavailable (${s.error ?? 'error'})`;
    return `${name}: ${s.count} results in ${s.ms} ms${s.note ? ` (${s.note})` : ''}`;
  });
  $('sources').replaceChildren(
    h('p', {}, 'Sources searched: ', parts.join(' · ')),
    h('p', {}, `Search query: “${r.query}” · Methodology ${r.methodologyVersion} · ${cached ? 'cached result from ' : 'generated '}${new Date(r.generatedAt).toLocaleString()}`),
    h('p', { class: 'feedback' }, extLink(feedbackUrl(r), 'Report a problem with these results'), ' (opens a public GitHub issue; your claim is filled in and you can remove it)'),
  );
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    setStatus('Link copied. Anyone with it can see the claim and re-run the check.');
  } catch {
    setStatus('Copying is blocked in this browser. Copy the address from the address bar instead.', true);
  }
}

/** Saves the result as a Markdown file, built locally (nothing is uploaded). @param {CheckResult} r */
function downloadMarkdown(r) {
  const md = toMarkdown(r, { pageUrl: location.href, sourceNames: SOURCE_NAMES });
  const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
  // Built by hand: h() only allows http(s) links, and this is a local blob: URL we just created.
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(r.claim);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderAiPanel() {
  const s = loadAiSettings();
  const providerSel = h(
    'select',
    { id: 'ai-provider' },
    Object.entries(PROVIDERS).map(([k, p]) => {
      const o = h('option', { value: k }, p.label);
      if (k === s.provider) /** @type {HTMLOptionElement} */ (o).selected = true;
      return o;
    }),
  );
  const model = /** @type {HTMLInputElement} */ (h('input', { id: 'ai-model', type: 'text', value: s.model, autocomplete: 'off', spellcheck: 'false' }));
  const key = /** @type {HTMLInputElement} */ (h('input', { id: 'ai-key', type: 'password', value: s.apiKey, autocomplete: 'off', spellcheck: 'false' }));
  const remember = /** @type {HTMLInputElement} */ (h('input', { id: 'ai-remember', type: 'checkbox', checked: s.remember }));
  providerSel.addEventListener('change', () => {
    const p = PROVIDERS[/** @type {HTMLSelectElement} */ (providerSel).value];
    model.value = p.defaultModel;
    key.disabled = !p.needsKey;
  });
  key.disabled = !PROVIDERS[s.provider].needsKey;
  const read = () => ({ provider: /** @type {HTMLSelectElement} */ (providerSel).value, model: model.value.trim(), apiKey: key.value.trim(), remember: remember.checked });

  const runBtn = h('button', { type: 'button', onclick: () => runAi(read()) }, `Analyse top ${AI_TOP_N} abstracts`);
  const forgetBtn = h('button', { type: 'button', class: 'secondary', onclick: () => { forgetAiSettings(); key.value = ''; setStatus('AI settings removed from this browser.'); } }, 'Forget key');

  $('ai-panel').replaceChildren(
    h(
      'details',
      {},
      h('summary', { id: 'ai-h' }, 'Optional: AI reading of the abstracts (use your own free API key)'),
      h('p', { class: 'small muted' }, 'An AI model labels whether each abstract supports or refutes the claim. Your key and the abstracts go from this browser straight to the provider, never to EvidenceOS. A label is kept only if the AI quotes the abstract word for word. AI labels can still be wrong.'),
      h(
        'div',
        { class: 'ai-grid' },
        h('div', {}, h('label', { for: 'ai-provider' }, 'Provider'), providerSel),
        h('div', {}, h('label', { for: 'ai-model' }, 'Model'), model),
        h('div', {}, h('label', { for: 'ai-key' }, 'API key'), key),
        h('div', {}, h('label', { class: 'inline' }, remember, 'Remember on this device')),
      ),
      h('div', { class: 'form-row' }, forgetBtn, runBtn),
    ),
  );
}

/** @param {boolean} cached */
function renderAll(cached) {
  if (!current) return;
  renderOverview(current);
  renderFactChecks(current);
  renderEvidence(current);
  renderContext(current);
  renderSources(current, cached);
  $('results').hidden = false;
}

// ---------- actions ----------

/** @param {AiSettings} settings */
async function runAi(settings) {
  if (!current) return;
  saveAiSettings(settings);
  aiAbort?.abort();
  aiAbort = new AbortController();
  const signal = aiAbort.signal;
  const claim = current.claim;
  const items = current.evidence.filter((e) => e.abstract).slice(0, AI_TOP_N);
  if (!items.length) {
    setStatus('None of the records has an abstract to analyse.', true);
    return;
  }
  for (const e of items) assessments.set(e.id, { pending: true });
  renderEvidence(current);
  for (const e of items) {
    // Sequential on purpose: stays inside free-tier per-minute limits.
    try {
      assessments.set(e.id, await assessItem(settings, claim, { title: e.title, abstract: e.abstract ?? '' }, signal));
    } catch (err) {
      if (signal.aborted) return;
      assessments.set(e.id, { error: err instanceof Error ? err.message : 'Unknown error' });
    }
    if (!current || current.claim !== claim) return;
    renderEvidence(current);
  }
  setStatus('AI analysis finished. Treat AI labels as a reading aid, not a verdict.');
}

/** Shows placeholders, and in the static build one line per source that fills in as each answers. @param {boolean} on */
function showProgress(on) {
  document.body.classList.toggle('searching', on);
  if (on) $('results').hidden = true;
  const names = STATIC_MODE ? ['openalex', 'europepmc', 'semanticscholar', 'wikipedia', 'crossref'] : [];
  $('progress').replaceChildren(
    ...(on
      ? [
          names.length ? h('ul', { class: 'source-progress' }, names.map((n) => h('li', { 'data-source': n }, h('span', { class: 'dot', 'aria-hidden': 'true' }), `${SOURCE_NAMES[n]}${n === 'crossref' ? ' (retraction check)' : ''}: `, h('span', { class: 'state' }, 'waiting')))) : null,
          ...[1, 2, 3].map(() => h('div', { class: 'skeleton', 'aria-hidden': 'true' })),
        ].filter((x) => x !== null)
      : []),
  );
}

/** @param {{source: string, ok: boolean, count: number}} s */
function markSource(s) {
  const li = document.querySelector(`#progress [data-source="${CSS.escape(s.source)}"]`);
  if (!li) return;
  li.classList.add(s.ok ? 'done' : 'failed');
  const state = li.querySelector('.state');
  if (state) state.textContent = s.ok ? (s.source === 'crossref' ? 'done' : `${s.count} found`) : 'no answer';
}

/** @param {string} claim */
async function startCheck(claim) {
  const input = /** @type {HTMLTextAreaElement} */ ($('claim'));
  const btn = /** @type {HTMLButtonElement} */ ($('check-btn'));
  input.value = claim;
  updateCount();
  const seq = ++checkSeq;
  aiAbort?.abort();
  assessments.clear();
  btn.disabled = true;
  stanceFilter = 'all';
  showProgress(true);
  setStatus('Searching OpenAlex, Europe PMC, Semantic Scholar and other sources…');
  try {
    const url0 = `api/check?claim=${encodeURIComponent(claim)}`;
    const send = async () => {
      if (STATIC_MODE) {
        // Static build: the browser queries the research databases itself (src/client/browser.ts).
        const mod = /** @type {{ checkInBrowser: (claim: string, opts: object) => Promise<any> }} */ (await import(BROWSER_MODULE));
        const b = await mod.checkInBrowser(claim, { onSource: (/** @type {any} */ s) => { if (seq === checkSeq) markSource(s); } });
        return { res: { ok: b.ok, status: b.ok ? 200 : b.error.code === 'rate_limited' ? 429 : b.error.code === 'invalid_claim' ? 400 : 503 }, body: b };
      }
      await loadChallengeConfig();
      if (challengeRequired() && seq === checkSeq) setStatus('Running a quick human check…');
      const headers = { Accept: 'application/json', ...(await challengeHeaders()) };
      if (seq === checkSeq) setStatus('Searching OpenAlex, Europe PMC, Semantic Scholar and other sources…');
      const r = await fetch(url0, { headers });
      return { res: r, body: await r.json().catch(() => null) };
    };
    let { res, body } = await send();
    // An expired or used-up pass (or a stale token): re-check once, automatically.
    if (res.status === 403 && isChallengeError(body?.error?.code) && seq === checkSeq) {
      clearPass();
      ({ res, body } = await send());
    }
    if (seq !== checkSeq) return; // a newer check started meanwhile; drop this response
    if (body?.pass) storePass(body.pass);
    if (!res.ok || !body?.ok) {
      setStatus(body?.error?.message ?? `Request failed (HTTP ${res.status}).`, true);
      return;
    }
    /** @type {CheckResult} */
    const result = body.result;
    current = result;
    const url = new URL(location.href);
    url.searchParams.set('claim', result.claim);
    history.replaceState(null, '', url);
    addHistory(result.claim);
    renderAll(Boolean(body.cached));
    setStatus(`Found ${result.evidence.length} relevant record(s).`);
    $('overview').focus();
  } catch (err) {
    const msg =
      err instanceof Error && /human check/.test(err.message)
        ? err.message
        : STATIC_MODE
          ? 'Could not reach the research databases. Check your connection and try again.'
          : 'Could not reach the EvidenceOS server. Check your connection and try again.';
    if (seq === checkSeq) setStatus(msg, true);
  } finally {
    if (seq === checkSeq) {
      btn.disabled = false;
      showProgress(false);
    }
  }
}

function updateCount() {
  const input = /** @type {HTMLTextAreaElement} */ ($('claim'));
  $('claim-count').textContent = `${input.value.length} / 500`;
}

/**
 * Static hosts cannot send frame-ancestors or X-Frame-Options, and a CSP <meta> cannot set them,
 * so refuse to run inside another site's frame (clickjacking of the AI key field).
 * @returns {boolean} true when framed
 */
/** Opens collapsed details while printing, so a printed or PDF copy shows abstracts and record details; restores them afterwards. */
function printExpandsDetails() {
  /** @type {HTMLDetailsElement[]} */
  let opened = [];
  addEventListener('beforeprint', () => {
    opened = [...document.querySelectorAll('#results details:not([open])')].map((d) => /** @type {HTMLDetailsElement} */ (d));
    for (const d of opened) d.open = true;
  });
  addEventListener('afterprint', () => {
    for (const d of opened) d.open = false;
    opened = [];
  });
}

function refuseFraming() {
  if (window.top === window.self) return false;
  document.body.replaceChildren(
    h('main', { class: 'wrap prose', id: 'main' }, h('h1', {}, 'EvidenceOS'), h('p', {}, 'For your safety, EvidenceOS does not run inside other websites. ', h('a', { href: location.href, target: '_top', rel: 'noopener' }, 'Open EvidenceOS directly'), '.')),
  );
  return true;
}

function init() {
  if (refuseFraming()) return;
  printExpandsDetails();
  void loadChallengeConfig(); // in parallel; never delay attaching handlers
  const form = /** @type {HTMLFormElement} */ ($('check-form'));
  const input = /** @type {HTMLTextAreaElement} */ ($('claim'));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const claim = input.value.trim();
    if (claim.length < 8) {
      setStatus('Please enter a claim of at least 8 characters.', true);
      return;
    }
    startCheck(claim);
  });
  input.addEventListener('input', updateCount);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) form.requestSubmit();
  });
  for (const b of document.querySelectorAll('[data-example]')) {
    b.addEventListener('click', () => startCheck(/** @type {HTMLElement} */ (b).dataset.example ?? ''));
  }

  const toggle = /** @type {HTMLInputElement} */ ($('history-enabled'));
  toggle.checked = historyEnabled();
  toggle.addEventListener('change', () => {
    if (toggle.checked) localStorage.setItem(HISTORY_ON_KEY, '1');
    else {
      localStorage.removeItem(HISTORY_ON_KEY);
      localStorage.removeItem(HISTORY_KEY);
    }
    renderHistory();
  });
  $('history-clear').addEventListener('click', () => {
    localStorage.removeItem(HISTORY_KEY);
    renderHistory();
  });
  renderHistory();
  renderAiPanel();
  updateCount();

  const fromUrl = new URL(location.href).searchParams.get('claim');
  if (fromUrl) startCheck(fromUrl.slice(0, 500));
}

init();

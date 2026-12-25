// @ts-check
import { extLink, h } from './dom.js';
import { assessItem, forgetAiSettings, loadAiSettings, saveAiSettings } from './llm.js';
import { PROVIDERS } from './llm-core.js';
import { challengeHeaders, challengeRequired, clearPass, isChallengeError, loadChallengeConfig, storePass } from './challenge.js';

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

/** @type {Record<string, string>} */
const SOURCE_NAMES = {
  openalex: 'OpenAlex',
  europepmc: 'Europe PMC',
  semanticscholar: 'Semantic Scholar',
  wikipedia: 'Wikipedia',
  factcheck: 'Google Fact Check Tools',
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

/** @param {CheckResult} r */
function renderOverview(r) {
  const o = r.overview;
  const years = o.oldestYear ? (o.oldestYear === o.newestYear ? String(o.oldestYear) : `${o.oldestYear}–${o.newestYear}`) : '—';
  const stat = (/** @type {string | number} */ n, /** @type {string} */ label) => h('div', { class: 'stat' }, h('b', {}, String(n)), h('span', { class: 'muted small' }, label));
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
    ),
    h('ul', { class: 'notes' }, o.notes.map((n) => h('li', {}, n))),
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
    a.verified ? h('span', { class: 'muted small' }, ' · quote verified in abstract') : null,
    a.quote ? h('blockquote', {}, `“${a.quote}”`) : null,
    a.rationale ? h('div', { class: 'muted small' }, a.rationale) : null,
    a.note ? h('div', { class: 'muted small' }, a.note) : null,
  );
}

/** @param {CheckResult} r */
function renderEvidence(r) {
  const el = $('evidence');
  if (!r.evidence.length) {
    el.replaceChildren(h('h2', { id: 'evidence-h' }, 'Research records'), h('p', { class: 'muted' }, 'No relevant records found.'));
    return;
  }
  el.replaceChildren(
    h('h2', { id: 'evidence-h' }, `Research records (${r.evidence.length})`),
    h(
      'ol',
      { class: 'evidence-list' },
      r.evidence.map((e) =>
        h(
          'li',
          { class: e.isRetracted ? 'ev retracted' : 'ev' },
          h('h3', {}, extLink(e.url, e.title)),
          h(
            'p',
            { class: 'meta' },
            [e.authors.slice(0, 3).join(', ') + (e.authors.length > 3 ? ' et al.' : ''), e.venue, e.year].filter(Boolean).join(' · '),
          ),
          h(
            'ul',
            { class: 'badges', 'aria-label': 'Quality signals' },
            e.signals.map((s) => h('li', { class: `badge tone-${s.tone}`, title: `${s.detail} (${s.basis})` }, s.label)),
          ),
          h(
            'div',
            { class: 'relevance' },
            h('span', {}, 'Topical relevance'),
            h('meter', { min: '0', max: '1', value: String(e.relevance), title: `${Math.round(e.relevance * 100)}%` }),
            h('span', {}, `found in ${e.foundIn.map((s) => SOURCE_NAMES[s] ?? s).join(', ')}`),
          ),
          e.abstract ? h('details', { class: 'abstract' }, h('summary', {}, 'Abstract'), h('p', {}, e.abstract)) : null,
          renderAssessment(e.id),
        ),
      ),
    ),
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

/**
 * @param {CheckResult} r
 * @param {boolean} cached
 */
function renderSources(r, cached) {
  const parts = r.sources.map((s) => {
    const name = SOURCE_NAMES[s.source] ?? s.source;
    if (s.skipped) return `${name}: skipped (${s.skipped})`;
    if (!s.ok) return `${name}: unavailable (${s.error ?? 'error'})`;
    return `${name}: ${s.count} results in ${s.ms} ms`;
  });
  $('sources').replaceChildren(
    h('p', {}, 'Sources searched: ', parts.join(' · ')),
    h('p', {}, `Search query: “${r.query}” · Methodology ${r.methodologyVersion} · ${cached ? 'cached result from ' : 'generated '}${new Date(r.generatedAt).toLocaleString()}`),
  );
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
  setStatus('Searching OpenAlex, Europe PMC, Semantic Scholar and other sources…');
  try {
    const url0 = `/api/check?claim=${encodeURIComponent(claim)}`;
    const send = async () => {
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
    const msg = err instanceof Error && /human check/.test(err.message) ? err.message : 'Could not reach the EvidenceOS server. Check your connection and try again.';
    if (seq === checkSeq) setStatus(msg, true);
  } finally {
    if (seq === checkSeq) btn.disabled = false;
  }
}

function updateCount() {
  const input = /** @type {HTMLTextAreaElement} */ ($('claim'));
  $('claim-count').textContent = `${input.value.length} / 500`;
}

function init() {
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

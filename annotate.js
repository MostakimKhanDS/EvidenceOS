// @ts-check
// Annotation page. All text is inserted with textContent (task files hold titles and abstracts from public
// databases, so they are untrusted). A task file opened from disk needs no network; the bundled set loads
// each abstract from Europe PMC when it is reached, because EvidenceOS does not republish abstracts.
(() => {
  /** @param {string} id */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const KEY = 'evidenceos-annotations-v2';
  const LABELS = ['support', 'contradict', 'nei'];
  /** @type {Array<any>} */
  let tasks = [];
  /** Every task of the loaded set; `tasks` holds the batch being labelled. @type {Array<any>} */
  let all = [];
  /** @type {any} */
  let project = null;
  let index = 0;
  /** Labels of the current reviewer only, so two people sharing a browser never see each other's. @type {Record<string, {taskId: string, annotator: string, label: string, notes: string, at: string}>} */
  let saved = {};
  /** @type {Map<string, Promise<string | null>>} */
  const abstracts = new Map();
  const annotator = /** @type {HTMLInputElement} */ ($('annotator'));
  const who = () => annotator.value.trim();
  const slot = () => `${KEY}:${who()}`;
  const text = (/** @type {string} */ id, /** @type {unknown} */ v) => { $(id).textContent = v == null ? '' : String(v); };
  /** @param {string} k @param {string} v */
  function store(k, v) {
    try { localStorage.setItem(k, v); return true; } catch { text('export-status', 'This browser is not saving your work. Export often.'); return false; }
  }
  function loadSaved() {
    saved = {};
    if (!who()) return;
    try { saved = JSON.parse(localStorage.getItem(slot()) ?? '{}') ?? {}; } catch { saved = {}; }
  }
  try { annotator.value = localStorage.getItem(`${KEY}-annotator`) ?? ''; } catch { /* storage blocked */ }
  loadSaved();
  annotator.addEventListener('change', () => {
    store(`${KEY}-annotator`, who());
    loadSaved();
    if (tasks.length) { index = firstOpen(); show(); }
    showProgress();
  });
  const firstOpen = () => Math.max(0, tasks.findIndex((t) => !saved[t.taskId]));

  /** @param {any} t @returns {Promise<string | null>} */
  function abstractFor(t) {
    if (typeof t.record?.abstract === 'string') return Promise.resolve(t.record.abstract);
    const pmid = String(t.record?.pmid ?? '');
    if (!/^\d+$/.test(pmid)) return Promise.resolve(null);
    let p = abstracts.get(pmid);
    if (!p) {
      const u = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=1&query=${encodeURIComponent(`EXT_ID:${pmid} AND SRC:MED`)}`;
      p = fetch(u, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) })
        .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then((j) => {
          const raw = j?.resultList?.result?.[0]?.abstractText;
          if (typeof raw !== 'string') return null;
          // Parsed as an inert document: nothing in it runs or loads; only its text is used.
          return new DOMParser().parseFromString(raw.replace(/<\/h4>/gi, ': </h4>').replace(/<h4>/gi, ' <h4>'), 'text/html').body.textContent;
        });
      p.catch(() => abstracts.delete(pmid));
      abstracts.set(pmid, p);
    }
    return p;
  }

  function show() {
    const t = tasks[index];
    if (!t) return;
    $('task').hidden = false;
    const done = tasks.filter((x) => saved[x.taskId]).length;
    text('progress-text', `${t.batch ? `Batch ${t.batch} · ` : ''}Paper ${index + 1} of ${tasks.length} · ${done} labelled`);
    const bar = /** @type {HTMLProgressElement} */ ($('progress-bar'));
    bar.max = tasks.length;
    bar.value = done;
    text('claim', t.claim);
    text('title', t.record?.title ?? '(no title)');
    text('meta', [t.record?.venue, t.record?.year, t.record?.doi ? `doi:${t.record.doi}` : null].filter(Boolean).join(' · '));
    const link = /** @type {HTMLAnchorElement} */ ($('paper-link'));
    link.hidden = !/^\d+$/.test(String(t.record?.pmid ?? ''));
    if (!link.hidden) link.href = `https://pubmed.ncbi.nlm.nih.gov/${t.record.pmid}/`;
    $('retracted').hidden = !t.record?.retracted;
    text('abstract', 'Loading the abstract…');
    abstractFor(t).then(
      (a) => { if (tasks[index] === t) text('abstract', a || 'No abstract available. Use the title, or open the record.'); },
      () => { if (tasks[index] === t) text('abstract', 'The abstract could not be loaded from Europe PMC. Open the record, or go back and forward to try again.'); },
    );
    // Blinding: the reading (and the sentence it rests on) can be opened only once every paper is labelled.
    const reveal = Boolean(t.system) && all.every((x) => saved[x.taskId]);
    $('system-wrap').hidden = !reveal;
    text('system', reveal ? `${t.system.stance ?? 'unknown'} (${t.system.directness ?? '?'})${t.sentence ? `: “${t.sentence}”` : ''}` : '');
    const prev = saved[t.taskId];
    for (const r of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name=label]'))) r.checked = prev?.label === r.value;
    /** @type {HTMLTextAreaElement} */ ($('notes')).value = prev?.notes ?? '';
  }

  function save() {
    const t = tasks[index];
    const picked = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name=label]:checked'));
    if (!who()) { text('setup-status', 'Enter a reviewer ID first.'); annotator.focus(); return; }
    if (!t || !picked) { text('export-status', 'Pick a label first.'); return; }
    saved[t.taskId] = { taskId: t.taskId, annotator: who(), label: picked.value, notes: /** @type {HTMLTextAreaElement} */ ($('notes')).value.trim(), at: new Date().toISOString() };
    if (store(slot(), JSON.stringify(saved))) text('export-status', tasks.every((x) => saved[x.taskId]) ? (batches().length > 1 ? `Batch ${t.batch} is finished. Export your labels below, or choose the next batch.` : 'All papers labelled. Export your labels below.') : '');
    if (index < tasks.length - 1) index++;
    show();
    showProgress();
    $('task-h').focus();
  }

  /** @param {any[]} list */
  function start(list) {
    for (const [i, t] of list.entries()) if (typeof t?.taskId !== 'string' || typeof t?.claim !== 'string') throw new Error(`Task ${i + 1} is not valid: missing taskId or claim`);
    if (!list.length) throw new Error('The file holds no tasks');
    all = list;
    const names = batches();
    $('batch-wrap').hidden = names.length < 2;
    const select = /** @type {HTMLSelectElement} */ ($('batch'));
    select.replaceChildren(...names.map((b) => new Option(`Batch ${b} (${all.filter((t) => t.batch === b).length} papers)`, String(b))));
    // The first batch with something left to do.
    openBatch(names.length < 2 ? null : names.find((b) => all.some((t) => t.batch === b && !saved[t.taskId])) ?? names[0]);
    text('setup-status', `${all.length} papers loaded.${who() ? '' : ' Enter a reviewer ID before you save.'}`);
    showProgress();
  }
  const batches = () => [...new Set(all.map((t) => t.batch).filter((b) => Number.isInteger(b)))].sort((a, b) => a - b);
  /** @param {number | null} b */
  function openBatch(b) {
    tasks = b === null ? all : all.filter((t) => t.batch === b);
    if (b !== null) /** @type {HTMLSelectElement} */ ($('batch')).value = String(b);
    index = firstOpen();
    show();
  }
  $('batch').addEventListener('change', () => openBatch(Number(/** @type {HTMLSelectElement} */ ($('batch')).value)));

  /** The project's counts come with the site; your own come from this browser. */
  function showProgress() {
    if (!project) return;
    text('project-progress', `${project.labelledByTwo} of ${project.papers} papers have labels from two reviewers, ${project.labelled} from at least one, and ${project.papers - project.labelled} are waiting for a first reviewer. Reviewers so far: ${project.reviewers}. Labels count here once they are received and checked, not while they are only in your browser.`);
    $('progress-rows').replaceChildren(...project.batches.map((/** @type {any} */ b) => {
      const tr = document.createElement('tr');
      const mine = all.length ? all.filter((t) => t.batch === b.batch && saved[t.taskId]).length : null;
      for (const [i, v] of [b.batch, b.papers, mine === null ? 'load the set to see' : `${mine} of ${b.papers}`, `${b.labelled} of ${b.papers}`, `${b.labelledByTwo} of ${b.papers}`].entries()) {
        const cell = document.createElement(i === 0 ? 'th' : 'td');
        if (i === 0) cell.setAttribute('scope', 'row');
        cell.textContent = String(v);
        tr.append(cell);
      }
      return tr;
    }));
    $('progress-wrap').hidden = false;
  }
  if (location.protocol === 'file:') text('project-progress', 'The project progress is shown on the website.');
  else fetch('data/annotation-progress.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error()))).then((p) => { project = p; showProgress(); })
    .catch(() => text('project-progress', 'The progress could not be loaded.'));
  /** Accepts one JSON object per line, or a { tasks: [...] } file. @param {string} s */
  function parse(s) {
    try { const j = JSON.parse(s); if (Array.isArray(j?.tasks)) return j.tasks; } catch { /* one object per line */ }
    return s.split('\n').filter((l) => l.trim()).map((l, i) => { try { return JSON.parse(l); } catch { throw new Error(`Line ${i + 1} is not JSON`); } });
  }
  const fail = (/** @type {unknown} */ e) => text('setup-status', e instanceof Error ? e.message : String(e));

  $('file').addEventListener('change', async (ev) => {
    const f = /** @type {HTMLInputElement} */ (ev.target).files?.[0];
    if (f) try { start(parse(await f.text())); } catch (e) { fail(e); }
  });
  $('load-set').addEventListener('click', async () => {
    text('setup-status', 'Loading…');
    try {
      const r = await fetch('data/health-claims-tasks.json');
      if (!r.ok) throw new Error();
      start((await r.json()).tasks);
    } catch { text('setup-status', 'The task set could not be loaded. If you opened this page from disk, choose the file web/data/health-claims-tasks.json below.'); }
  });
  $('save').addEventListener('click', save);
  $('prev').addEventListener('click', () => { if (index > 0) { index--; show(); } });
  document.addEventListener('keydown', (e) => {
    if ($('task').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement && el.type !== 'radio') return;
    const v = LABELS[Number(e.key) - 1];
    if (v) /** @type {HTMLInputElement} */ (document.querySelector(`input[name=label][value=${v}]`)).checked = true;
    // Enter on a button, link or disclosure keeps its normal meaning.
    if (e.key === 'Enter' && !(el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement || el instanceof HTMLElement && el.tagName === 'SUMMARY')) { e.preventDefault(); save(); }
  });
  $('export').addEventListener('click', () => {
    const rows = Object.values(saved);
    if (!rows.length) { text('export-status', 'Nothing to export yet.'); return; }
    const url = URL.createObjectURL(new Blob([rows.map((r) => JSON.stringify(r)).join('\n') + '\n'], { type: 'application/x-ndjson' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `annotations-${(who() || 'anon').replace(/[^\w-]+/g, '_')}.jsonl`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    text('export-status', `Exported ${rows.length} labels.`);
  });
  let armed = false;
  $('clear').addEventListener('click', () => {
    if (!armed) { armed = true; text('export-status', 'This cannot be undone. Export first if you want to keep your labels, then press the button again to delete them.'); return; }
    saved = {}; store(slot(), '{}'); armed = false; text('export-status', 'Your labels were deleted from this browser.'); show(); showProgress();
  });
})();

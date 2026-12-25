// @ts-check
// Offline annotation page for EvidenceOS tasks. All text is inserted with textContent (task files are
// untrusted: they contain titles and abstracts from public databases). No network access.
(() => {
  /** @param {string} id */
  const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const KEY = 'evidenceos-annotations-v1';
  /** @type {Array<any>} */
  let tasks = [];
  let index = 0;
  /** @type {Record<string, {taskId: string, annotator: string, label: string, notes: string, at: string}>} */
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { saved = {}; }
  const persist = () => localStorage.setItem(KEY, JSON.stringify(saved));
  const annotator = /** @type {HTMLInputElement} */ ($('annotator'));
  annotator.value = localStorage.getItem(`${KEY}-annotator`) ?? '';
  annotator.addEventListener('change', () => localStorage.setItem(`${KEY}-annotator`, annotator.value.trim()));
  const text = (/** @type {string} */ id, /** @type {unknown} */ v) => { $(id).textContent = v == null ? '' : String(v); };

  function show() {
    const t = tasks[index];
    if (!t) return;
    $('task').hidden = false;
    const done = tasks.filter((x) => saved[x.taskId]).length;
    text('progress', `Task ${index + 1} of ${tasks.length} · ${done} labelled · id ${t.taskId}`);
    text('claim', t.claim);
    text('title', t.record?.title ?? '(no title)');
    text('meta', [t.record?.venue, t.record?.year, t.record?.doi ? `doi:${t.record.doi}` : null].filter(Boolean).join(' · '));
    $('retracted').hidden = !t.record?.retracted;
    $('sentence-wrap').hidden = !t.sentence;
    text('sentence', t.sentence ?? '');
    text('abstract', t.record?.abstract ?? 'No abstract available.');
    const showSystem = /** @type {HTMLInputElement} */ ($('show-system')).checked;
    $('system').hidden = !showSystem;
    text('system', `EvidenceOS read this as: ${t.system?.stance ?? 'unknown'} (${t.system?.directness ?? '?'})`);
    const prev = saved[t.taskId];
    for (const r of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name=label]'))) r.checked = prev?.label === r.value;
    /** @type {HTMLTextAreaElement} */ ($('notes')).value = prev?.notes ?? '';
  }

  function save() {
    const t = tasks[index];
    const picked = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name=label]:checked'));
    if (!annotator.value.trim()) { text('setup-status', 'Enter an annotator ID first.'); annotator.focus(); return; }
    if (!t || !picked) { text('export-status', 'Pick a label first.'); return; }
    saved[t.taskId] = { taskId: t.taskId, annotator: annotator.value.trim(), label: picked.value, notes: /** @type {HTMLTextAreaElement} */ ($('notes')).value.trim(), at: new Date().toISOString() };
    persist();
    text('export-status', '');
    if (index < tasks.length - 1) index++;
    show();
  }

  $('file').addEventListener('change', async (ev) => {
    const f = /** @type {HTMLInputElement} */ (ev.target).files?.[0];
    if (!f) return;
    const lines = (await f.text()).split('\n').filter((l) => l.trim());
    const parsed = [];
    for (const [i, l] of lines.entries()) {
      try {
        const t = JSON.parse(l);
        if (typeof t?.taskId !== 'string' || typeof t?.claim !== 'string') throw new Error('missing taskId or claim');
        parsed.push(t);
      } catch (e) { text('setup-status', `Line ${i + 1} is not a valid task: ${e instanceof Error ? e.message : e}`); return; }
    }
    tasks = parsed;
    index = Math.max(0, tasks.findIndex((t) => !saved[t.taskId]));
    text('setup-status', `${tasks.length} tasks loaded.`);
    show();
  });
  $('show-system').addEventListener('change', show);
  $('save').addEventListener('click', save);
  $('prev').addEventListener('click', () => { if (index > 0) { index--; show(); } });
  document.addEventListener('keydown', (e) => {
    if ($('task').hidden || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    const map = { 1: 'support', 2: 'contradict', 3: 'nei' };
    const v = map[/** @type {'1'|'2'|'3'} */ (e.key)];
    if (v) /** @type {HTMLInputElement} */ (document.querySelector(`input[name=label][value=${v}]`)).checked = true;
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  });
  $('export').addEventListener('click', () => {
    const rows = Object.values(saved);
    if (!rows.length) { text('export-status', 'Nothing to export yet.'); return; }
    const url = URL.createObjectURL(new Blob([rows.map((r) => JSON.stringify(r)).join('\n') + '\n'], { type: 'application/x-ndjson' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `annotations-${(annotator.value.trim() || 'anon').replace(/[^\w-]+/g, '_')}.jsonl`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    text('export-status', `Exported ${rows.length} annotations.`);
  });
  let armed = false;
  $('clear').addEventListener('click', () => {
    if (!armed) { armed = true; text('export-status', 'Click "Delete my local annotations" again to delete them. Export first if you want to keep them.'); return; }
    saved = {}; persist(); armed = false; text('export-status', 'Local annotations deleted.'); show();
  });
})();

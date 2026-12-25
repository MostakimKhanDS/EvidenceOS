// @ts-check
// Minimal, injection-safe DOM builder. Text is always inserted as text nodes;
// there is no innerHTML anywhere in the frontend.

/**
 * Returns an absolute http(s) URL, or null for anything else (javascript:, data:, ...).
 * @param {unknown} value
 * @param {string} [base]
 */
export function safeUrl(value, base = globalThis.location?.origin ?? 'http://localhost') {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value, base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'href') {
      const u = safeUrl(v);
      if (u) el.setAttribute('href', u);
    } else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'hidden' || k === 'disabled' || k === 'checked' || k === 'open') /** @type {any} */ (el)[k] = Boolean(v);
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

/** External link that cannot reach back to this page.
 * @param {unknown} href
 * @param {string} text */
export function extLink(href, text) {
  const url = safeUrl(href);
  return url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : h('span', {}, text);
}

// @ts-check
// Browser side of the optional bring-your-own-key AI analysis. The key is sent
// only to the chosen provider, straight from this browser. It is kept in
// sessionStorage (cleared when the tab closes) unless the user opts in to
// remembering it on this device.

import { PROVIDERS, buildMessages, chatCompletionsUrl, isAllowedBaseUrl, parseAssessment } from './llm-core.js';

const KEY = 'evidenceos.ai';

export function loadAiSettings() {
  const raw = localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY);
  try {
    const s = raw ? JSON.parse(raw) : {};
    const provider = s.provider in PROVIDERS ? s.provider : 'groq';
    return {
      provider,
      model: typeof s.model === 'string' ? s.model : PROVIDERS[provider].defaultModel,
      apiKey: typeof s.apiKey === 'string' ? s.apiKey : '',
      remember: localStorage.getItem(KEY) !== null,
    };
  } catch {
    return { provider: 'groq', model: PROVIDERS.groq.defaultModel, apiKey: '', remember: false };
  }
}

/** @param {{provider: string, model: string, apiKey: string, remember: boolean}} s */
export function saveAiSettings(s) {
  const data = JSON.stringify({ provider: s.provider, model: s.model, apiKey: s.apiKey });
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
  (s.remember ? localStorage : sessionStorage).setItem(KEY, data);
}

export function forgetAiSettings() {
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
}

/**
 * @param {{provider: string, model: string, apiKey: string}} settings
 * @param {string} claim
 * @param {{title: string, abstract: string}} item
 * @param {AbortSignal} signal
 */
export async function assessItem(settings, claim, item, signal) {
  const p = PROVIDERS[settings.provider];
  if (!p || !isAllowedBaseUrl(p.baseUrl)) throw new Error('Unknown provider.');
  if (p.needsKey && !settings.apiKey) throw new Error('This provider needs an API key.');
  if (!settings.model) throw new Error('Enter a model name.');
  /** @type {Record<string, string>} */
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
  const res = await fetch(chatCompletionsUrl(p.baseUrl), {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: settings.model, messages: buildMessages(claim, item), temperature: 0, max_tokens: 400 }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
  });
  if (res.status === 401 || res.status === 403) throw new Error('The provider rejected the API key.');
  if (res.status === 429) throw new Error('The provider rate limit was reached. Try again later.');
  if (!res.ok) throw new Error(`The provider returned HTTP ${res.status}.`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  return parseAssessment(typeof text === 'string' ? text : '', item.abstract);
}

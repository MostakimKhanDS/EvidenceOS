// Defensive accessors for untrusted JSON. Every connector parses through these,
// so a malformed or hostile response degrades to "missing field", not a crash.

                                          

export function obj(v         )      {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v       ) : {};
}

export function arr(v         )            {
  return Array.isArray(v) ? v : [];
}

export function str(v         , max = 20_000)                {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s.slice(0, max) : null;
}

export function num(v         )                {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export function bool(v         )                 {
  if (typeof v === 'boolean') return v;
  if (v === 'Y' || v === 'y' || v === 'true') return true;
  if (v === 'N' || v === 'n' || v === 'false') return false;
  return null;
}

export function year(v         )                {
  const n = num(v);
  return n !== null && Number.isInteger(n) && n >= 1500 && n <= 2100 ? n : null;
}

/** Only http(s) URLs survive. Blocks javascript:, data: and the like. */
export function httpUrl(v         )                {
  const s = str(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}


//# sourceURL=connectors/parse.ts
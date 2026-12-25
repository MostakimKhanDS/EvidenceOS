// Check passes: after one successful Turnstile challenge, the server issues a
// short-lived signed pass so the user is not challenged for every check.
//
// Format: v1.<base64url(JSON payload)>.<base64url(HMAC-SHA256)>
// The payload is bound to the client key (hashed) and expires. Use counts are
// enforced by the guard (GuardCore.passMaxUses). Passes are not secret from
// their holder. They only need to be unforgeable.

import { b64url, fromB64url, hmacKey, hmacSign, hmacVerify, randomId, sha256Hex } from './crypto.ts';

export const MIN_PASS_SECRET_LENGTH = 32;
export const MAX_PASS_LENGTH = 400;

export interface PassPayload {
  id: string;
  exp: number;
  ck: string;
}

async function clientHash(clientKey: string): Promise<string> {
  return (await sha256Hex(`evidenceos-pass:${clientKey}`)).slice(0, 32);
}

export async function issuePass(secret: string, clientKey: string, ttlMs: number, now: number): Promise<{ pass: string; payload: PassPayload }> {
  const payload: PassPayload = { id: randomId(), exp: now + ttlMs, ck: await clientHash(clientKey) };
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(await hmacKey(secret), `v1.${body}`);
  return { pass: `v1.${body}.${sig}`, payload };
}

export type PassCheck = { ok: true; payload: PassPayload } | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' | 'wrong_client' };

export async function verifyPass(secret: string, pass: string, clientKey: string, now: number): Promise<PassCheck> {
  if (pass.length > MAX_PASS_LENGTH) return { ok: false, reason: 'malformed' };
  const parts = pass.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return { ok: false, reason: 'malformed' };
  // Verify the signature BEFORE parsing attacker-controlled JSON.
  if (!(await hmacVerify(await hmacKey(secret), `v1.${parts[1]}`, parts[2]))) return { ok: false, reason: 'bad_signature' };
  const bytes = fromB64url(parts[1]);
  if (!bytes) return { ok: false, reason: 'malformed' };
  let p: PassPayload;
  try {
    p = JSON.parse(new TextDecoder().decode(bytes)) as PassPayload;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (typeof p?.id !== 'string' || typeof p.exp !== 'number' || typeof p.ck !== 'string') return { ok: false, reason: 'malformed' };
  if (p.exp <= now) return { ok: false, reason: 'expired' };
  if (p.ck !== (await clientHash(clientKey))) return { ok: false, reason: 'wrong_client' };
  return { ok: true, payload: p };
}

// EVE SSO in the browser: Authorization Code with PKCE. No client secret exists anywhere.
// Tokens leave this file only towards login.eveonline.com and esi.evetech.net.

import { authorizeUrl, base64url, decodeJwt, readClaims, SSO, type TokenClaims } from '../core/sso';

export interface Tokens extends TokenClaims {
  accessToken: string;
  refreshToken: string;
  /** The application the tokens were issued to: refresh and revoke must use the same one. */
  clientId: string;
}

export interface SsoDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
  random?: (n: number) => Uint8Array;
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export async function pkcePair(random: (n: number) => Uint8Array = randomBytes): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(random(32));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

// ---------- signature

interface Jwk { kid?: string; kty?: string; alg?: string; n?: string; e?: string }
let jwksCache: { keys: Jwk[]; at: number } | null = null;

export const forgetJwks = () => {
  jwksCache = null;
};

async function signingKeys(fetchFn: typeof fetch, now: number, force: boolean): Promise<Jwk[]> {
  // The SSO asks clients to keep the keys for up to four hours.
  if (!force && jwksCache && now - jwksCache.at < 4 * 3600_000) return jwksCache.keys;
  const r = await fetchFn(SSO.jwks, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`EVE SSO не віддав ключі підпису (HTTP ${r.status}).`);
  const body = (await r.json()) as { keys?: unknown };
  const keys = Array.isArray(body.keys) ? (body.keys as Jwk[]) : [];
  jwksCache = { keys, at: now };
  return keys;
}

/** Checks the RS256 signature against the SSO's published keys, then the claims. */
export async function verifyAccessToken(token: string, clientId: string, deps: SsoDeps = {}): Promise<TokenClaims> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = (deps.now ?? Date.now)();
  const jwt = decodeJwt(token);
  if (jwt.header.alg !== 'RS256') throw new Error('Токен підписаний невідомим способом.');
  const kid = jwt.header.kid;
  let key = (await signingKeys(fetchFn, now, false)).find((k) => k.kid === kid && k.kty === 'RSA');
  // A key the cache does not know may be a fresh one: ask once more.
  key ??= (await signingKeys(fetchFn, now, true)).find((k) => k.kid === kid && k.kty === 'RSA');
  if (!key?.n || !key.e) throw new Error('Ключ підпису токена не знайдено.');
  const pub = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: key.n, e: key.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pub, jwt.signature as BufferSource, new TextEncoder().encode(jwt.signed));
  if (!ok) throw new Error('Підпис токена недійсний.');
  return readClaims(jwt.payload, clientId, now);
}

// ---------- token endpoint

async function tokenRequest(form: Record<string, string>, clientId: string, deps: SsoDeps): Promise<Tokens> {
  const fetchFn = deps.fetchFn ?? fetch;
  let r: Response;
  try {
    r = await fetchFn(SSO.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ ...form, client_id: clientId }).toString(),
    });
  } catch {
    throw new SsoError('network', 'EVE SSO недоступний: немає мережі.');
  }
  const body = (await r.json().catch(() => null)) as { access_token?: unknown; refresh_token?: unknown; error?: unknown; error_description?: unknown } | null;
  if (!r.ok || !body || typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') {
    const code = typeof body?.error === 'string' ? body.error : '';
    // invalid_grant means the player revoked access or the refresh token is gone: logging in again is the only way.
    if (code === 'invalid_grant' || code === 'invalid_token') throw new SsoError('revoked', 'Доступ відкликано або строк входу минув. Увійдіть ще раз.');
    throw new SsoError('server', `EVE SSO відхилив запит (HTTP ${r.status}${code ? `: ${code}` : ''}).`);
  }
  const claims = await verifyAccessToken(body.access_token, clientId, deps);
  return { ...claims, accessToken: body.access_token, refreshToken: body.refresh_token, clientId };
}

export class SsoError extends Error {
  constructor(public kind: 'network' | 'revoked' | 'server' | 'state', message: string) {
    super(message);
    this.name = 'SsoError';
  }
}

export const exchangeCode = (code: string, verifier: string, clientId: string, deps: SsoDeps = {}) =>
  tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier }, clientId, deps);

/** The SSO may hand out a new refresh token each time; the caller must keep the returned one. */
export const refreshTokens = (refreshToken: string, clientId: string, deps: SsoDeps = {}) =>
  tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, clientId, deps);

export async function revokeToken(refreshToken: string, clientId: string, deps: SsoDeps = {}): Promise<boolean> {
  const fetchFn = deps.fetchFn ?? fetch;
  try {
    const r = await fetchFn(SSO.revoke, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token_type_hint: 'refresh_token', token: refreshToken, client_id: clientId }).toString(),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// ---------- login round trip

const PENDING = 'nexora.sso.pending';
const PENDING_TTL = 10 * 60_000;

export interface Pending {
  state: string;
  verifier: string;
  clientId: string;
  redirectUri: string;
  at: number;
}

export interface PendingStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

/** Saves the one-time values and returns the address to send the player to. */
export async function beginLogin(clientId: string, redirectUri: string, scopes: string[], store: PendingStore, deps: SsoDeps = {}): Promise<string> {
  const random = deps.random ?? randomBytes;
  const { verifier, challenge } = await pkcePair(random);
  const state = base64url(random(16));
  const pending: Pending = { state, verifier, clientId, redirectUri, at: (deps.now ?? Date.now)() };
  store.setItem(PENDING, JSON.stringify(pending));
  return authorizeUrl({ clientId, redirectUri, scopes, state, challenge });
}

/** True when the address carries an answer from the SSO. */
export const isCallback = (search: string): boolean => {
  const q = new URLSearchParams(search);
  return q.has('state') && (q.has('code') || q.has('error'));
};

export async function finishLogin(search: string, store: PendingStore, deps: SsoDeps = {}): Promise<Tokens> {
  const q = new URLSearchParams(search);
  const raw = store.getItem(PENDING);
  // Whatever happens next, the one-time values must not be used twice.
  store.removeItem(PENDING);
  let pending: Pending | null = null;
  try {
    pending = raw ? (JSON.parse(raw) as Pending) : null;
  } catch {
    pending = null;
  }
  if (!pending || typeof pending.state !== 'string' || pending.state !== q.get('state')) throw new SsoError('state', 'Відповідь EVE SSO не відповідає жодному входу з цього вікна. Спробуйте увійти ще раз.');
  if ((deps.now ?? Date.now)() - pending.at > PENDING_TTL) throw new SsoError('state', 'Вхід тривав понад 10 хвилин. Спробуйте ще раз.');
  const error = q.get('error');
  if (error) throw new SsoError('server', error === 'access_denied' ? 'Вхід скасовано.' : `EVE SSO повернув помилку: ${error}.`);
  const code = q.get('code');
  if (!code) throw new SsoError('state', 'EVE SSO не повернув код входу.');
  return exchangeCode(code, pending.verifier, pending.clientId, deps);
}

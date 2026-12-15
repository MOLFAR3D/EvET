// EVE SSO rules that need no network: scope groups, the authorize address, token claims.
// The browser side (random bytes, hashing, requests, signature check) lives in data/sso.ts.

export const SSO = {
  authorize: 'https://login.eveonline.com/v2/oauth/authorize',
  token: 'https://login.eveonline.com/v2/oauth/token',
  revoke: 'https://login.eveonline.com/v2/oauth/revoke',
  jwks: 'https://login.eveonline.com/oauth/jwks',
  issuers: ['https://login.eveonline.com/', 'login.eveonline.com', 'https://login.eveonline.com'],
} as const;

export interface ScopeGroup {
  id: ScopeGroupId;
  label: string;
  what: string;
  scopes: string[];
  /** Shown next to the group: anything surprising about it. */
  note?: string;
}

export type ScopeGroupId = 'skills' | 'wallet' | 'market' | 'assets' | 'location' | 'standings' | 'clones' | 'industry' | 'planets' | 'structures';

/**
 * Every scope NEXORA may ask for. All of them only read: no scope that changes anything in the game is listed,
 * and asking for a scope missing here is impossible.
 */
export const SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'skills', label: 'Навички', what: 'Вивчені навички, черга навчання, імпланти. Для профілю й персональних розрахунків видобутку', scopes: ['esi-skills.read_skills.v1', 'esi-skills.read_skillqueue.v1', 'esi-clones.read_implants.v1'] },
  { id: 'wallet', label: 'Гаманець', what: 'Баланс, журнал гаманця, ринкові угоди. Для зведень і звірки прибутку', scopes: ['esi-wallet.read_character_wallet.v1'] },
  { id: 'market', label: 'Ринкові ордери', what: 'Активні й завершені ордери персонажа. Для порівняння з ринком', scopes: ['esi-markets.read_character_orders.v1'] },
  { id: 'assets', label: 'Майно', what: 'Предмети, кораблі, контейнери та їхні назви. Для оцінки вартості', scopes: ['esi-assets.read_assets.v1'] },
  { id: 'location', label: 'Місце й корабель', what: 'Поточна система, станція, корабель, чи персонаж у грі', scopes: ['esi-location.read_location.v1', 'esi-location.read_ship_type.v1', 'esi-location.read_online.v1'] },
  { id: 'standings', label: 'Репутація', what: 'Репутація у фракцій, корпорацій NPC та агентів', scopes: ['esi-characters.read_standings.v1'] },
  { id: 'clones', label: 'Клони', what: 'Домашня станція і стрибкові клони', scopes: ['esi-clones.read_clones.v1'] },
  { id: 'industry', label: 'Виробництво', what: 'Виробничі роботи й креслення персонажа', scopes: ['esi-industry.read_character_jobs.v1', 'esi-characters.read_blueprints.v1'] },
  {
    id: 'planets', label: 'Планети', what: 'Колонії планетарної індустрії',
    scopes: ['esi-planets.manage_planets.v1'],
    note: 'Попри назву «manage», через ESI цей дозвіл лише читає колонії. NEXORA не має жодного запиту, що щось змінює',
  },
  { id: 'structures', label: 'Назви структур', what: 'Назви цитаделей, де стоять ордери чи лежить майно', scopes: ['esi-universe.read_structures.v1'] },
];

export const ALL_SCOPES = new Set(SCOPE_GROUPS.flatMap((g) => g.scopes));

export function scopesFor(groups: readonly string[]): string[] {
  const chosen = new Set(groups);
  return [...new Set(SCOPE_GROUPS.filter((g) => chosen.has(g.id)).flatMap((g) => g.scopes))].sort();
}

/** Groups fully covered by the scopes a token carries. */
export function groupsOf(scopes: readonly string[]): ScopeGroupId[] {
  const have = new Set(scopes);
  return SCOPE_GROUPS.filter((g) => g.scopes.every((s) => have.has(s))).map((g) => g.id);
}

export const hasScope = (scopes: readonly string[], scope: string): boolean => scopes.includes(scope);

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  challenge: string;
}

export function authorizeUrl(r: AuthorizeRequest): string {
  const bad = r.scopes.filter((s) => !ALL_SCOPES.has(s));
  if (bad.length) throw new Error(`Невідомі дозволи: ${bad.join(', ')}`);
  const q = new URLSearchParams({
    response_type: 'code',
    redirect_uri: r.redirectUri,
    client_id: r.clientId,
    scope: r.scopes.join(' '),
    code_challenge: r.challenge,
    code_challenge_method: 'S256',
    state: r.state,
  });
  return `${SSO.authorize}?${q}`;
}

/** Client IDs from the developer portal are 32 hex digits. */
export const isClientId = (s: string): boolean => /^[0-9a-f]{32}$/i.test(s.trim());

export interface TokenClaims {
  characterId: number;
  name: string;
  scopes: string[];
  /** Milliseconds. */
  expiresAt: number;
  owner: string;
}

/**
 * Checks what the token says about itself. The signature is checked separately before this.
 * `now` is in milliseconds.
 */
export function readClaims(payload: unknown, clientId: string, now: number): TokenClaims {
  if (!payload || typeof payload !== 'object') throw new Error('Токен без даних.');
  const p = payload as Record<string, unknown>;
  if (typeof p.iss !== 'string' || !(SSO.issuers as readonly string[]).includes(p.iss)) throw new Error('Токен видав не EVE SSO.');
  const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (!aud.includes(clientId) || !aud.includes('EVE Online')) throw new Error('Токен виданий іншому застосунку.');
  if (typeof p.exp !== 'number' || p.exp * 1000 <= now - 30_000) throw new Error('Строк дії токена минув.');
  const m = typeof p.sub === 'string' ? /^CHARACTER:EVE:(\d+)$/.exec(p.sub) : null;
  if (!m) throw new Error('Токен не належить персонажу.');
  if (typeof p.name !== 'string' || !p.name) throw new Error('Токен без імені персонажа.');
  const scp = typeof p.scp === 'string' ? [p.scp] : Array.isArray(p.scp) ? p.scp.filter((s): s is string => typeof s === 'string') : [];
  return { characterId: Number(m[1]), name: p.name, scopes: scp, expiresAt: p.exp * 1000, owner: typeof p.owner === 'string' ? p.owner : '' };
}

export function decodeJwt(token: string): { header: Record<string, unknown>; payload: Record<string, unknown>; signed: string; signature: Uint8Array } {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Токен пошкоджений.');
  const json = (s: string) => JSON.parse(new TextDecoder().decode(fromBase64url(s))) as Record<string, unknown>;
  try {
    return { header: json(parts[0]!), payload: json(parts[1]!), signed: `${parts[0]}.${parts[1]}`, signature: fromBase64url(parts[2]!) };
  } catch {
    throw new Error('Токен пошкоджений.');
  }
}

/** Refresh a minute early, so that a request never leaves with a token that dies on the way. */
export const needsRefresh = (expiresAt: number, now: number): boolean => expiresAt - now < 60_000;

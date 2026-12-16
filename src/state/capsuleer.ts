// Logged-in characters and their synchronized data. Tokens live here and in data/sso.ts only.

import { readAccounts, readCharacterData, type Account, type CharacterData, type CloneState } from '../core/capsuleer';
import { dueSections, type SyncRule } from '../core/autosync';
import type { CharacterContext } from '../core/report';
import { readGoal, DEFAULT_GOAL, PLEX_REGION_ID, PLEX_TYPE_ID, type OmegaGoal } from '../core/omega';
import type { CostMethod } from '../core/reconcile';
import { isClientId, needsRefresh, scopesFor } from '../core/sso';
import { BRAND } from '../core/brand';
import { regionOrders, resolvePlaces, syncSection, type Section, SECTION_SCOPES } from '../data/character';
import { beginLogin, finishLogin, isCallback, refreshTokens, revokeToken, SsoError, type Tokens } from '../data/sso';
import { esi, toast, walletStore } from './app';
import { createStore, localStore, persistentStore } from './store';

export const accountsStore = persistentStore<Account[]>('nexora.accounts', [], readAccounts);
export const characterStore = persistentStore<Record<string, CharacterData>>('nexora.characters', {}, (v) => {
  const out: Record<string, CharacterData> = {};
  if (v && typeof v === 'object') for (const x of Object.values(v)) {
    const d = readCharacterData(x);
    if (d) out[d.characterId] = d;
  }
  return out;
});
export const activeStore = localStore<number | null>('nexora.active', (v) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null));

interface SsoPrefs { clientId: string; groups: string[] }
const DEFAULT_GROUPS = ['skills', 'wallet', 'market', 'assets'];
export const ssoPrefs = localStore<SsoPrefs>('nexora.sso', (v) => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  return {
    clientId: typeof r.clientId === 'string' && isClientId(r.clientId) ? r.clientId.trim() : '',
    groups: Array.isArray(r.groups) ? r.groups.filter((g): g is string => typeof g === 'string') : DEFAULT_GROUPS,
  };
});
export const costMethodStore = localStore<CostMethod>('nexora.costMethod', (v) => (v === 'wac' ? 'wac' : 'fifo'));
export interface PlexPrice { ask: number; bid: number | null; at: number }
/** Last PLEX price from the global market (ESI), shown with its age. Refreshed by the minute timer below. */
export const plexPriceStore = localStore<PlexPrice | null>('nexora.plexPrice', (v) => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  const ok = (x: unknown): x is number => typeof x === 'number' && x > 0 && Number.isFinite(x);
  return r && ok(r.ask) && typeof r.at === 'number' && Number.isFinite(r.at) ? { ask: r.ask, bid: ok(r.bid) ? r.bid : null, at: r.at } : null;
});
export const plexLoading = createStore(false);
let plexExpires = 0;

/** Best PLEX sell and buy on the global market. A failed refresh keeps the last price with its age. */
export async function refreshPlex(quiet = false): Promise<void> {
  if (plexLoading.get()) return;
  plexLoading.set(true);
  try {
    const r = await regionOrders(esi, PLEX_REGION_ID, PLEX_TYPE_ID);
    plexExpires = r.expires;
    const sells = r.orders.filter((o) => !o.is_buy_order).map((o) => o.price);
    const buys = r.orders.filter((o) => o.is_buy_order).map((o) => o.price);
    if (sells.length) plexPriceStore.set({ ask: Math.min(...sells), bid: buys.length ? Math.max(...buys) : null, at: r.fetchedAt });
  } catch (e) {
    if (!quiet) toast(e instanceof Error ? e.message : String(e), 'error');
  }
  plexLoading.set(false);
}

/** Checked every minute; ESI renews market orders about every 5 minutes, so a request goes out only once its copy has expired. */
export function plexTick(now = Date.now()): boolean {
  if (!autoSyncStore.get() || document.visibilityState !== 'visible' || !navigator.onLine || now < plexExpires) return false;
  void refreshPlex(true);
  return true;
}
export const omegaStore = localStore<OmegaGoal>('nexora.omega', (v) => (v ? readGoal(v) : DEFAULT_GOAL));

/**
 * The published site has one shared public EVE application, so any player logs in with an own EVE account and
 * registers nothing. The Client ID is public (it is in every login address); the application has no secret here.
 * A build variable may override it; the player may still use an own application under the advanced settings.
 */
const BUILT_IN_CLIENT_ID = String(import.meta.env.VITE_EVE_CLIENT_ID || BRAND.eveClientId || '').trim();
export const clientId = (): string => ssoPrefs.get().clientId || (isClientId(BUILT_IN_CLIENT_ID) ? BUILT_IN_CLIENT_ID : '');
export const builtInClientId = (): boolean => isClientId(BUILT_IN_CLIENT_ID);
/** The address the SSO sends the player back to. Must equal the callback registered for the application. */
export const redirectUri = (): string => `${location.origin}${location.pathname.replace(/index\.html$/, '')}`;

export const authProblem = createStore<string | null>(null);

/** Keeps the wallet of the active character in app state, for the budget modes that follow it. */
function publishWallet(): void {
  const acc = accountsStore.get().find((a) => a.characterId === activeStore.get());
  const b = acc ? characterStore.get()[acc.characterId]?.balance : undefined;
  const prev = walletStore.get();
  if (!acc || !b) {
    if (prev) walletStore.set(null);
    return;
  }
  if (prev && prev.balance === b.value && prev.fetchedAt === b.fetchedAt && prev.character === acc.name) return;
  walletStore.set({ balance: b.value, fetchedAt: b.fetchedAt, character: acc.name });
}

export async function startCapsuleer(): Promise<void> {
  await Promise.all([accountsStore.hydrate(), characterStore.hydrate()]);
  for (const s of [accountsStore, characterStore, activeStore]) s.subscribe(publishWallet);
  publishWallet();
  if (isCallback(location.search)) await completeLogin();
  const active = activeStore.get();
  const accounts = accountsStore.get();
  if (accounts.length && !accounts.some((a) => a.characterId === active)) activeStore.set(accounts[0]!.characterId);
  startAutoSync();
}

export async function login(groups: string[]): Promise<void> {
  const id = clientId();
  if (!id) throw new Error('Не вказано Client ID застосунку EVE.');
  const scopes = scopesFor(groups);
  if (!scopes.length) throw new Error('Виберіть хоча б одну групу даних.');
  ssoPrefs.set((p) => ({ ...p, groups }));
  location.assign(await beginLogin(id, redirectUri(), scopes, sessionStorage));
}

async function completeLogin(): Promise<void> {
  const search = location.search;
  // The code and state must not stay in the address bar or in the history.
  history.replaceState(null, '', `${location.pathname}#/pilot`);
  try {
    saveTokens(await finishLogin(search, sessionStorage));
  } catch (e) {
    authProblem.set(e instanceof Error ? e.message : String(e));
  }
}

function saveTokens(t: Tokens, base?: Account): void {
  const now = Date.now();
  accountsStore.set((list) => {
    const old = base ?? list.find((a) => a.characterId === t.characterId);
    // A character sold to another account keeps its id but changes owner: settings of the old owner are dropped.
    const sameOwner = old && (!old.owner || old.owner === t.owner);
    const next: Account = {
      characterId: t.characterId, name: t.name, scopes: t.scopes, accessToken: t.accessToken, accessExpires: t.expiresAt,
      refreshToken: t.refreshToken, owner: t.owner, addedAt: sameOwner ? old.addedAt : now, cloneState: sameOwner ? old.cloneState : 'unknown', clientId: t.clientId,
    };
    return [...list.filter((a) => a.characterId !== t.characterId), next].sort((a, b) => a.addedAt - b.addedAt);
  });
  if (base === undefined) {
    activeStore.set(t.characterId);
    toast(`Персонаж ${t.name} підключений`);
    void syncCharacter(t.characterId);
  }
}

const refreshing = new Map<number, Promise<string>>();

/**
 * The application a character's tokens belong to. Older logins did not record it: the access token names it in
 * `azp` (our own stored token, read only to pick the id; the SSO verifies the refresh itself).
 */
export function tokenClient(acc: Account): string {
  if (acc.clientId) return acc.clientId;
  try {
    const part = acc.accessToken.split('.')[1] ?? '';
    const azp = (JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { azp?: unknown }).azp;
    if (typeof azp === 'string' && isClientId(azp)) return azp;
  } catch { /* not a JWT: fall back to the current application */ }
  return clientId();
}

/** A valid access token, refreshed when it is about to expire. Simultaneous callers share one refresh. */
export function accessToken(characterId: number): Promise<string> {
  const acc = accountsStore.get().find((a) => a.characterId === characterId);
  if (!acc) return Promise.reject(new Error('Персонаж не підключений.'));
  if (!needsRefresh(acc.accessExpires, Date.now())) return Promise.resolve(acc.accessToken);
  let p = refreshing.get(characterId);
  if (!p) {
    p = (async () => {
      try {
        const t = await refreshTokens(acc.refreshToken, tokenClient(acc));
        if (t.characterId !== characterId) throw new SsoError('state', 'EVE SSO повернув токен іншого персонажа.');
        saveTokens(t, acc);
        return t.accessToken;
      } catch (e) {
        if (e instanceof SsoError && e.kind === 'revoked') authProblem.set(`${acc.name}: ${e.message}`);
        throw e;
      } finally {
        refreshing.delete(characterId);
      }
    })();
    refreshing.set(characterId, p);
  }
  return p;
}

export function setCloneState(characterId: number, cloneState: CloneState): void {
  accountsStore.set((list) => list.map((a) => (a.characterId === characterId ? { ...a, cloneState } : a)));
}

/** Revokes the refresh token at the SSO, then forgets the character and everything synchronized for it. */
export async function logout(characterId: number): Promise<boolean> {
  const acc = accountsStore.get().find((a) => a.characterId === characterId);
  const revoked = acc ? await revokeToken(acc.refreshToken, tokenClient(acc)) : true;
  accountsStore.set((list) => list.filter((a) => a.characterId !== characterId));
  characterStore.set((all) => {
    const { [characterId]: _gone, ...rest } = all;
    return rest;
  });
  if (activeStore.get() === characterId) activeStore.set(accountsStore.get()[0]?.characterId ?? null);
  await Promise.all([accountsStore.flush(), characterStore.flush()]);
  return revoked;
}

export interface SyncState { running: boolean; section: string; errors: string[]; at?: number }
export const syncState = createStore<Record<string, SyncState>>({});

const ALL_SECTIONS: Section[] = ['profile', 'skills', 'location', 'wallet', 'orders', 'assets', 'standings', 'clones', 'industry', 'planets'];
const SECTION_LABELS: Record<Section, string> = { profile: 'профіль', skills: 'навички', location: 'місце', balance: 'баланс', wallet: 'гаманець', orders: 'ордери', assets: 'майно', standings: 'репутація', clones: 'клони', industry: 'промисловість', planets: 'колонії' };

const allowed = (acc: Account, sections: readonly Section[]) => sections.filter((s) => SECTION_SCOPES[s].every((x) => acc.scopes.includes(x)));

/** Manual sync tells the result in a toast; the automatic one stays quiet and keeps errors on the Pilot page. */
export async function syncCharacter(characterId: number, sections: Section[] = ALL_SECTIONS, quiet = false): Promise<void> {
  const acc = accountsStore.get().find((a) => a.characterId === characterId);
  if (!acc || syncState.get()[characterId]?.running) return;
  const set = (s: Partial<SyncState>) => syncState.set((all) => ({ ...all, [characterId]: { running: false, section: '', errors: [], ...all[characterId], ...s } }));
  set({ running: true, errors: [] });
  const ctx = { esi, characterId, scopes: acc.scopes, token: () => accessToken(characterId), now: Date.now };
  const errors: string[] = [];
  for (const section of allowed(acc, sections)) {
    set({ section: SECTION_LABELS[section] });
    try {
      const patch = await syncSection(ctx, section);
      characterStore.set((all) => ({ ...all, [characterId]: { ...(all[characterId] ?? { characterId }), ...patch } }));
    } catch (e) {
      errors.push(`${SECTION_LABELS[section]}: ${e instanceof Error ? e.message : String(e)}`);
      if (e instanceof SsoError && e.kind === 'revoked') break;
    }
  }
  const d = characterStore.get()[characterId];
  if (d) {
    const ids = [
      d.location?.value.systemId, d.location?.value.stationId, d.location?.value.structureId, d.clones?.value.homeLocationId,
      ...(d.orders?.value ?? []).map((o) => o.locationId), ...(d.transactions?.value ?? []).map((t) => t.locationId),
      ...(d.assets?.value ?? []).filter((a) => a.locationType !== 'item').map((a) => a.locationId),
      ...(d.standings?.value ?? []).map((s) => s.fromId),
    ].filter((x): x is number => typeof x === 'number');
    try {
      const places = await resolvePlaces(ctx, ids, d.places ?? {});
      if (Object.keys(places).length) characterStore.set((all) => ({ ...all, [characterId]: { ...all[characterId]!, places: { ...(all[characterId]?.places ?? {}), ...places } } }));
    } catch (e) {
      errors.push(`назви місць: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  set({ running: false, section: '', errors, at: Date.now() });
  if (!quiet || errors.length) toast(errors.length ? `Синхронізація ${acc.name}: помилок ${errors.length}` : `Дані ${acc.name} оновлено`, errors.length ? 'error' : 'ok');
}

// ---------- automatic sync

/**
 * Seconds between automatic requests of each section: the client cache time ESI publishes for its main route
 * (openapi x-client-cache-ttl), so a request never comes before ESI could have anything new. The journal and
 * transactions are cached for an hour, the balance alone for two minutes, so they are separate.
 */
export const AUTO_SYNC: Record<Section, SyncRule> = {
  location: { field: 'location', seconds: 60 },
  skills: { field: 'skills', seconds: 120 },
  balance: { field: 'balance', seconds: 120 },
  industry: { field: 'jobs', seconds: 300 },
  planets: { field: 'colonies', seconds: 600 },
  clones: { field: 'clones', seconds: 600 },
  orders: { field: 'orders', seconds: 1200 },
  wallet: { field: 'journal', seconds: 3600 },
  assets: { field: 'assets', seconds: 3600 },
  standings: { field: 'standings', seconds: 3600 },
  profile: { field: 'info', seconds: 86_400 },
};
export const AUTO_SYNC_TICK = 60_000;
export const autoSyncStore = localStore<boolean>('nexora.autoSync', (v) => v !== false);
const attempts = new Map<number, Partial<Record<Section, number>>>();

/** One tick: the active character, only sections that are due, only while the page is seen and online. */
export function autoSyncTick(now = Date.now()): Section[] {
  if (!autoSyncStore.get() || document.visibilityState !== 'visible' || !navigator.onLine) return [];
  const acc = accountsStore.get().find((a) => a.characterId === activeStore.get());
  if (!acc || syncState.get()[acc.characterId]?.running) return [];
  const tried = attempts.get(acc.characterId) ?? {};
  const due = dueSections(AUTO_SYNC, allowed(acc, Object.keys(AUTO_SYNC) as Section[]), characterStore.get()[acc.characterId] as unknown as Record<string, unknown>, tried, now);
  if (!due.length) return [];
  attempts.set(acc.characterId, { ...tried, ...Object.fromEntries(due.map((s) => [s, now])) });
  void syncCharacter(acc.characterId, due, true);
  return due;
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Starts the minute timer once. A tab that comes back into view or online checks at once. */
export function startAutoSync(): void {
  if (timer !== null) return;
  const tick = () => { autoSyncTick(); plexTick(); };
  timer = setInterval(tick, AUTO_SYNC_TICK);
  document.addEventListener('visibilitychange', tick);
  addEventListener('online', tick);
  tick();
}

/**
 * Trained skills of the active character by name, at the level that works now (an Alpha clone may be
 * capped below the trained level). Null when no character has shared skills.
 */
export function activeSkillLevels(names: readonly string[], nameOf: (id: number) => string): { levels: Record<string, number>; missing: string[]; who: string; at: number } | null {
  const acc = accountsStore.get().find((a) => a.characterId === activeStore.get());
  const sk = acc ? characterStore.get()[acc.characterId]?.skills : undefined;
  if (!acc || !sk) return null;
  const byName = new Map(sk.value.skills.map((s) => [nameOf(s.skillId), s.active]));
  const levels: Record<string, number> = {};
  for (const n of names) levels[n] = byName.get(n) ?? 0;
  // Not trained at all is a real level 0, not missing data.
  return { levels, missing: names.filter((n) => !byName.has(n)), who: acc.name, at: sk.fetchedAt };
}

/** Implants plugged into the active character's current clone, from ESI. Null when they were not shared. */
export function activeImplants(): { ids: number[]; who: string; at: number } | null {
  const acc = accountsStore.get().find((a) => a.characterId === activeStore.get());
  const im = acc ? characterStore.get()[acc.characterId]?.implants : undefined;
  return acc && im ? { ids: im.value, who: acc.name, at: im.fetchedAt } : null;
}

/** The ship the active character sits in now, if location was shared. */
export function activeShip(): { typeId: number; name: string; at: number } | null {
  const acc = accountsStore.get().find((a) => a.characterId === activeStore.get());
  const sh = acc ? characterStore.get()[acc.characterId]?.ship : undefined;
  return sh ? { ...sh.value, at: sh.fetchedAt } : null;
}

/** The active character for an export: identity and where its clone state came from. Never tokens. */
export function reportCharacter(): CharacterContext | null {
  const acc = accountsStore.get().find((a) => a.characterId === activeStore.get());
  if (!acc) return null;
  return {
    name: acc.name, id: acc.characterId, cloneState: acc.cloneState, cloneSource: acc.cloneState === 'unknown' ? 'unknown' : 'player',
    skillsAt: characterStore.get()[acc.characterId]?.skills?.fetchedAt ?? null,
  };
}

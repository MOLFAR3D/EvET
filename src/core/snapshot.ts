// The file NEXORA hands to the Neural Link server. It holds only what the player chose to share
// and never a token: the server cannot act as the character, only read this file and public data.

import { readOperations } from './backup';
import { BRAND } from './brand';
import { readCharacterData, type Account, type CharacterData, type CloneState } from './capsuleer';
import { readGoal, type OmegaGoal } from './omega';
import type { Operation } from './operations';
import type { CostMethod } from './reconcile';
import { sanitizeSettings, type Settings } from './settings';

export const SNAPSHOT_FORMAT = 'nexora-snapshot';
export const SNAPSHOT_VERSION = 1;

export type ShareCategory = 'profile' | 'skills' | 'location' | 'wallet' | 'orders' | 'assets' | 'operations' | 'omega';

export const SHARE_LABELS: Record<ShareCategory, string> = {
  profile: 'Профіль: ім\'я, корпорація, альянс, стан клону',
  skills: 'Навички й черга навчання',
  location: 'Поточне місце й корабель',
  wallet: 'Гаманець: баланс, журнал, угоди',
  orders: 'Ринкові ордери',
  assets: 'Майно',
  operations: 'Журнал операцій',
  omega: 'Ціль Omega',
};

export interface SnapshotCharacter {
  characterId: number;
  name: string;
  cloneState: CloneState;
  data: CharacterData;
}

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: typeof SNAPSHOT_VERSION;
  app: string;
  exportedAt: string;
  categories: ShareCategory[];
  /** True when station, structure and system names and ids were removed. */
  placesHidden: boolean;
  settings: Settings;
  costMethod: CostMethod;
  characters: SnapshotCharacter[];
  operations: Operation[];
  omega: OmegaGoal | null;
}

export interface SnapshotInput {
  accounts: readonly Account[];
  characters: Record<string, CharacterData>;
  settings: Settings;
  costMethod: CostMethod;
  operations: readonly Operation[];
  omega: OmegaGoal;
}

const FIELDS: Record<Exclude<ShareCategory, 'operations' | 'omega'>, (keyof CharacterData)[]> = {
  profile: ['info', 'corporation', 'alliance', 'standings', 'clones'],
  skills: ['skills', 'queue', 'implants', 'attributes'],
  location: ['location', 'ship', 'online'],
  wallet: ['balance', 'journal', 'transactions'],
  orders: ['orders', 'orderHistory'],
  assets: ['assets', 'assetNames'],
};

/** Ids that name a place: stations, structures, systems. */
const placeLike = (id: number) => id >= 30_000_000 && id < 33_000_000 || id >= 60_000_000 && id < 64_000_000 || id > 1e12;

export function buildSnapshot(x: SnapshotInput, categories: readonly ShareCategory[], hidePlaces: boolean, now: number): Snapshot {
  const share = new Set(categories);
  const characters = x.accounts.map((a): SnapshotCharacter => {
    const full = x.characters[a.characterId] ?? { characterId: a.characterId };
    const data: CharacterData = { characterId: a.characterId };
    for (const [cat, keys] of Object.entries(FIELDS) as [ShareCategory, (keyof CharacterData)[]][]) {
      if (!share.has(cat)) continue;
      for (const k of keys) if (full[k] !== undefined) (data as unknown as Record<string, unknown>)[k] = full[k];
    }
    if (full.places) data.places = full.places;
    return { characterId: a.characterId, name: a.name, cloneState: share.has('profile') ? a.cloneState : 'unknown', data: hidePlaces ? hide(data) : data };
  });
  return {
    format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, app: BRAND.version, exportedAt: new Date(now).toISOString(),
    categories: [...share].sort(), placesHidden: hidePlaces, settings: x.settings, costMethod: x.costMethod,
    characters, operations: share.has('operations') ? x.operations.map((o) => (hidePlaces ? { ...o, location: '' } : o)) : [],
    omega: share.has('omega') ? x.omega : null,
  };
}

/** Removes every place: names, ids of stations, structures and systems, the current location. */
function hide(d: CharacterData): CharacterData {
  const out: CharacterData = { ...d };
  delete out.location;
  delete out.places;
  const s = <T>(v: { value: T; fetchedAt: number } | undefined, f: (x: T) => T) => (v ? { ...v, value: f(v.value) } : undefined);
  if (out.orders) out.orders = s(out.orders, (l) => l.map((o) => ({ ...o, locationId: 0 })));
  if (out.orderHistory) out.orderHistory = s(out.orderHistory, (l) => l.map((o) => ({ ...o, locationId: 0 })));
  if (out.transactions) out.transactions = s(out.transactions, (l) => l.map((t) => ({ ...t, locationId: 0 })));
  if (out.journal) out.journal = s(out.journal, (l) => l.map((e) => (e.contextId !== null && placeLike(e.contextId) ? { ...e, contextId: null, contextType: null, description: '' } : { ...e, description: '' })));
  if (out.assets) out.assets = s(out.assets, (l) => l.map((a) => (a.locationType === 'item' ? a : { ...a, locationId: 0, locationType: 'hidden' })));
  if (out.clones) out.clones = s(out.clones, (c) => ({ ...c, homeLocationId: null }));
  return out;
}

/** Reads a snapshot file. Anything that does not check out is dropped; tokens are never accepted. */
export function readSnapshot(v: unknown): Snapshot {
  if (!v || typeof v !== 'object') throw new Error('Знімок не є об\'єктом JSON.');
  const r = v as Record<string, unknown>;
  if (r.format !== SNAPSHOT_FORMAT) throw new Error('Це не знімок NEXORA.');
  if (r.version !== SNAPSHOT_VERSION) throw new Error(`Версія знімка ${String(r.version)} не підтримується.`);
  const cats = Array.isArray(r.categories) ? r.categories.filter((c): c is ShareCategory => typeof c === 'string' && Object.hasOwn(SHARE_LABELS, c)) : [];
  const characters = (Array.isArray(r.characters) ? r.characters : []).flatMap((c): SnapshotCharacter[] => {
    if (!c || typeof c !== 'object') return [];
    const x = c as Record<string, unknown>;
    const data = readCharacterData(x.data);
    if (!data || typeof x.name !== 'string' || data.characterId !== x.characterId) return [];
    return [{ characterId: data.characterId, name: x.name.slice(0, 100), cloneState: x.cloneState === 'alpha' || x.cloneState === 'omega' ? x.cloneState : 'unknown', data }];
  });
  return {
    format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, app: typeof r.app === 'string' ? r.app.slice(0, 40) : '?',
    exportedAt: typeof r.exportedAt === 'string' && Number.isFinite(Date.parse(r.exportedAt)) ? r.exportedAt : new Date(0).toISOString(),
    categories: cats, placesHidden: r.placesHidden === true, settings: sanitizeSettings(r.settings), costMethod: r.costMethod === 'wac' ? 'wac' : 'fifo',
    characters, operations: cats.includes('operations') ? readOperations(r.operations) : [], omega: cats.includes('omega') && r.omega ? readGoal(r.omega) : null,
  };
}

/** Text that must never appear in a snapshot. Checked before the file is written. */
export function assertNoSecrets(text: string): void {
  if (/accessToken|refreshToken|access_token|refresh_token|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(text)) throw new Error('Знімок містить щось схоже на токен. Запис скасовано.');
}

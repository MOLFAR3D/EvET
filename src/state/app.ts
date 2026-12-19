import { useMemo } from 'react';
import { analyze, type Analysis } from '../core/analyze';
import { makeBackup, readBackup, readBasket, readJournal, readOperations, readQueue, readWatchlist } from '../core/backup';
import { BRAND, STORAGE } from '../core/brand';
import { itemFromAnalysis, type BasketItem } from '../core/basket';
import { effectiveBudget, withBudget, type BudgetResult, type WalletBalance } from '../core/capital';
import { DEFAULT_FILTERS, passes, prefilter, type Candidate, type DiscoverFilters, type PrefilterResult } from '../core/discover';
import type { Experiment } from '../core/journal';
import { EMPTY_NOTES, readLedgerNotes, type LedgerNotes } from '../core/ledger';
import { GAS_SITES } from '../core/intel/gas';
import { BURSTS, type BoostInput, CRYSTAL_GRADES, type CrystalGrade, GAS_KINDS, GAS_MODULES, ICE_MODULES, ICE_UPGRADES, MINING_IMPLANTS, MINING_RIGS, MINING_SHIPS, MINING_UPGRADES, ORE_KINDS, ORE_MODULES, type GasKind, type OreKind } from '../core/mining';
import type { Operation } from '../core/operations';
import type { PlannedOrder } from '../core/orderGen';
import type { ParseResult } from '../core/parseList';
import { Sde, type SdeFile } from '../core/sde';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from '../core/settings';
import type { BookEntry, HistoryEntry, Hub } from '../core/types';
import type { WatchItem } from '../core/watch';
import { cacheClear, cachePrune } from '../data/db';
import { EsiClient, EsiError, isAbort } from '../data/esi';
import { MarketData } from '../data/market';
import type { ScanProgress, Snapshot } from '../data/scan';
import type { ScanMessage } from '../data/scan.worker';
import { createStore, localStore, persistentStore, useStore } from './store';

// ---------- persistent player data

export const settingsStore = localStore<Settings>(STORAGE.settings, sanitizeSettings);
/** Wallet of the active character. Set by state/capsuleer.ts, which knows the characters. */
export const walletStore = createStore<WalletBalance | null>(null);
/** The trading budget all market pages use, see core/capital.ts. */
export const budgetStore = createStore<BudgetResult>(effectiveBudget(settingsStore.get(), null));
/** Settings with the effective budget. Market pages read this; only the settings page edits settingsStore. */
export const tradeSettingsStore = createStore<Settings>(settingsStore.get());
const recomputeBudget = () => {
  const b = effectiveBudget(settingsStore.get(), walletStore.get());
  const prev = budgetStore.get();
  if (prev.budget !== b.budget || prev.source !== b.source || prev.note !== b.note || prev.fetchedAt !== b.fetchedAt) budgetStore.set(b);
  tradeSettingsStore.set(withBudget(settingsStore.get(), budgetStore.get()));
};
settingsStore.subscribe(recomputeBudget);
walletStore.subscribe(recomputeBudget);
export const basketStore = persistentStore<BasketItem[]>('basket', [], readBasket);
export const queueStore = persistentStore<PlannedOrder[]>('queue', [], readQueue);
export const journalStore = persistentStore<Experiment[]>('journal', [], readJournal);
export const operationStore = persistentStore<Operation[]>('operations', [], readOperations);
export const watchStore = persistentStore<WatchItem[]>('watchlist', [], readWatchlist);
/** What the player confirmed about the money: activities and where missing units went (core/ledger.ts). */
export const ledgerNotesStore = persistentStore<LedgerNotes>('ledgerNotes', EMPTY_NOTES, readLedgerNotes);

const readIds = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isSafeInteger(x) && (x as number) > 0) : []);
/** Recently analyzed items, newest first. */
export const recentStore = persistentStore<number[]>('recent', [], readIds);
/** Loot pasted by the player for valuation. */
export const lootText = persistentStore<string>('lootText', '', (v) => (typeof v === 'string' ? v : ''));
export interface MiningPrefs {
  oreKind: OreKind;
  gasKind: GasKind;
  shipId: number;
  moduleId: number;
  /** Null: as many as the ship has turrets. */
  count: number | null;
  upgrades: number[];
  /** Missing skills start at the Alpha limit. */
  skills: Record<string, number>;
  oreId: number;
  gasShipId: number;
  gasModuleId: number;
  /** Null: as many as the skill and the ship allow. */
  gasCount: number | null;
  gasSiteId: string;
  /** Gas sites shown: one kind or all. */
  gasFilter: GasKind | 'all';
  iceModuleId: number;
  iceUpgrades: number[];
  /** Implants chosen by hand, for every kind of work: they share slots as in one clone. */
  implants: number[];
  rigs: number[];
  /** Skills and implants of the active character, kept up to date by the automatic sync. */
  fromCharacter: boolean;
  /** Fleet boost shared by the ore, ice and gas pages. Off: no booster in the fleet. */
  boost: BoostPrefs;
  /** Crystal grade loaded into modulated modules; the family follows the ore. Empty: no crystal. */
  crystal: CrystalGrade | '';
}

export interface BoostPrefs extends BoostInput {
  on: boolean;
}
export const DEFAULT_BOOST: BoostPrefs = { on: false, shipId: BURSTS.ships[1]!.id, shipLevel: 0, directorLevel: 0, t2: false, mindlink: false, core: 0, optimization: true, efficiency: false, manualCycle: null };
const readBoost = (v: unknown): BoostPrefs => {
  const r = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof BoostPrefs, unknown>>;
  const lv = (x: unknown) => (Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 5 ? (x as number) : 0);
  const d = DEFAULT_BOOST;
  return {
    on: r.on === true,
    shipId: r.shipId === 0 || BURSTS.ships.some((x) => x.id === r.shipId) ? (r.shipId as number) : d.shipId,
    shipLevel: lv(r.shipLevel), directorLevel: lv(r.directorLevel),
    t2: r.t2 === true, mindlink: r.mindlink === true,
    core: r.core === 1 || r.core === 2 ? r.core : 0,
    optimization: r.optimization !== false, efficiency: r.efficiency === true,
    manualCycle: typeof r.manualCycle === 'number' && Number.isFinite(r.manualCycle) && r.manualCycle >= 0 && r.manualCycle <= 90 ? r.manualCycle : null,
  };
};
const DEFAULT_MINING: MiningPrefs = {
  oreKind: 'classic', gasKind: 'mykoserocin', shipId: MINING_SHIPS[0]!.id, moduleId: ORE_MODULES[0]!.id, count: null, upgrades: [], skills: {}, oreId: 0,
  gasShipId: MINING_SHIPS[0]!.id, gasModuleId: GAS_MODULES[0]!.id, gasCount: null, gasSiteId: GAS_SITES[0]!.id, gasFilter: 'all',
  iceModuleId: ICE_MODULES[0]!.id, iceUpgrades: [], implants: [], rigs: [], fromCharacter: true, boost: DEFAULT_BOOST, crystal: 'A2',
};
const level = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5;
/** Choices of the ore and gas pages. Only known values survive a read. */
export function readMiningPrefs(v: unknown): MiningPrefs {
  const r = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof MiningPrefs, unknown>>;
  const skills = r.skills && typeof r.skills === 'object' ? Object.fromEntries(Object.entries(r.skills).filter(([, x]) => level(x))) as Record<string, number> : {};
  return {
    oreKind: ORE_KINDS.includes(r.oreKind as OreKind) ? (r.oreKind as OreKind) : DEFAULT_MINING.oreKind,
    gasKind: GAS_KINDS.includes(r.gasKind as GasKind) ? (r.gasKind as GasKind) : DEFAULT_MINING.gasKind,
    shipId: MINING_SHIPS.some((x) => x.id === r.shipId) ? (r.shipId as number) : DEFAULT_MINING.shipId,
    moduleId: ORE_MODULES.some((x) => x.id === r.moduleId) ? (r.moduleId as number) : DEFAULT_MINING.moduleId,
    count: Number.isInteger(r.count) && (r.count as number) >= 0 && (r.count as number) <= 8 ? (r.count as number) : null,
    upgrades: readIds(r.upgrades).filter((id) => MINING_UPGRADES.some((u) => u.id === id)).slice(0, 3),
    iceModuleId: ICE_MODULES.some((x) => x.id === r.iceModuleId) ? (r.iceModuleId as number) : DEFAULT_MINING.iceModuleId,
    iceUpgrades: readIds(r.iceUpgrades).filter((id) => ICE_UPGRADES.some((u) => u.id === id)).slice(0, 3),
    skills,
    oreId: Number.isSafeInteger(r.oreId) ? (r.oreId as number) : 0,
    gasShipId: MINING_SHIPS.some((x) => x.id === r.gasShipId) ? (r.gasShipId as number) : DEFAULT_MINING.gasShipId,
    gasModuleId: GAS_MODULES.some((x) => x.id === r.gasModuleId) ? (r.gasModuleId as number) : DEFAULT_MINING.gasModuleId,
    gasCount: Number.isInteger(r.gasCount) && (r.gasCount as number) >= 0 && (r.gasCount as number) <= 8 ? (r.gasCount as number) : null,
    gasSiteId: GAS_SITES.some((x) => x.id === r.gasSiteId) ? (r.gasSiteId as string) : DEFAULT_MINING.gasSiteId,
    implants: readIds(r.implants).filter((id) => MINING_IMPLANTS.some((x) => x.id === id)).slice(0, 10),
    rigs: readIds(r.rigs).filter((id) => MINING_RIGS.some((x) => x.id === id)).slice(0, 3),
    fromCharacter: r.fromCharacter !== false,
    boost: readBoost(r.boost),
    crystal: r.crystal === '' || CRYSTAL_GRADES.includes(r.crystal as CrystalGrade) ? (r.crystal as CrystalGrade | '') : 'A2',
    gasFilter: r.gasFilter === 'all' || GAS_KINDS.includes(r.gasFilter as GasKind) ? (r.gasFilter as GasKind | 'all') : 'all',
  };
}
export const miningStore = localStore<MiningPrefs>(STORAGE.mining, readMiningPrefs);
/** Query of the reference search, shared between the command center and the exploration page. */
export const refQuery = createStore('');
/** Search of the gas site list, also filled from the reference search. */
export const gasQuery = createStore('');
/** Opens the gas site list on one site, whatever filter was left there. */
export function focusGasSite(name: string): void {
  gasQuery.set(name);
  miningStore.set((x) => ({ ...x, gasFilter: 'all' }));
}
export const scannerText = persistentStore<string>('scannerText', '', (v) => (typeof v === 'string' ? v : ''));

interface SavedDiscovery {
  stationId: number;
  ids: number[];
  at: number;
}
const savedDiscovery = persistentStore<SavedDiscovery | null>('discovery', null, (v) => {
  const r = v as SavedDiscovery | null;
  return r && typeof r.at === 'number' && typeof r.stationId === 'number' ? { stationId: r.stationId, at: r.at, ids: readIds(r.ids) } : null;
});
export const filterStore = localStore<DiscoverFilters>(STORAGE.filters, (v) => {
  const out: Record<string, unknown> = { ...DEFAULT_FILTERS };
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k in out && typeof x === typeof out[k]) out[k] = x;
  return out as unknown as DiscoverFilters;
});

// ---------- session

export interface MarketInput {
  book: BookEntry;
  history: HistoryEntry | null;
  /** Filled when the newest attempt failed and older data is shown. */
  problem?: string;
}

export const marketStore = createStore<ReadonlyMap<number, MarketInput>>(new Map());
export const clock = createStore(Date.now());

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}
export const toasts = createStore<Toast[]>([]);
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'ok'): void {
  const id = ++toastId;
  toasts.set((t) => [...t.slice(-3), { id, text, kind }]);
  setTimeout(() => toasts.set((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 3500);
}

export interface ApiStatus {
  state: 'unknown' | 'online' | 'offline';
  text: string;
  at: number;
}
export const apiStatus = createStore<ApiStatus>({ state: 'unknown', text: 'Перевіряємо ESI', at: 0 });

let sdeInstance: Sde | null = null;
export function sde(): Sde {
  if (!sdeInstance) throw new Error('Static data is not loaded yet');
  return sdeInstance;
}

export const esi = new EsiClient({ historyPerMinute: settingsStore.get().historyPerMinute });
export const market = new MarketData(esi);
settingsStore.subscribe(() => {
  esi.historyPerMinute = settingsStore.get().historyPerMinute;
});

export const currentHub = (): Hub => sde().hub(settingsStore.get().stationId);

// ---------- start

/** The version the player last saw; null before the first run. After an update NEXORA points once to «Що нового». */
export const seenVersion = localStore<string | null>('nexora.seenVersion', (v) => (typeof v === 'string' && v.length < 40 ? v : null));

export async function start(): Promise<void> {
  if (seenVersion.get() === null) seenVersion.set(BRAND.version);
  const r = await fetch(`${import.meta.env.BASE_URL}sde.json`);
  if (!r.ok) throw new Error(`Не вдалося завантажити довідник предметів (HTTP ${r.status}).`);
  sdeInstance = new Sde((await r.json()) as SdeFile);
  await Promise.all([basketStore, queueStore, journalStore, operationStore, watchStore, ledgerNotesStore, recentStore, scannerText, lootText, savedDiscovery].map((s) => s.hydrate()));
  setInterval(() => clock.set(Date.now()), 30_000);
  setInterval(() => document.visibilityState === 'visible' && void checkApi(), 5 * 60_000);
  void checkApi();
  void cachePrune(settingsStore.get().cacheDays * 86_400_000).catch(() => undefined);
  // Market data belongs to one station.
  let station = settingsStore.get().stationId;
  settingsStore.subscribe(() => {
    const next = settingsStore.get().stationId;
    if (next === station) return;
    station = next;
    cancelDiscovery();
    cancelBatch();
    marketStore.set(new Map());
    discovery.set(IDLE_DISCOVERY);
    batch.set((b) => ({ ...b, ids: [] }));
    void loadCached();
  });
  await loadCached();
}

export async function checkApi(): Promise<void> {
  try {
    const r = await esi.get<{ players: number }>('/status');
    apiStatus.set({ state: 'online', text: `ESI працює, пілотів онлайн: ${r.data?.players.toLocaleString('uk-UA') ?? '—'}`, at: Date.now() });
  } catch (e) {
    noteError(e);
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
function noteError(e: unknown) {
  if (isAbort(e) || (e instanceof EsiError && (e.kind === 'not-found' || e.kind === 'client'))) return;
  apiStatus.set({ state: 'offline', text: errorText(e), at: Date.now() });
}
function noteSuccess() {
  if (apiStatus.get().state !== 'online') void checkApi();
}

/** Shows what is already on disk. Costs no requests and works offline. */
async function loadCached(): Promise<void> {
  const hub = currentHub();
  const saved = savedDiscovery.get();
  const ids = new Set([...basketStore.get().map((b) => b.typeId), ...watchStore.get().map((w) => w.typeId), ...recentStore.get(), ...(saved?.stationId === hub.stationId ? saved.ids : [])]);
  const found = new Map<number, MarketInput>();
  const snapshot = await market.loadSnapshot(hub.stationId).catch(() => null);
  for (const id of ids) {
    const book = await market.cachedBook(hub, id).catch(() => null);
    if (book) found.set(id, { book, history: await market.cachedHistory(hub.regionId, id).catch(() => null) });
  }
  if (currentHub().stationId !== hub.stationId) return;
  marketStore.set((m) => new Map([...found, ...m]));
  if (snapshot) snapshotInfo.set(infoOf(snapshot));
  else snapshotInfo.set(null);
  if (saved?.stationId === hub.stationId && discovery.get().phase === 'idle')
    discovery.set({ ...IDLE_DISCOVERY, ids: saved.ids.filter((id) => found.has(id)), at: saved.at, restored: true });
}

// ---------- analyses

const analysisCache = new Map<number, { input: MarketInput; settings: Settings; tick: number; result: Analysis }>();

function analysisOf(id: number, input: MarketInput, settings: Settings, now: number): Analysis {
  const hit = analysisCache.get(id);
  if (hit && hit.input === input && hit.settings === settings && hit.tick === now) return hit.result;
  const result = analyze(id, input.book, input.history, settings, now);
  analysisCache.set(id, { input, settings, tick: now, result });
  return result;
}

export function getAnalysis(id: number): Analysis | null {
  const input = marketStore.get().get(id);
  return input ? analysisOf(id, input, tradeSettingsStore.get(), clock.get()) : null;
}

/** Analyses of the listed items that have data. */
export function useAnalyses(ids: readonly number[]): ReadonlyMap<number, Analysis> {
  const data = useStore(marketStore);
  const settings = useStore(tradeSettingsStore);
  const now = useStore(clock);
  return useMemo(() => {
    const out = new Map<number, Analysis>();
    for (const id of ids) {
      const input = data.get(id);
      if (input) out.set(id, analysisOf(id, input, settings, now));
    }
    return out;
  }, [ids, data, settings, now]);
}

// Results arrive many per second, the screen is updated a few times per second.
let pending = new Map<number, MarketInput>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
function flushInputs() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (pending.size === 0) return;
  const add = pending;
  pending = new Map();
  marketStore.set((m) => new Map([...m, ...add]));
}
function putInput(id: number, input: MarketInput) {
  pending.set(id, input);
  flushTimer ??= setTimeout(flushInputs, 300);
}

function remember(ids: number[]) {
  recentStore.set((r) => [...new Set([...ids, ...r])].slice(0, 60));
}

/** Loads the order book and history of one item, cache first. */
export async function loadItem(id: number, signal?: AbortSignal): Promise<MarketInput> {
  const hub = currentHub();
  try {
    const b = await market.book(hub, id, signal);
    const problems = b.staleReason ? [b.staleReason] : [];
    let history: HistoryEntry | null = null;
    try {
      const h = await market.history(hub.regionId, id, signal);
      history = h.entry;
      if (h.staleReason) problems.push(h.staleReason);
    } catch (e) {
      if (isAbort(e)) throw e;
      // The order book alone is still useful, the missing history is reported.
      problems.push(`Історія: ${errorText(e)}`);
      noteError(e);
    }
    const input: MarketInput = { book: b.entry, history, ...(problems.length ? { problem: problems.join(' ') } : {}) };
    if (hub.stationId === currentHub().stationId) putInput(id, input);
    if (!problems.length) noteSuccess();
    else if (b.staleReason) apiStatus.set({ state: 'offline', text: b.staleReason, at: Date.now() });
    return input;
  } catch (e) {
    noteError(e);
    throw e;
  }
}

// ---------- batch analysis: scanner, basket and watchlist refresh

export interface Batch {
  running: boolean;
  owner: 'scanner' | 'basket' | 'watchlist' | 'overview' | 'ore' | 'gas' | 'loot' | 'assets' | 'industry' | 'fleet' | 'missions' | null;
  done: number;
  total: number;
  /** Items of the last scanner run, in input order. */
  ids: number[];
  errors: { id: number; text: string }[];
  parsed: ParseResult | null;
}
export const batch = createStore<Batch>({ running: false, owner: null, done: 0, total: 0, ids: [], errors: [], parsed: null });
let batchAbort: AbortController | null = null;

export function cancelBatch(): void {
  batchAbort?.abort();
}

export async function runBatch(ids: number[], owner: NonNullable<Batch['owner']>, parsed?: ParseResult): Promise<void> {
  batchAbort?.abort();
  const control = new AbortController();
  batchAbort = control;
  batch.set((b) => ({ ...b, running: true, owner, done: 0, total: ids.length, errors: [], ...(parsed ? { parsed, ids } : {}) }));
  const mine = () => batchAbort === control;
  await Promise.all(ids.map(async (id) => {
    try {
      await loadItem(id, control.signal);
    } catch (e) {
      if (!isAbort(e) && mine()) batch.set((b) => ({ ...b, errors: [...b.errors, { id, text: errorText(e) }] }));
    }
    if (mine()) batch.set((b) => ({ ...b, done: b.done + 1 }));
  }));
  if (!mine()) return;
  flushInputs();
  if (owner === 'scanner') remember(ids);
  batch.set((b) => ({ ...b, running: false }));
  if (!control.signal.aborted && owner !== 'scanner') {
    const { errors } = batch.get();
    toast(errors.length ? `Оновлено, помилок: ${errors.length}` : 'Ринкові дані оновлено', errors.length ? 'error' : 'ok');
  }
}

/** Puts locally saved data of the listed items on the screen. Costs no requests. */
export async function showCached(ids: readonly number[]): Promise<void> {
  const hub = currentHub();
  await Promise.all(ids.filter((id) => !marketStore.get().has(id)).map(async (id) => {
    const book = await market.cachedBook(hub, id).catch(() => null);
    if (!book) return;
    const history = await market.cachedHistory(hub.regionId, id).catch(() => null);
    if (hub.stationId === currentHub().stationId && !marketStore.get().has(id)) putInput(id, { book, history });
  }));
  flushInputs();
}

/**
 * Prices of many items: all order books first, so values appear within seconds, then the slower history.
 * Only `withHistory` items spend the history limit.
 */
export async function loadPrices(ids: readonly number[], owner: NonNullable<Batch['owner']>, withHistory: readonly number[] = ids): Promise<void> {
  batchAbort?.abort();
  const control = new AbortController();
  batchAbort = control;
  const hub = currentHub();
  const { signal } = control;
  const mine = () => batchAbort === control;
  const step = (id: number, error?: unknown) => {
    if (!mine()) return;
    batch.set((b) => ({ ...b, done: b.done + 1, errors: error === undefined ? b.errors : [...b.errors, { id, text: errorText(error) }] }));
  };
  batch.set((b) => ({ ...b, running: true, owner, done: 0, total: ids.length + withHistory.length, errors: [] }));
  const books = new Map<number, MarketInput>();
  await Promise.all(ids.map(async (id) => {
    try {
      const b = await market.book(hub, id, signal);
      const input: MarketInput = { book: b.entry, history: await market.cachedHistory(hub.regionId, id).catch(() => null), ...(b.staleReason ? { problem: b.staleReason } : {}) };
      books.set(id, input);
      if (!signal.aborted) putInput(id, input);
      step(id, b.staleReason);
    } catch (e) {
      if (isAbort(e)) return;
      noteError(e);
      step(id, e);
    }
  }));
  flushInputs();
  await Promise.all(withHistory.map(async (id) => {
    if (signal.aborted) return;
    const input = books.get(id);
    if (!input) return step(id);
    try {
      const h = await market.history(hub.regionId, id, signal);
      if (!signal.aborted) putInput(id, { ...input, history: h.entry, ...(h.staleReason ? { problem: h.staleReason } : {}) });
      step(id, h.staleReason);
    } catch (e) {
      if (isAbort(e)) return;
      noteError(e);
      step(id, e);
    }
  }));
  if (!mine()) return;
  flushInputs();
  batch.set((b) => ({ ...b, running: false }));
  if (signal.aborted) return;
  const { errors } = batch.get();
  if (!errors.length) noteSuccess();
  toast(errors.length ? `Ціни оновлено, помилок: ${errors.length}` : 'Ціни оновлено', errors.length ? 'error' : 'ok');
}

// ---------- opportunity discovery

export interface SnapshotInfo {
  orders: number;
  pages: number;
  missing: number;
  mixed: boolean;
  fetchedAt: number;
  lastModified: number;
  expires: number;
}
export const snapshotInfo = createStore<SnapshotInfo | null>(null);
const infoOf = (s: Snapshot): SnapshotInfo => ({
  orders: s.orders, pages: s.pages, missing: s.missingPages.length, mixed: s.mixed, fetchedAt: s.fetchedAt, lastModified: s.lastModified, expires: s.expires,
});

export interface Discovery {
  phase: 'idle' | 'orders' | 'history' | 'done' | 'error';
  scan: ScanProgress | null;
  pre: Pick<PrefilterResult, 'rejected' | 'scanned'> | null;
  queue: Candidate[];
  /** How many candidates from the queue were taken for history. */
  taken: number;
  historyDone: number;
  historyTotal: number;
  failed: number;
  ids: number[];
  error: string | null;
  at: number | null;
  restored: boolean;
}
const IDLE_DISCOVERY: Discovery = {
  phase: 'idle', scan: null, pre: null, queue: [], taken: 0, historyDone: 0, historyTotal: 0, failed: 0, ids: [], error: null, at: null, restored: false,
};
export const discovery = createStore<Discovery>(IDLE_DISCOVERY);
let discoveryAbort: AbortController | null = null;

export const discoveryRunning = (d: Discovery) => d.phase === 'orders' || d.phase === 'history';

export function cancelDiscovery(): void {
  if (!discoveryAbort) return;
  discoveryAbort.abort();
  discoveryAbort = null;
  flushInputs();
  discovery.set((d) => (discoveryRunning(d) ? { ...d, phase: d.ids.length ? 'done' : 'idle' } : d));
}

function scanInWorker(hub: Hub, signal: AbortSignal, onProgress: (p: ScanProgress) => void = (p) => discovery.set((d) => ({ ...d, scan: p }))): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../data/scan.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      worker.terminate();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', stop, { once: true });
    const finish = (f: () => void) => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      f();
    };
    worker.onmessage = (e: MessageEvent<ScanMessage>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.progress);
      else if (m.type === 'done') finish(() => resolve(m.snapshot));
      else finish(() => reject(new Error(m.message)));
    };
    worker.onerror = (e) => finish(() => reject(new Error(e.message || 'Фоновий процес сканування не запустився.')));
    worker.postMessage(hub);
  });
}

/** Full order book of the current hub's region: the saved scan when it is still valid, a new scan otherwise. */
export async function ensureSnapshot(signal: AbortSignal, onProgress: (p: ScanProgress) => void): Promise<Snapshot> {
  const hub = currentHub();
  let snapshot = await market.loadSnapshot(hub.stationId);
  if (!snapshot || snapshot.expires <= Date.now() || snapshot.missingPages.length > 0) {
    snapshot = await scanInWorker(hub, signal, onProgress);
    await market.saveSnapshot(snapshot);
    noteSuccess();
  }
  snapshotInfo.set(infoOf(snapshot));
  return snapshot;
}

export async function startDiscovery(): Promise<void> {
  discoveryAbort?.abort();
  const control = new AbortController();
  discoveryAbort = control;
  const hub = currentHub();
  discovery.set({ ...IDLE_DISCOVERY, phase: 'orders' });
  try {
    let snapshot = await market.loadSnapshot(hub.stationId);
    if (!snapshot || snapshot.expires <= Date.now() || snapshot.missingPages.length > 0) {
      snapshot = await scanInWorker(hub, control.signal);
      await market.saveSnapshot(snapshot);
      noteSuccess();
    }
    if (control.signal.aborted) return;
    snapshotInfo.set(infoOf(snapshot));
    const pre = prefilter(snapshot.books, sde(), tradeSettingsStore.get(), filterStore.get());
    discovery.set((d) => ({ ...d, pre: { rejected: pre.rejected, scanned: pre.scanned }, queue: pre.candidates, at: Date.now() }));
    await historyStage(hub, control);
  } catch (e) {
    if (isAbort(e) || control.signal.aborted) return;
    noteError(e);
    discovery.set((d) => ({ ...d, phase: 'error', error: errorText(e) }));
  }
}

/** Next portion of candidates after the first one. */
export async function continueDiscovery(): Promise<void> {
  const d = discovery.get();
  if (discoveryRunning(d) || d.taken >= d.queue.length) return;
  const control = new AbortController();
  discoveryAbort = control;
  await historyStage(currentHub(), control);
}

async function historyStage(hub: Hub, control: AbortController): Promise<void> {
  const { queue, taken } = discovery.get();
  const part = queue.slice(taken, taken + settingsStore.get().historyBatch);
  discovery.set((d) => ({ ...d, phase: 'history', historyDone: 0, historyTotal: part.length, failed: 0 }));
  await Promise.all(part.map(async ({ typeId }) => {
    let failed = 0;
    let added = false;
    try {
      const book = await market.cachedBook(hub, typeId);
      const h = await market.history(hub.regionId, typeId, control.signal);
      if (control.signal.aborted) return;
      if (book) {
        putInput(typeId, { book, history: h.entry, ...(h.staleReason ? { problem: h.staleReason } : {}) });
        added = true;
      }
    } catch (e) {
      if (isAbort(e)) return;
      noteError(e);
      failed = 1;
    }
    discovery.set((d) => ({ ...d, historyDone: d.historyDone + 1, failed: d.failed + failed, taken: d.taken + 1, ids: added && !d.ids.includes(typeId) ? [...d.ids, typeId] : d.ids }));
  }));
  if (control.signal.aborted) return;
  flushInputs();
  discovery.set((d) => ({ ...d, phase: 'done' }));
  savedDiscovery.set({ stationId: hub.stationId, ids: discovery.get().ids, at: Date.now() });
}

/** Discovered items that pass the current filters, best first. */
export function useOpportunities(): Analysis[] {
  const d = useStore(discovery);
  const filters = useStore(filterStore);
  const settings = useStore(tradeSettingsStore);
  const analyses = useAnalyses(d.ids);
  return useMemo(
    () => [...analyses.values()].filter((a) => passes(a, filters, settings)).sort((x, y) => y.score.total - x.score.total || x.typeId - y.typeId),
    [analyses, filters, settings],
  );
}

// ---------- actions

export function addToBasket(a: Analysis): void {
  const name = sde().name(a.typeId);
  if (basketStore.get().some((i) => i.typeId === a.typeId)) {
    toast(`${name} уже в кошику`);
    return;
  }
  basketStore.set((b) => [...b, itemFromAnalysis(a, name, tradeSettingsStore.get(), Date.now())]);
  toast(a.rec.worthwhile ? `${name} додано до кошика` : `${name} додано, але пара зараз не дає мінімального ROI`, a.rec.worthwhile ? 'ok' : 'error');
}

export function putInBasket(item: BasketItem): void {
  basketStore.set((b) => (b.some((i) => i.typeId === item.typeId) ? b.map((i) => (i.typeId === item.typeId ? item : i)) : [...b, item]));
}

export function toggleWatch(typeId: number): void {
  const name = sde().name(typeId);
  const has = watchStore.get().some((w) => w.typeId === typeId);
  watchStore.set((l) => (has ? l.filter((w) => w.typeId !== typeId) : [...l, { typeId, name, targetBuy: null, targetSell: null, note: '', addedAt: Date.now() }]));
  toast(has ? `${name} прибрано зі списку спостереження` : `${name} у списку спостереження`);
}

export function rememberItem(id: number): void {
  remember([id]);
}

export async function clearMarketCache(): Promise<void> {
  cancelDiscovery();
  cancelBatch();
  await cacheClear();
  market.forget();
  analysisCache.clear();
  marketStore.set(new Map());
  snapshotInfo.set(null);
  discovery.set(IDLE_DISCOVERY);
  savedDiscovery.set(null);
  batch.set((b) => ({ ...b, ids: [], parsed: null }));
}

export const backupNow = () =>
  makeBackup({ settings: settingsStore.get(), basket: basketStore.get(), queue: queueStore.get(), journal: journalStore.get(), watchlist: watchStore.get(), operations: operationStore.get(), ledgerNotes: ledgerNotesStore.get() }, Date.now());

export async function restoreBackup(text: string): Promise<void> {
  const b = readBackup(text);
  settingsStore.set(b.settings);
  basketStore.set(b.basket);
  queueStore.set(b.queue);
  journalStore.set(b.journal);
  watchStore.set(b.watchlist);
  if (b.ledgerNotes) ledgerNotesStore.set(b.ledgerNotes);
  operationStore.set(b.operations);
  await Promise.all([basketStore, queueStore, journalStore, watchStore, operationStore].map((s) => s.flush()));
  await loadCached();
}

export function resetSettings(): void {
  settingsStore.set(structuredClone(DEFAULT_SETTINGS));
}

// ---------- routing

export interface Route {
  page: string;
  arg: string;
}
const readRoute = (): Route => {
  const [page = '', arg = ''] = location.hash.replace(/^#\/?/, '').split('/');
  return { page: page || 'overview', arg: decodeURIComponent(arg) };
};
export const route = createStore<Route>(typeof location === 'undefined' ? { page: 'overview', arg: '' } : readRoute());
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => {
  route.set(readRoute());
  window.scrollTo(0, 0);
});
export const go = (page: string, arg: string | number = ''): void => {
  location.hash = `#/${page}${arg === '' ? '' : `/${arg}`}`;
};

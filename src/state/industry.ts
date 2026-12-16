// Industry state: the static data file (loaded on first use), CCP adjusted prices, cost indices,
// the player's settings and price lookups built from the market data already on screen.
import { unitProceeds, type Mode } from '../core/finance';
import { NPC_STATION, readIndustry, type Facility, type Industry, type PriceOf } from '../core/industry';
import { REFINERY_KINDS, type Refinery } from '../core/refining';
import type { TypeBook } from '../core/types';
import { cacheGet, cacheSet } from '../data/db';
import { isAbort } from '../data/esi';
import { fetchAdjustedPrices, fetchCostIndices, type CostActivity } from '../data/industry';
import { esi, marketStore, sde, settingsStore } from './app';
import { activeStore, characterStore } from './capsuleer';
import { createStore, localStore } from './store';

// ---------- static data

export const industryStore = createStore<Industry | null>(null);
export const industryError = createStore<string | null>(null);
let loading: Promise<Industry> | null = null;

/** Loads public/industry.json once. It is about 1.5 MB, so only industry pages ask for it. */
export function loadIndustry(): Promise<Industry> {
  if (!loading) {
    loading = (async () => {
      const r = await fetch(`${import.meta.env.BASE_URL}industry.json`);
      if (!r.ok) throw new Error(`Не вдалося завантажити промислові дані (HTTP ${r.status}).`);
      const ind = readIndustry(await r.json());
      industryStore.set(ind);
      industryError.set(null);
      return ind;
    })().catch((e: unknown) => {
      loading = null;
      industryError.set(e instanceof Error ? e.message : String(e));
      throw e;
    });
  }
  return loading;
}

/** Name of any type: the market list first, then the industry list (blueprints, skills, raw PI). */
export function typeName(id: number): string {
  const n = sde().types.get(id)?.name;
  return n ?? industryStore.get()?.names.get(id) ?? `#${id}`;
}

// ---------- adjusted prices and cost indices, cached like market data

export interface Stamped<T> {
  value: T;
  fetchedAt: number;
  lastModified: number;
  expires: number;
  /** Set when the network failed and the older copy is shown. */
  stale?: string;
}
export const adjustedStore = createStore<Stamped<Map<number, number>> | null>(null);
export const indicesStore = createStore<Stamped<Map<number, Partial<Record<CostActivity, number>>>> | null>(null);
export const industryRefresh = createStore<{ running: boolean; error: string | null }>({ running: false, error: null });

const readPairs = (v: unknown): [number, number][] | null =>
  Array.isArray(v) && v.every((x) => Array.isArray(x) && x.length === 2 && Number.isSafeInteger(x[0]) && typeof x[1] === 'number') ? (v as [number, number][]) : null;
const readIndexRows = (v: unknown): [number, Partial<Record<CostActivity, number>>][] | null =>
  Array.isArray(v) && v.every((x) => Array.isArray(x) && Number.isSafeInteger(x[0]) && x[1] && typeof x[1] === 'object') ? (v as [number, Partial<Record<CostActivity, number>>][]) : null;

/** Shows what is saved on disk; costs nothing and works offline. */
export async function showCachedIndustry(): Promise<void> {
  const [a, i] = await Promise.all([cacheGet<unknown>('industry:adjusted').catch(() => undefined), cacheGet<unknown>('industry:indices').catch(() => undefined)]);
  const ap = a && readPairs(a.value);
  if (a && ap && !adjustedStore.get()) adjustedStore.set({ value: new Map(ap), fetchedAt: a.fetchedAt, lastModified: a.lastModified, expires: a.expires });
  const ir = i && readIndexRows(i.value);
  if (i && ir && !indicesStore.get()) indicesStore.set({ value: new Map(ir), fetchedAt: i.fetchedAt, lastModified: i.lastModified, expires: i.expires });
}

/** Refreshes adjusted prices and cost indices when ESI promises newer ones. */
export async function refreshIndustry(force = false): Promise<void> {
  if (industryRefresh.get().running) return;
  industryRefresh.set({ running: true, error: null });
  const now = Date.now();
  const errors: string[] = [];
  const a = adjustedStore.get();
  if (force || !a || a.expires <= now) {
    try {
      const p = await fetchAdjustedPrices(esi);
      adjustedStore.set({ value: p.prices, fetchedAt: p.fetchedAt, lastModified: p.lastModified, expires: p.expires });
      await cacheSet({ key: 'industry:adjusted', value: [...p.prices], fetchedAt: p.fetchedAt, lastModified: p.lastModified, expires: p.expires, etag: null }).catch(() => undefined);
    } catch (e) {
      if (!isAbort(e)) {
        errors.push(`ціни CCP: ${e instanceof Error ? e.message : String(e)}`);
        if (a) adjustedStore.set({ ...a, stale: 'Не вдалося оновити, показано збережені' });
      }
    }
  }
  const i = indicesStore.get();
  if (force || !i || i.expires <= now) {
    try {
      const c = await fetchCostIndices(esi);
      indicesStore.set({ value: c.systems, fetchedAt: c.fetchedAt, lastModified: c.lastModified, expires: c.expires });
      await cacheSet({ key: 'industry:indices', value: [...c.systems], fetchedAt: c.fetchedAt, lastModified: c.lastModified, expires: c.expires, etag: null }).catch(() => undefined);
    } catch (e) {
      if (!isAbort(e)) {
        errors.push(`індекси вартості: ${e instanceof Error ? e.message : String(e)}`);
        if (i) indicesStore.set({ ...i, stale: 'Не вдалося оновити, показано збережені' });
      }
    }
  }
  industryRefresh.set({ running: false, error: errors.length ? errors.join('; ') : null });
}

export const adjustedOf = (id: number): number | null => adjustedStore.get()?.value.get(id) ?? null;

// ---------- settings

export type MaterialPricing = 'buy' | 'opportunity';
export const MATERIAL_PRICING_LABELS: Record<MaterialPricing, string> = {
  buy: 'Купівля зараз у продавців',
  opportunity: 'Упущений продаж покупцям',
};

export interface FacilityPrefs extends Omit<Facility, 'costIndex'> {
  systemId: number;
  /** Percent typed by the player; replaces the ESI index when set. */
  manualIndex: number | null;
}

export interface IndustryPrefs {
  blueprintId: number;
  runs: number;
  me: number;
  te: number;
  facility: FacilityPrefs;
  reaction: FacilityPrefs;
  componentMe: number;
  componentTe: number;
  /** ISK an hour of a job slot is worth to the player, weighed in buy versus build; 0: slot time is free. */
  slotHourIsk: number;
  /** ISK an hour of the player's own time is worth. */
  playerHourIsk: number;
  /** Minutes of the player's own work per job. */
  activeMinutes: number;
  depth: number;
  pricing: MaterialPricing;
  sellMode: Mode;
  /** What the player paid per unit for materials they hold: their own cost, not zero. */
  own: Record<string, number>;
  /** Skill levels by type id, typed or taken from the character. */
  skills: Record<string, number>;
  scanCategories: number[];
  /** A job's output may take at most this many days of the region's sales. */
  maxDemandDays: number;
  refinery: Refinery;
  /** Percent of the RX-80x implant, or -1: take it from the active character's clone. */
  implant: number;
  refineTypeId: number;
  refineQty: number;
  pi: { importRate: number; exportRate: number; factories: number; outputId: number; importInputs: boolean };
  invention: { blueprintId: number; decryptorId: number };
  freight: { perM3: number; collateralPercent: number; capacity: number; from: number; to: number; safer: boolean };
  reactionId: number;
  /** What the player paid for the blueprint (original or copy) and over how many runs it is spread. 0: not counted. */
  bpCost: number;
  bpCostRuns: number;
}

const JITA = 30000142;
const facilityDefaults = (systemId: number): FacilityPrefs => {
  const { costIndex: _, ...rest } = NPC_STATION;
  return { ...rest, systemId, manualIndex: null };
};
export const DEFAULT_INDUSTRY: IndustryPrefs = {
  blueprintId: 0, runs: 1, me: 10, te: 20, facility: facilityDefaults(JITA), reaction: { ...facilityDefaults(JITA), facilityTax: 0 },
  componentMe: 10, componentTe: 20, slotHourIsk: 0, playerHourIsk: 0, activeMinutes: 5, depth: 5, pricing: 'buy', sellMode: 'immediate', own: {}, skills: {},
  scanCategories: [6, 7, 8, 18], maxDemandDays: 3,
  refinery: { kind: 'npc', stationBase: 50, rig: 0, security: 'high', tax: 5 }, implant: -1, refineTypeId: 0, refineQty: 10_000,
  pi: { importRate: 10, exportRate: 10, factories: 1, outputId: 0, importInputs: true },
  invention: { blueprintId: 0, decryptorId: 0 },
  freight: { perM3: 0, collateralPercent: 0, capacity: 60_000, from: 60003760, to: 60008494, safer: true },
  reactionId: 0, bpCost: 0, bpCostRuns: 1,
};

const num = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : d);
const int = (v: unknown, min: number, max: number, d: number) => (Number.isInteger(v) ? num(v, min, max, d) : d);
const levels = (v: unknown): Record<string, number> =>
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, x]) => /^\d+$/.test(k) && Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 5)) as Record<string, number> : {};
const costs = (v: unknown): Record<string, number> =>
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, x]) => /^\d+$/.test(k) && typeof x === 'number' && Number.isFinite(x) && x >= 0)) as Record<string, number> : {};

function readFacility(v: unknown, d: FacilityPrefs): FacilityPrefs {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    structureMe: num(r.structureMe, 0, 10, d.structureMe), structureTe: num(r.structureTe, 0, 50, d.structureTe), structureCost: num(r.structureCost, 0, 50, d.structureCost),
    rigMe: num(r.rigMe, 0, 10, d.rigMe), rigTe: num(r.rigTe, 0, 50, d.rigTe), facilityTax: num(r.facilityTax, 0, 50, d.facilityTax), scc: num(r.scc, 0, 20, d.scc),
    alphaTax: num(r.alphaTax, 0, 5, d.alphaTax), systemId: int(r.systemId, 30000001, 33000000, d.systemId),
    manualIndex: r.manualIndex === null ? null : typeof r.manualIndex === 'number' ? num(r.manualIndex, 0, 100, 0) : d.manualIndex,
  };
}

export function readIndustryPrefs(v: unknown): IndustryPrefs {
  const d = DEFAULT_INDUSTRY;
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const ref = (r.refinery && typeof r.refinery === 'object' ? r.refinery : {}) as Record<string, unknown>;
  const pi = (r.pi && typeof r.pi === 'object' ? r.pi : {}) as Record<string, unknown>;
  const inv = (r.invention && typeof r.invention === 'object' ? r.invention : {}) as Record<string, unknown>;
  const fr = (r.freight && typeof r.freight === 'object' ? r.freight : {}) as Record<string, unknown>;
  return {
    blueprintId: int(r.blueprintId, 0, 1e9, 0), runs: int(r.runs, 1, 1_000_000, 1), me: int(r.me, 0, 10, d.me), te: int(r.te, 0, 20, d.te),
    facility: readFacility(r.facility, d.facility), reaction: readFacility(r.reaction, d.reaction),
    componentMe: int(r.componentMe, 0, 10, d.componentMe), componentTe: int(r.componentTe, 0, 20, d.componentTe), slotHourIsk: num(r.slotHourIsk, 0, 1e12, 0), playerHourIsk: num(r.playerHourIsk, 0, 1e12, 0), activeMinutes: num(r.activeMinutes, 0, 600, d.activeMinutes), depth: int(r.depth, 1, 10, d.depth),
    pricing: r.pricing === 'opportunity' ? 'opportunity' : 'buy', sellMode: r.sellMode === 'passive' ? 'passive' : 'immediate',
    own: costs(r.own), skills: levels(r.skills),
    scanCategories: Array.isArray(r.scanCategories) ? r.scanCategories.filter((x): x is number => Number.isInteger(x) && x > 0).slice(0, 30) : d.scanCategories,
    maxDemandDays: num(r.maxDemandDays, 0.1, 365, d.maxDemandDays),
    bpCost: num(r.bpCost, 0, 1e15, 0), bpCostRuns: int(r.bpCostRuns, 1, 1e9, 1),
    refinery: {
      kind: REFINERY_KINDS.includes(ref.kind as Refinery['kind']) ? (ref.kind as Refinery['kind']) : 'npc',
      stationBase: num(ref.stationBase, 0, 60, 50), rig: ref.rig === 1 || ref.rig === 2 ? ref.rig : 0,
      security: ref.security === 'low' || ref.security === 'null' ? ref.security : 'high', tax: num(ref.tax, 0, 100, 5),
    },
    implant: [-1, 0, 1, 2, 4].includes(r.implant as number) ? (r.implant as number) : -1,
    refineTypeId: int(r.refineTypeId, 0, 1e9, 0), refineQty: int(r.refineQty, 1, 1e12, d.refineQty),
    pi: {
      importRate: num(pi.importRate, 0, 100, 10), exportRate: num(pi.exportRate, 0, 100, 10), factories: int(pi.factories, 1, 100, 1),
      outputId: int(pi.outputId, 0, 1e9, 0), importInputs: pi.importInputs !== false,
    },
    invention: { blueprintId: int(inv.blueprintId, 0, 1e9, 0), decryptorId: int(inv.decryptorId, 0, 1e9, 0) },
    freight: {
      perM3: num(fr.perM3, 0, 1e6, 0), collateralPercent: num(fr.collateralPercent, 0, 100, 0), capacity: num(fr.capacity, 1, 1e9, d.freight.capacity),
      from: int(fr.from, 1, 1e12, d.freight.from), to: int(fr.to, 1, 1e12, d.freight.to), safer: fr.safer !== false,
    },
    reactionId: int(r.reactionId, 0, 1e9, 0),
  };
}

export const industryPrefs = localStore<IndustryPrefs>('nexora.industry', readIndustryPrefs);
export const setIndustry = (patch: Partial<IndustryPrefs>) => industryPrefs.set((p) => ({ ...p, ...patch }));

/** The facility with its cost index: the player's figure, else ESI's, else unknown. */
export function facilityOf(f: FacilityPrefs, activity: CostActivity): Facility {
  const { systemId, manualIndex, ...rest } = f;
  const esiIndex = indicesStore.get()?.value.get(systemId)?.[activity];
  return { ...rest, costIndex: manualIndex !== null ? manualIndex / 100 : esiIndex ?? null };
}

// ---------- skills

/** Levels of the active character by skill id, when its skills were synchronized. */
export function characterSkills(): { levels: Map<number, number>; who: string; at: number } | null {
  const id = activeStore.get();
  const data = id ? characterStore.get()[id] : undefined;
  const sk = data?.skills;
  if (!sk) return null;
  return { levels: new Map(sk.value.skills.map((s) => [s.skillId, s.active])), who: data.info?.value.name ?? String(id), at: sk.fetchedAt };
}

/** Level used in a calculation: what the player typed or took from the game, else the Alpha limit. */
export function skillLevel(ind: Industry, prefs: IndustryPrefs, id: number): number {
  return prefs.skills[String(id)] ?? ind.alpha.get(id) ?? 0;
}

// ---------- prices from the market data on screen

const bookOf = (id: number): TypeBook | null => marketStore.get().get(id)?.book.book ?? null;

/** What a material costs: the player's own cost when entered, else buying now or the sale given up. */
export function materialPrice(prefs: IndustryPrefs, book: (id: number) => TypeBook | null = bookOf): PriceOf {
  const fees = settingsStore.get().fees;
  return (id) => {
    const own = prefs.own[String(id)];
    if (own !== undefined) return { unit: own, source: 'own' };
    const b = book(id);
    const unit = prefs.pricing === 'buy' ? b?.sells[0]?.[0] ?? null : unitProceeds(b?.buys[0]?.[0] ?? null, fees, 'immediate');
    return { unit, source: unit === null ? 'none' : 'market' };
  };
}

/** Product price for a sale mode: the best buy order now, or the best sell order to stand behind. */
export const productPrice = (mode: Mode, book: (id: number) => TypeBook | null = bookOf) => (id: number): number | null => {
  const b = book(id);
  return (mode === 'immediate' ? b?.buys[0]?.[0] : b?.sells[0]?.[0]) ?? null;
};

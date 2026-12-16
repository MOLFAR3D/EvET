// Reprocessing yield and the choice between selling raw, compressed or refined.
// Formulas: EVE University wiki, Reprocessing (checked 2026-12-15).
import { lineValue, saleProceeds, sumIsk, scaleIsk, diffIsk, type Fees, type Mode } from './finance';
import type { Industry, Pair, Reprocess } from './industry';

export type RefineryKind = 'npc' | 'citadel' | 'moreau' | 'prometheus' | 'athanor' | 'tatara';
export const REFINERY_KINDS: RefineryKind[] = ['npc', 'citadel', 'moreau', 'prometheus', 'athanor', 'tatara'];
export const REFINERY_LABELS: Record<RefineryKind, string> = {
  npc: 'Станція NPC', citadel: 'Цитадель або Engineering Complex', moreau: "'Moreau' Fortizar", prometheus: "'Prometheus' Fortizar", athanor: 'Athanor', tatara: 'Tatara',
};
/** Structure modifier of the Upwell formula: strRefiningYieldBonus in the SDE (Athanor 2, Tatara 5.5, faction Fortizars 1 and 2). */
const STRUCTURE_BONUS: Record<RefineryKind, number> = { npc: 0, citadel: 0, moreau: 0.01, prometheus: 0.02, athanor: 0.02, tatara: 0.055 };

/** Zainou 'Beancounter' Reprocessing implants by type id, percent (refiningYieldMutator in the SDE). */
export const REFINE_IMPLANTS: ReadonlyMap<number, number> = new Map([[27175, 1], [27169, 2], [27174, 4]]);
/** Percent of the best reprocessing implant in a clone; 0 without one. Only slot 8 takes them, so there is one at most. */
export const cloneRefineImplant = (ids: readonly number[]) => Math.max(0, ...ids.map((id) => REFINE_IMPLANTS.get(id) ?? 0));
export type RigTier = 0 | 1 | 2;
const RIG_MODIFIER: Record<RigTier, number> = { 0: 0, 1: 1, 2: 3 };
export type Security = 'high' | 'low' | 'null';
const SECURITY_MODIFIER: Record<Security, number> = { high: 0, low: 0.06, null: 0.12 };

export interface Refinery {
  kind: RefineryKind;
  /** Equipment of an NPC station, percent: 30 to 50. */
  stationBase: number;
  rig: RigTier;
  security: Security;
  /** Percent of the estimated output value charged by the owner. */
  tax: number;
}

export interface RefineSkills {
  reprocessing: number;
  efficiency: number;
  scrapmetal: number;
  /** Level of the ore or ice processing skill by skill type id. */
  specific: (skillId: number) => number;
  /** Zainou 'Beancounter' Reprocessing implant: 0, 1, 2 or 4 percent. */
  implant: number;
}

/** Base yield in percent, before skills. */
export function baseYield(r: Refinery): number {
  if (r.kind === 'npc') return r.stationBase;
  const rigged = r.rig > 0;
  return (50 + RIG_MODIFIER[r.rig]) * (1 + (rigged ? SECURITY_MODIFIER[r.security] : 0)) * (1 + STRUCTURE_BONUS[r.kind]);
}

/** Yield of ore and ice, percent. */
export const oreYield = (r: Refinery, s: RefineSkills, skillId: number) =>
  baseYield(r) * (1 + 0.03 * s.reprocessing) * (1 + 0.02 * s.efficiency) * (1 + 0.02 * s.specific(skillId)) * (1 + s.implant / 100);

/** Yield of modules, ships and other scrap: only Scrapmetal Processing counts, the structure base is 50 %. */
export const scrapYield = (r: Refinery, s: RefineSkills) => (r.kind === 'npc' ? r.stationBase : 50) * (1 + 0.02 * s.scrapmetal);

export const yieldFor = (item: Reprocess, r: Refinery, s: RefineSkills) => (item.skill ? oreYield(r, s, item.skill) : scrapYield(r, s));

export interface RefineResult {
  typeId: number;
  qty: number;
  /** Units processed; the rest of a partial portion stays as it is. */
  processed: number;
  leftover: number;
  yieldPercent: number;
  outputs: Pair[];
}

/** What reprocessing `qty` units gives: each material rounded down per batch, as the game does. */
export function refine(item: Reprocess, qty: number, yieldPercent: number): RefineResult {
  const portions = Math.floor(qty / item.portion);
  return {
    typeId: item.typeId, qty, processed: portions * item.portion, leftover: qty - portions * item.portion, yieldPercent,
    outputs: item.materials.map(([id, q]) => [id, Math.floor(q * portions * yieldPercent / 100)] as Pair).filter(([, n]) => n > 0),
  };
}

export interface ValueLine {
  typeId: number;
  qty: number;
  unit: number | null;
  net: number | null;
}

export interface RefineComparison {
  raw: number | null;
  compressed: number | null;
  refined: number | null;
  /** Owner's tax on the estimated output value; null when an adjusted price is missing. */
  tax: number | null;
  refinedLines: ValueLine[];
  best: 'raw' | 'compressed' | 'refined' | null;
  missing: number[];
}

/**
 * Three ways to cash in the same units. Each is valued at the same sale mode and fees, so only the
 * form differs. Missing prices make that option unknown, not zero.
 */
export function compareRefining(
  result: RefineResult, rawUnit: number | null, compressedUnit: number | null, unitOf: (id: number) => number | null,
  adjusted: (id: number) => number | null, taxPercent: number, fees: Fees, mode: Mode,
): RefineComparison {
  const missing: number[] = [];
  const sell = (unit: number | null, qty: number) => (unit === null ? null : saleProceeds(lineValue(unit, qty), fees, mode));
  const refinedLines = result.outputs.map(([typeId, qty]) => {
    const unit = unitOf(typeId);
    if (unit === null) missing.push(typeId);
    return { typeId, qty, unit, net: sell(unit, qty) };
  });
  const estimated = result.outputs.map(([id, q]) => {
    const a = adjusted(id);
    return a === null ? null : lineValue(a, q);
  });
  const tax = estimated.some((x) => x === null) ? null : scaleIsk(sumIsk(estimated), taxPercent / 100);
  // Leftover units that did not make a whole portion are sold raw with the refined batch.
  const leftover = result.leftover ? sell(rawUnit, result.leftover) : 0;
  const refined = missing.length || tax === null || leftover === null ? null : diffIsk(sumIsk([...refinedLines.map((l) => l.net), leftover]), tax);
  const raw = sell(rawUnit, result.qty);
  const compressed = sell(compressedUnit, result.qty);
  const options = ([['raw', raw], ['compressed', compressed], ['refined', refined]] as const).filter(([, v]) => v !== null) as ['raw' | 'compressed' | 'refined', number][];
  const best = options.length ? options.reduce((a, b) => (b[1] > a[1] ? b : a))[0] : null;
  return { raw, compressed, refined, tax, refinedLines, best, missing };
}

/** Reprocessable items whose names match, ore and ice first. */
export function refinables(ind: Industry, nameOf: (id: number) => string, query: string, limit = 30): Reprocess[] {
  const q = query.trim().toLowerCase();
  const all = [...ind.reprocessing.values()].filter((r) => !q || nameOf(r.typeId).toLowerCase().includes(q));
  return all.sort((a, b) => Number(!a.skill) - Number(!b.skill) || nameOf(a.typeId).localeCompare(nameOf(b.typeId))).slice(0, limit);
}

// Planetary Industry: tiers, schematics, chains and customs costs.
// Base customs values and formulas: EVE University wiki, Planetary Industry (checked 2026-12-15).
import { diffIsk, lineValue, saleProceeds, scaleIsk, sumIsk, type Fees, type Mode } from './finance';
import type { Industry, Pair, PiSchematic, PlanetType } from './industry';

export const TIER_LABELS = ['P0', 'P1', 'P2', 'P3', 'P4'] as const;
/** ISK per unit that the customs tax rate applies to, by tier. */
export const CUSTOMS_BASE = [5, 400, 7_200, 60_000, 1_200_000] as const;

export const PLANET_LABELS: Record<PlanetType, string> = {
  Barren: 'Barren', Gas: 'Gas', Ice: 'Ice', Lava: 'Lava', Oceanic: 'Oceanic', Plasma: 'Plasma', Storm: 'Storm', Temperate: 'Temperate',
};

/** Export through a launchpad: base × rate. Through the command center it costs half again as much. */
export const exportFee = (tier: number, qty: number, ratePercent: number, viaCommandCenter = false) =>
  scaleIsk(lineValue(CUSTOMS_BASE[tier] ?? 0, qty), ratePercent / 100 * (viaCommandCenter ? 1.5 : 1));
/** Import: half the export rate. */
export const importFee = (tier: number, qty: number, ratePercent: number) => scaleIsk(lineValue(CUSTOMS_BASE[tier] ?? 0, qty), ratePercent / 100 * 0.5);

export interface PiCycleValue {
  schematic: PiSchematic;
  tier: number;
  cyclesPerDay: number;
  inputs: { typeId: number; qty: number; unit: number | null; cost: number | null; tier: number }[];
  outputQty: number;
  /** Sale of a day's output after tax and broker fee. */
  revenue: number | null;
  /** Inputs at market price: what they could have been sold for or bought at. */
  inputCost: number | null;
  /** Import of inputs and export of the output through customs. */
  customs: number;
  margin: number | null;
}

/**
 * A factory planet's day on one schematic. Inputs are valued at market even when the player extracted them:
 * they could have been sold instead.
 */
export function factoryDay(ind: Industry, s: PiSchematic, factories: number, price: (id: number) => number | null, o: {
  importRate: number; exportRate: number; fees: Fees; mode: Mode; importInputs: boolean;
}): PiCycleValue {
  const cyclesPerDay = (86_400 / s.cycle) * factories;
  const tier = ind.pi.tier.get(s.output) ?? 0;
  const inputs = s.inputs.map(([typeId, q]) => {
    const qty = q * cyclesPerDay;
    const unit = price(typeId);
    return { typeId, qty, unit, cost: unit === null ? null : lineValue(unit, qty), tier: ind.pi.tier.get(typeId) ?? 0 };
  });
  const outputQty = s.qty * cyclesPerDay;
  const outPrice = price(s.output);
  const revenue = outPrice === null ? null : saleProceeds(lineValue(outPrice, outputQty), o.fees, o.mode);
  const inputCost = inputs.some((i) => i.cost === null) ? null : sumIsk(inputs.map((i) => i.cost));
  const customs = sumIsk([
    ...(o.importInputs ? inputs.map((i) => importFee(i.tier, i.qty, o.importRate)) : []),
    exportFee(tier, outputQty, o.exportRate),
  ]);
  const margin = revenue === null || inputCost === null ? null : diffIsk(revenue, sumIsk([inputCost, customs]));
  return { schematic: s, tier, cyclesPerDay, inputs, outputQty, revenue, inputCost, customs, margin };
}

export interface PiChainNode {
  typeId: number;
  tier: number;
  /** Units needed per one unit of the top product. */
  perUnit: number;
  children: PiChainNode[];
  /** Planet types that hold this raw resource. */
  planets: PlanetType[];
}

/** The full tree of a commodity down to raw resources. */
export function piChain(ind: Industry, typeId: number, perUnit = 1, path: number[] = []): PiChainNode {
  const s = ind.pi.byOutput.get(typeId);
  const tier = ind.pi.tier.get(typeId) ?? 0;
  if (!s || path.includes(typeId)) return { typeId, tier, perUnit, children: [], planets: ind.pi.planets.get(typeId) ?? [] };
  return {
    typeId, tier, perUnit, planets: [],
    children: s.inputs.map(([id, q]) => piChain(ind, id, (perUnit * q) / s.qty, [...path, typeId])),
  };
}

/** Raw resources of a chain with the planet types where each is found. */
export function piRaw(n: PiChainNode, into = new Map<number, number>()): Map<number, number> {
  if (!n.children.length) into.set(n.typeId, (into.get(n.typeId) ?? 0) + n.perUnit);
  for (const c of n.children) piRaw(c, into);
  return into;
}

/** Planet types that together hold every raw resource of the chain: each resource needs at least one. */
export function planetsNeeded(ind: Industry, n: PiChainNode): { resource: number; planets: PlanetType[] }[] {
  return [...piRaw(n).keys()].map((resource) => ({ resource, planets: ind.pi.planets.get(resource) ?? [] }));
}

/** P1 products that a single planet type can make from its own resources. */
export function planetProducts(ind: Industry, planet: PlanetType): Pair[] {
  return ind.pi.schematics
    .filter((s) => (ind.pi.tier.get(s.output) ?? 0) === 1 && s.inputs.every(([id]) => ind.pi.planets.get(id)?.includes(planet)))
    .map((s) => [s.output, s.qty] as Pair);
}

export const commoditiesOfTier = (ind: Industry, tier: number): number[] =>
  [...ind.pi.tier].filter(([, t]) => t === tier).map(([id]) => id);

// ---------- colonies over time

/** Extractors ending within this many hours are flagged. */
export const ENDING_HOURS = 24;

export type ExtractorState = 'running' | 'ending' | 'stopped' | 'unknown';

export interface ColonyLine {
  typeId: number;
  /** Units a day, from ESI's planned rate (extractors) or the schematic (factories). */
  perDay: number;
  source: 'extractor' | 'factory';
  /** Pins making it. */
  pins: number;
  /** Not an input of a factory on the same planet: what leaves the colony. Only these are valued, to count nothing twice. */
  final: boolean;
}

export interface ColonyPlan {
  planetId: number;
  /** Earliest end of an extraction program; null without extractors or dates. */
  nextExpiry: number | null;
  state: ExtractorState;
  extractors: { productId: number; perDay: number; expiry: number | null; state: ExtractorState; heads: number }[];
  lines: ColonyLine[];
  /** Factories without a schematic or with one the data does not know. */
  idleFactories: number;
}

interface ColonyInput {
  planetId: number;
  extractors: { productId: number; qtyPerCycle: number; cycleSeconds: number; heads: number; expiry: number | null }[];
  factories: { schematicId: number | null }[];
}

const stateAt = (expiry: number | null, now: number): ExtractorState =>
  expiry === null ? 'unknown' : expiry <= now ? 'stopped' : expiry - now <= ENDING_HOURS * 3600_000 ? 'ending' : 'running';

/**
 * What a colony makes in a day and when its extractors stop. Extractor output is ESI's qty_per_cycle × cycles a day:
 * the game's real output varies by cycle and usually ends lower (EVE University wiki), so it is an upper estimate.
 * Factories count full cycles as if they never lack input.
 */
export function colonyPlan(ind: Industry, c: ColonyInput, now: number): ColonyPlan {
  const lines = new Map<string, ColonyLine>();
  const add = (typeId: number, perDay: number, source: ColonyLine['source']) => {
    const k = `${source}:${typeId}`;
    const l = lines.get(k) ?? { typeId, perDay: 0, source, pins: 0, final: true };
    l.perDay += perDay;
    l.pins += 1;
    lines.set(k, l);
  };
  const extractors = c.extractors.map((e) => {
    const state = stateAt(e.expiry, now);
    const perDay = e.cycleSeconds > 0 ? (e.qtyPerCycle * 86_400) / e.cycleSeconds : 0;
    if (state !== 'stopped') add(e.productId, perDay, 'extractor');
    return { productId: e.productId, perDay, expiry: e.expiry, state, heads: e.heads };
  });
  let idleFactories = 0;
  for (const f of c.factories) {
    const s = f.schematicId === null ? undefined : ind.pi.schematics.find((x) => x.id === f.schematicId);
    if (!s || s.cycle <= 0) idleFactories++;
    else add(s.output, (s.qty * 86_400) / s.cycle, 'factory');
  }
  const used = new Set(c.factories.flatMap((f) => ind.pi.schematics.find((x) => x.id === f.schematicId)?.inputs.map(([id]) => id) ?? []));
  for (const l of lines.values()) l.final = !used.has(l.typeId);
  const dates = extractors.map((e) => e.expiry).filter((t): t is number => t !== null);
  const nextExpiry = dates.length ? Math.min(...dates) : null;
  const states = extractors.map((e) => e.state);
  const state: ExtractorState = !extractors.length ? 'unknown' : states.includes('stopped') ? 'stopped' : states.includes('ending') ? 'ending' : states.includes('running') ? 'running' : 'unknown';
  return { planetId: c.planetId, nextExpiry, state, extractors, lines: [...lines.values()].sort((a, b) => b.perDay - a.perDay), idleFactories };
}

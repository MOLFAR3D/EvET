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

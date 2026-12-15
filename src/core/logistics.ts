// Cargo, trips, routes and price differences between trade hubs. Informational only: NEXORA never
// plans a flight for the ship, and no route is ever called safe.
import { diffIsk, lineValue, ratioIsk, saleProceeds, scaleIsk, sumIsk, valueOfVolume, type Fees, type Mode } from './finance';
import { executionPrice } from './orderIndex';
import type { SolarSystem } from './industry';
import type { TypeBook } from './types';

export interface CargoLine {
  typeId: number;
  qty: number;
  /** m³ of one unit. */
  volume: number;
  /** ISK of one unit, null when unknown. */
  unit: number | null;
}

export interface CargoSummary {
  m3: number;
  value: number | null;
  /** Lines without a price: the value leaves them out and says so. */
  unpriced: number;
  iskPerM3: number | null;
  trips: number | null;
  /** Fill of the last trip, percent. */
  lastTripFill: number | null;
}

export function cargoSummary(lines: CargoLine[], capacity: number): CargoSummary {
  const m3 = lines.reduce((s, l) => s + l.volume * l.qty, 0);
  const priced = lines.filter((l) => l.unit !== null);
  const value = priced.length ? sumIsk(priced.map((l) => lineValue(l.unit!, l.qty))) : null;
  const trips = capacity > 0 ? Math.max(m3 > 0 ? 1 : 0, Math.ceil(m3 / capacity - 1e-9)) : null;
  return {
    m3, value, unpriced: lines.length - priced.length, iskPerM3: value === null || !(m3 > 0) ? null : value / m3, trips,
    lastTripFill: trips ? ((m3 - (trips - 1) * capacity) / capacity) * 100 : null,
  };
}

/** Transport cost the player sets: per m³ and a collateral percent of the cargo value. */
export interface Freight {
  perM3: number;
  collateralPercent: number;
}

export const freightCost = (m3: number, value: number, f: Freight) =>
  sumIsk([valueOfVolume(m3, f.perM3), scaleIsk(value, f.collateralPercent / 100)]);

// ---------- security of a route

export type Band = 'high' | 'low' | 'null';
export const BAND_LABELS: Record<Band, string> = { high: 'Highsec', low: 'Lowsec', null: 'Nullsec / W-space' };

/** Security the game shows: one decimal, a system just above zero shows 0.1. */
export const shownSecurity = (s: number) => (s > 0 && s < 0.05 ? 0.1 : Math.round(s * 10) / 10);
export const bandOf = (s: number): Band => (shownSecurity(s) >= 0.5 ? 'high' : shownSecurity(s) > 0 ? 'low' : 'null');

export interface RouteSummary {
  jumps: number;
  systems: SolarSystem[];
  bands: Record<Band, number>;
  lowest: SolarSystem | null;
  /** Systems not found in the static data. */
  unknown: number;
}

export function routeSummary(route: number[], systems: Map<number, SolarSystem>): RouteSummary {
  const known = route.map((id) => systems.get(id)).filter((x): x is SolarSystem => !!x);
  const bands: Record<Band, number> = { high: 0, low: 0, null: 0 };
  for (const s of known) bands[bandOf(s.security)]++;
  return {
    jumps: Math.max(0, route.length - 1), systems: known, bands,
    lowest: known.reduce<SolarSystem | null>((a, b) => (a === null || b.security < a.security ? b : a), null),
    unknown: route.length - known.length,
  };
}

export const ROUTE_WARNING = 'Безпечних маршрутів немає: у Highsec теж нападають, особливо на дорогий вантаж. Оцінка лише показує, через які системи веде шлях.';

// ---------- one item between two hubs

export interface HubTrade {
  qty: number;
  /** Average price of buying `qty` from the origin's sell orders now. */
  buyAvg: number | null;
  /** What `qty` brings at the destination: to buy orders now, or through a sell order at the current best price. */
  sellUnit: number | null;
  cost: number | null;
  revenue: number | null;
  freight: number | null;
  profit: number | null;
  roi: number | null;
  /** The order book of the origin cannot fill the whole quantity. */
  short: boolean;
}

export function hubTrade(origin: TypeBook | null, destination: TypeBook | null, qty: number, volume: number, fees: Fees, sellMode: Mode, f: Freight): HubTrade {
  const exec = origin ? executionPrice(origin.sells, qty) : null;
  const available = origin ? origin.sells.reduce((s, l) => s + l[1], 0) : 0;
  const buyAvg = exec?.average ?? null;
  const cost = buyAvg === null ? null : lineValue(buyAvg, qty);
  let sellUnit: number | null = null;
  if (destination) {
    if (sellMode === 'immediate') sellUnit = executionPrice(destination.buys, qty)?.average ?? null;
    else sellUnit = destination.sells[0]?.[0] ?? null;
  }
  const revenue = sellUnit === null ? null : saleProceeds(lineValue(sellUnit, qty), fees, sellMode);
  const freight = cost === null ? null : freightCost(volume * qty, cost, f);
  const profit = cost === null || revenue === null || freight === null ? null : diffIsk(revenue, sumIsk([cost, freight]));
  const r = profit === null || cost === null ? null : ratioIsk(profit, sumIsk([cost, freight ?? 0]));
  return { qty, buyAvg, sellUnit, cost, revenue, freight, profit, roi: r === null ? null : r * 100, short: available < qty };
}

import { liquidityOf, freshnessOf, DEPTH_PERCENT, type Freshness, type Liquidity } from './analyze';
import { depthWithin } from './orderIndex';
import type { Settings } from './settings';
import { periodStats, type PeriodStats } from './stats';
import type { BookEntry, HistoryEntry } from './types';

/** What one unit brings to the seller after fees. Percent rates from the player's settings. */
export const netInstant = (price: number, s: Pick<Settings, 'fees'>) => price * (1 - s.fees.salesTax / 100);
export const netOrder = (price: number, s: Pick<Settings, 'fees'>) => price * (1 - (s.fees.salesTax + s.fees.sellBroker) / 100);

const change = (p: PeriodStats | null) => (p && p.activeDays >= 3 ? p.trend : null);

export interface ResourceValue {
  /** Best buy order that reaches the station, best sell order in it. Null when there are none. */
  buy: number | null;
  sell: number | null;
  /** ISK for one unit sold to the best buy order, after the tax. */
  netUnit: number | null;
  /** ISK per m³ before fees. */
  buyM3: number | null;
  sellM3: number | null;
  /** ISK per m³ after fees: sold to buy orders right away, or through a sell order at the current best price. */
  netM3: number | null;
  netOrderM3: number | null;
  /** Change of the regional price over the period, percent. Null when there are too few trading days. */
  trend7: number | null;
  trend30: number | null;
  avgDailyVolume: number | null;
  liquidity: Liquidity;
  /** Units and ISK that buy orders take within a few percent of the best price. */
  depthUnits: number;
  depthValue: number;
  freshness: Freshness;
  at: number;
}

export function valueResource(volume: number, book: BookEntry, history: HistoryEntry | null, s: Settings, now: number): ResourceValue {
  const buy = book.book.buys[0]?.[0] ?? null;
  const sell = book.book.sells[0]?.[0] ?? null;
  const m3 = (v: number | null) => (v === null || !(volume > 0) ? null : v / volume);
  const netUnit = buy === null ? null : netInstant(buy, s);
  const stats = (p: 7 | 30) => (history ? periodStats(history.days, p, history.lastModified) : null);
  const month = stats(30);
  const depth = depthWithin(book.book.buys, DEPTH_PERCENT);
  return {
    buy, sell, netUnit, buyM3: m3(buy), sellM3: m3(sell), netM3: m3(netUnit), netOrderM3: m3(sell === null ? null : netOrder(sell, s)),
    trend7: change(stats(7)), trend30: change(month), avgDailyVolume: month?.avgDailyVolume ?? null, liquidity: liquidityOf(month),
    depthUnits: depth.volume, depthValue: depth.value, freshness: freshnessOf(book, s.staleMinutes, now), at: book.lastModified,
  };
}

/**
 * Value of the compressed form per m³ of the raw one. Compression keeps the number of units, only the volume shrinks,
 * so one unit of raw ore is worth one unit of the compressed ore.
 */
export const compressedPerRawM3 = (compressed: ResourceValue | null, rawVolume: number): number | null =>
  compressed?.netUnit == null || !(rawVolume > 0) ? null : compressed.netUnit / rawVolume;

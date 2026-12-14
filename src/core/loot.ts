import { DEPTH_PERCENT, liquidityOf, type Liquidity } from './analyze';
import { depthWithin, executionPrice } from './orderIndex';
import { netOrder } from './resource';
import type { Settings } from './settings';
import { periodStats } from './stats';
import type { BookEntry, HistoryEntry } from './types';

export interface LootInput {
  typeId: number;
  name: string;
  qty: number;
  volume: number;
  book: BookEntry | null;
  history: HistoryEntry | null;
}

export interface LootRow {
  typeId: number;
  name: string;
  qty: number;
  /** Total volume, m³. */
  volume: number;
  /** Selling to buy orders now, walking down the book. Covers `soldNow` units only. */
  grossNow: number | null;
  netNow: number | null;
  soldNow: number;
  /** Listing at the current best sell price. No promise that it sells. */
  grossOrder: number | null;
  netOrder: number | null;
  /** Units buyers take within a few percent of the best price. */
  relevantUnits: number;
  avgDailyVolume: number | null;
  liquidity: Liquidity;
  warnings: string[];
}

export interface LootTotal {
  grossNow: number;
  netNow: number;
  grossOrder: number;
  netOrder: number;
  volume: number;
  /** Items without any price on that side. */
  noBuyers: number;
  noSellers: number;
  noData: number;
}

export function valueLoot(x: LootInput, s: Settings): LootRow {
  const base = { typeId: x.typeId, name: x.name, qty: x.qty, volume: x.volume * x.qty };
  if (!x.book)
    return { ...base, grossNow: null, netNow: null, soldNow: 0, grossOrder: null, netOrder: null, relevantUnits: 0, avgDailyVolume: null, liquidity: 'none', warnings: ['Ринкові дані не завантажено.'] };
  const { buys, sells } = x.book.book;
  const depth = buys.reduce((n, l) => n + l[1], 0);
  const soldNow = Math.min(x.qty, depth);
  const now = executionPrice(buys, soldNow);
  const relevantUnits = depthWithin(buys, DEPTH_PERCENT).volume;
  const ask = sells[0]?.[0] ?? null;
  const stats = x.history ? periodStats(x.history.days, 30, x.history.lastModified) : null;
  const warnings: string[] = [];
  if (!now) warnings.push('Ордерів на купівлю немає.');
  else {
    if (soldNow < x.qty) warnings.push(`Видимі ордери викуплять лише ${soldNow} з ${x.qty}.`);
    else if (x.qty > relevantUnits) warnings.push(`Поруч із найкращою ціною беруть ${relevantUnits} з ${x.qty}, решта піде дешевше.`);
    if (ask !== null && now.average < ask * 0.5) warnings.push('Покупці дають менш ніж половину ціни продажу. Подумайте про ордер.');
  }
  if (ask === null) warnings.push('Ордерів на продаж немає, ціна для власного ордера невідома.');
  if (stats && x.qty > stats.avgDailyVolume) warnings.push('Кількість перевищує середній денний обсяг регіону.');
  const grossNow = now ? now.average * soldNow : null;
  return {
    ...base, grossNow, netNow: grossNow === null ? null : grossNow * (1 - s.fees.salesTax / 100), soldNow,
    grossOrder: ask === null ? null : ask * x.qty, netOrder: ask === null ? null : listed(ask * x.qty, s),
    relevantUnits, avgDailyVolume: stats?.avgDailyVolume ?? null, liquidity: liquidityOf(stats), warnings,
  };
}

/** Broker takes at least 100 ISK for an order, which matters for cheap loot. */
const listed = (gross: number, s: Settings) => {
  const fee = (gross * s.fees.sellBroker) / 100;
  return s.fees.sellBroker > 0 && fee < 100 ? gross * (1 - s.fees.salesTax / 100) - 100 : netOrder(gross, s);
};

export function totalLoot(rows: LootRow[]): LootTotal {
  const sum = (f: (r: LootRow) => number | null) => rows.reduce((n, r) => n + (f(r) ?? 0), 0);
  const noData = rows.filter((r) => r.warnings[0] === 'Ринкові дані не завантажено.').length;
  return {
    grossNow: sum((r) => r.grossNow), netNow: sum((r) => r.netNow), grossOrder: sum((r) => r.grossOrder), netOrder: sum((r) => r.netOrder), volume: sum((r) => r.volume),
    noBuyers: rows.filter((r) => r.grossNow === null).length - noData, noSellers: rows.filter((r) => r.grossOrder === null).length - noData, noData,
  };
}

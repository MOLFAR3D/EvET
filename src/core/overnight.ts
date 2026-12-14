import type { Analysis } from './analyze';
import type { DiscoverFilters } from './discover';
import { computeTrade, type TradeResult } from './finance';
import { fmtPct, fmtQty, fmtShort } from './format';
import type { Settings } from './settings';

/** Limits for orders left alone for one night. Compared with volumes, never turned into chances. */
export const OVERNIGHT = { hours: 10, maxVolatility: 4, maxFall: -5, maxRivals: 60, relists: 1 } as const;

/** Filters that the preset switches on. The player can change every one of them afterwards. */
export const overnightFilters = (f: DiscoverFilters, s: Settings): DiscoverFilters => ({
  ...f, overnight: true, liquidity: 'high', risk: 'medium', minOrders: 5, minRoi: s.minRoi, maxVolatility: OVERNIGHT.maxVolatility, minDailyVolume: 20, minScore: 40,
});

export interface OvernightCheck {
  ok: boolean;
  problems: string[];
  /** Result with the selling price held to the usual daily high and one extra price change of both orders. */
  trade: TradeResult | null;
}

export function overnightCheck(a: Analysis, s: Settings): OvernightCheck {
  const stats = a.stats[s.period];
  const { rec } = a;
  const problems: string[] = [];
  if (!stats || rec.buyPrice === null || rec.sellPrice === null || rec.qty === 0) return { ok: false, problems: ['Немає доцільної кількості або історії.'], trade: null };
  const trade = computeTrade({
    buyPrice: rec.buyPrice, sellPrice: Math.min(rec.sellPrice, (a.stats[7] ?? stats).typicalHigh), qty: rec.qty, buyMode: 'passive', sellMode: 'passive', fees: s.fees,
    relist: { ...s.relist, buyTimes: s.relist.buyTimes + OVERNIGHT.relists, sellTimes: s.relist.sellTimes + OVERNIGHT.relists },
  });
  const part = OVERNIGHT.hours / 24;
  if (a.liquidity !== 'high') problems.push('Загальна ліквідність не висока.');
  for (const [l, word, ahead] of [[a.entry, 'купівлі', rec.buyAhead], [a.exit, 'продажу', rec.sellAhead]] as const) {
    if (l.level === 'none' || l.level === 'low') problems.push(`Ліквідність ${word} низька.`);
    if (ahead + rec.qty > l.dailyUnits * part) problems.push(`Черга ${word} разом з вашим ордером (${fmtQty(ahead + rec.qty)} од.) більша за оцінений обсяг цього боку за ${OVERNIGHT.hours} год (${fmtQty(l.dailyUnits * part)} од.).`);
  }
  if (stats.volatility === null || stats.volatility > OVERNIGHT.maxVolatility) problems.push(`Ціна коливається сильніше за ${fmtPct(OVERNIGHT.maxVolatility, 0)} на день.`);
  if (stats.trend < OVERNIGHT.maxFall) problems.push(`Ціна падає: ${fmtPct(stats.trend)} за період.`);
  const rivals = a.book.book.recentBuys + a.book.book.recentSells;
  if (rivals > OVERNIGHT.maxRivals) problems.push(`Багато конкурентів: ${rivals} ордерів змінено за добу.`);
  const depth = Math.min(a.buyDepth.value, a.sellDepth.value);
  if (depth < trade.requiredCapital) problems.push(`Значуща глибина ${fmtShort(depth)} ISK менша за позицію.`);
  if (a.flags.some((f) => f.severity === 'danger')) problems.push('Є попередження про небезпеку.');
  if (trade.netRoi < s.minRoi) problems.push(`Обережний ROI ${fmtPct(trade.netRoi)} нижчий за ваш мінімум.`);
  return { ok: problems.length === 0, problems, trade };
}

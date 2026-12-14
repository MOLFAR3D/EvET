import { breakEvenSellPrice, computeTrade, maxAffordableQty, maxBuyPrice, type TradeResult } from './finance';
import { fmtPct, fmtPrice, fmtQty, fmtShort } from './format';
import { depthWithin, type Depth } from './orderIndex';
import { itemCap, PROFILES, WEIGHT_LABELS, type ScoreKey, type Settings } from './settings';
import { daysInPeriod, periodStats, PERIODS, type Period, type PeriodStats } from './stats';
import { ceilToTick, floorToTick, nextDown, nextUp } from './ticks';
import type { BookEntry, DataStamp, HistoryDay, HistoryEntry, Level } from './types';

export type Freshness = 'fresh' | 'aging' | 'stale';
export type Risk = 'low' | 'medium' | 'high';
export type Liquidity = 'none' | 'low' | 'medium' | 'high';
export type Placement = 'outbid' | 'join' | 'behind' | 'limited' | 'history';

export interface Flag {
  id: string;
  severity: 'warn' | 'danger';
  text: string;
  /** Built on an unverified estimate, not on observed data. Such a flag never makes an item high-risk by itself. */
  estimate?: true;
}

/** One side of a planned trade: buying is the entry, selling is the exit. */
export interface SideLiquidity {
  level: Liquidity;
  /**
   * Observed: on how many of the last trading days the regional price reached today's best price of this side.
   * Null with fewer than 3 trading days.
   */
  touched: { days: number; of: number } | null;
  /** Estimate from the average price, 0 to 1. Null when it cannot be estimated. Never proof of execution. */
  estimatedShare: number | null;
  /** Estimated regional units per day on this side, after the limits put on the estimate. */
  dailyUnits: number;
}

export interface Recommendation {
  /** Prices exist even when the trade loses money, so that the loss stays visible. */
  buyPrice: number | null;
  sellPrice: number | null;
  buyPlacement: Placement | null;
  sellPlacement: Placement | null;
  /** 0 when the trade does not reach the minimum ROI or volume is unknown. */
  qty: number;
  worthwhile: boolean;
  /** Result for the suggested quantity, or for one typical position when the quantity is 0. */
  trade: TradeResult | null;
  tradeQty: number;
  breakEven: number | null;
  reasons: string[];
  /** Units that stand in front of the suggested orders. */
  buyAhead: number;
  sellAhead: number;
}

export interface ScorePart {
  key: ScoreKey;
  label: string;
  /** 0 to 100 before weighting. */
  value: number;
  weight: number;
  /** Points added to the final score. */
  points: number;
  note: string;
}

export interface Score {
  total: number;
  parts: ScorePart[];
  /** Limits applied after weighting. */
  caps: { limit: number; reason: string }[];
}

export interface Analysis {
  typeId: number;
  bestBuy: number | null;
  bestSell: number | null;
  spread: number | null;
  /** Percent of the best buy price. */
  spreadPct: number | null;
  buyDepth: Depth;
  sellDepth: Depth;
  stats: Record<Period, PeriodStats | null>;
  entry: SideLiquidity;
  exit: SideLiquidity;
  /** Units per day both orders together can count on. An estimate that limits the quantity. */
  usableFlow: number;
  rec: Recommendation;
  score: Score;
  flags: Flag[];
  risk: Risk;
  liquidity: Liquidity;
  freshness: Freshness;
  book: BookEntry;
  history: HistoryEntry | null;
}

/** Depth is measured inside this distance from the best price, percent. */
export const DEPTH_PERCENT = 5;

export function freshnessOf(d: DataStamp, staleMinutes: number, now: number): Freshness {
  if (now < d.expires) return 'fresh';
  return now - d.lastModified > staleMinutes * 60_000 ? 'stale' : 'aging';
}

/** Cautious daily volume: one huge day must not inflate it. Regional. */
export function typicalFlow(s: PeriodStats | null): number {
  if (!s) return 0;
  return s.medianDailyVolume > 0 ? Math.min(s.avgDailyVolume, s.medianDailyVolume) : s.avgDailyVolume / 2;
}

/**
 * Rough part of the traded volume that reaches buy orders, 0 to 1. The average trade price lies between
 * the two sides: near the selling price most units were probably bought from sell orders.
 * ESI does not publish which side a trade came from, and the regional average mixes stations and hours,
 * so this is a hint. 0 means "the average is at the selling price", not "buy orders never fill".
 * Null when the spread is too narrow or the market has moved.
 */
export function buySideShare(average: number, bid: number, ask: number): number | null {
  if (!(bid > 0) || ask < bid * 1.05) return null;
  const x = (average - bid) / (ask - bid);
  return x < -0.25 || x > 1.25 ? null : 1 - Math.min(1, Math.max(0, x));
}

/** The estimate may shrink a position, but never below these parts of the volume. */
const SHARE_FLOOR = 0.1;
const SHARE_FLOOR_OBSERVED = 0.25;

/** Part of the volume used in calculations: the estimate, held back where observed days contradict it. */
function cautiousShare(estimate: number | null, touched: SideLiquidity['touched']): number {
  if (estimate === null) return 0.5;
  return Math.max(touched && touched.days / touched.of >= 0.5 ? SHARE_FLOOR_OBSERVED : SHARE_FLOOR, estimate);
}

/** Balanced trade counts in full, the weaker side of an unbalanced one in proportion. */
const sideFactor = (share: number) => Math.min(1, share * 2);

/** The last 7 days describe the current price better, a quiet item needs the whole period. */
function touchedDays(history: HistoryEntry | null, period: Period, reached: (d: HistoryDay) => boolean): SideLiquidity['touched'] {
  if (!history) return null;
  const week = daysInPeriod(history.days, 7, history.lastModified);
  const days = week.length >= 5 ? week : daysInPeriod(history.days, period, history.lastModified);
  return days.length < 3 ? null : { days: days.filter(reached).length, of: days.length };
}

function sideLiquidity(stats: PeriodStats | null, estimate: number | null, touched: SideLiquidity['touched']): SideLiquidity {
  if (!stats || stats.avgDailyVolume === 0) return { level: 'none', touched, estimatedShare: estimate, dailyUnits: 0 };
  const share = cautiousShare(estimate, touched);
  const trades = stats.avgDailyTrades * share;
  const seen = touched ? touched.days / touched.of : 0;
  return {
    level: trades >= 25 && seen >= 0.7 ? 'high' : trades >= 5 && seen >= 0.4 ? 'medium' : 'low',
    touched, estimatedShare: estimate, dailyUnits: typicalFlow(stats) * share,
  };
}

/** Daily units both orders can realistically compete for: the weaker side sets the pace. */
export function usableFlow(stats: PeriodStats | null, entry: SideLiquidity, exit: SideLiquidity): number {
  const flow = typicalFlow(stats);
  return flow === 0 ? 0 : flow * sideFactor(Math.min(entry.dailyUnits, exit.dailyUnits) / flow);
}

interface Spot {
  price: number;
  placement: Placement;
  ahead: number;
}

/**
 * Picks a place in the queue. The best paid place whose queue is short enough wins,
 * stepping in front of everybody is only the fallback.
 */
function chooseSpot(levels: Level[], side: 'buy' | 'sell', allowedAhead: number, maxOffset: number): Spot | null {
  const best = levels[0]?.[0];
  if (best === undefined) return null;
  let spot: Spot = { price: side === 'buy' ? nextUp(best) : nextDown(best), placement: 'outbid', ahead: 0 };
  let ahead = 0;
  for (const [i, [price, volume]] of levels.slice(0, 8).entries()) {
    ahead += volume;
    if (ahead > allowedAhead || (Math.abs(price - best) / best) * 100 > maxOffset) break;
    spot = { price, placement: i === 0 ? 'join' : 'behind', ahead };
  }
  return spot;
}

const ORDER_WORDS = {
  buy: { front: 'перебиває найкращий ордер купівлі на один крок ціни', join: 'стає поруч із найкращим ордером купівлі', behind: 'стоїть трохи нижче найкращого ордера купівлі' },
  sell: { front: 'підрізає найдешевший ордер продажу на один крок ціни', join: 'стає поруч із найдешевшим ордером продажу', behind: 'стоїть трохи вище найдешевшого ордера продажу' },
};

function explainSpot(side: 'buy' | 'sell', s: Spot, flow: number, units: number): string {
  const w = ORDER_WORDS[side];
  const name = side === 'buy' ? 'Купівля' : 'Продаж';
  if (s.placement === 'outbid')
    return `${name} ${fmtPrice(s.price)}: ${w.front}, бо черга за найкращою ціною задовга для обсягу цього боку ринку, приблизно ${fmtQty(units)} од. на день (оцінка).`;
  return `${name} ${fmtPrice(s.price)}: ${s.placement === 'join' ? w.join : w.behind}. Попереду ${fmtQty(s.ahead)} од., це ${fmtPct((s.ahead / flow) * 100, 0)} денного обсягу регіону, тож гнатися за першим місцем немає потреби.`;
}

export function recommend(book: BookEntry, stats: PeriodStats | null, s: Settings, entry: SideLiquidity, exit: SideLiquidity): Recommendation {
  const p = PROFILES[s.riskProfile];
  const flow = typicalFlow(stats);
  const allowed = (side: SideLiquidity) => Math.min(flow, side.dailyUnits * 2) * p.queueShare;
  const reasons: string[] = [];
  const none: Recommendation = {
    buyPrice: null, sellPrice: null, buyPlacement: null, sellPlacement: null, qty: 0, worthwhile: false, trade: null, tradeQty: 0, breakEven: null, reasons, buyAhead: 0, sellAhead: 0,
  };

  let sell = chooseSpot(book.book.sells, 'sell', allowed(exit), p.maxOffset);
  if (sell) {
    const usual = stats ? stats.typicalHigh : null;
    if (usual && sell.price > usual * 1.1) {
      reasons.push(`Найдешевший продаж ${fmtPrice(sell.price)} помітно вищий за звичний денний максимум ${fmtPrice(usual)} за ${stats!.period} дн. Ціль знижено до звичного рівня.`);
      sell = { price: floorToTick(usual), placement: 'history', ahead: 0 };
    } else reasons.push(explainSpot('sell', sell, flow, exit.dailyUnits));
  } else if (stats) {
    sell = { price: floorToTick(stats.typicalHigh), placement: 'history', ahead: 0 };
    reasons.push(`Ордерів продажу на станції немає. Ціль ${fmtPrice(sell.price)} взято зі звичного денного максимуму, вона не підтверджена ринком.`);
  }

  let buy = chooseSpot(book.book.buys, 'buy', allowed(entry), p.maxOffset);
  if (buy) reasons.push(explainSpot('buy', buy, flow, entry.dailyUnits));
  else if (stats) {
    buy = { price: ceilToTick(stats.typicalLow), placement: 'history', ahead: 0 };
    reasons.push(`Доступних ордерів купівлі немає. Ціну ${fmtPrice(buy.price)} взято зі звичного денного мінімуму.`);
  }
  if (!sell || !buy) {
    reasons.push('Для рекомендації бракує ордерів та історії.');
    return none;
  }

  const base = {
    sellPrice: sell.price, buyMode: 'passive' as const, sellMode: 'passive' as const, fees: s.fees, relist: s.relist,
  };
  const cap = Math.min(itemCap(s), s.budget);
  const affordable = (price: number) => maxAffordableQty({ ...base, buyPrice: price }, cap);
  const usable = usableFlow(stats, entry, exit);
  const volumeCap = usable > 0 ? Math.max(1, Math.floor(usable * p.volumeShare)) : 0;
  const sized = (price: number) => Math.max(1, Math.min(affordable(price), volumeCap || Infinity));

  // The purchase price may be lowered a little to reach the minimum ROI, but not out of the market.
  const limit = maxBuyPrice({ ...base, qty: sized(buy.price) }, s.minRoi);
  const best = book.book.buys[0]?.[0];
  if (limit && buy.price > limit.valid && best !== undefined && limit.valid >= best * (1 - p.maxOffset / 100)) {
    reasons.push(`Ціну купівлі обмежено до ${fmtPrice(limit.valid)}: дорожче чистий ROI впаде нижче мінімуму ${fmtPct(s.minRoi)}. Ордер стоятиме нижче найкращого.`);
    const price = limit.valid;
    buy = { price, placement: 'limited', ahead: book.book.buys.reduce((n, [p, volume]) => (p >= price ? n + volume : n), 0) };
  }

  const tradeQty = sized(buy.price);
  const t = { ...base, buyPrice: buy.price, qty: tradeQty };
  const trade = computeTrade(t);
  const worthwhile = trade.netRoi >= s.minRoi;
  const can = affordable(buy.price);
  const qty = worthwhile ? Math.min(can, volumeCap) : 0;

  if (trade.netProfit < 0)
    reasons.push(`Після комісій пара збиткова: ${fmtPct(trade.netRoi)}. Спред менший за витрати на ордери й податок.`);
  else if (!worthwhile) reasons.push(`Чистий ROI ${fmtPct(trade.netRoi)} нижчий за ваш мінімум ${fmtPct(s.minRoi)}.`);
  else if (volumeCap === 0) reasons.push('Кількість не пропонується: немає історії торгів, тож обсяг невідомий.');
  else if (can === 0) reasons.push(`Одна одиниця дорожча за ліміт на предмет ${fmtShort(cap)} ISK.`);
  else if (volumeCap <= can)
    reasons.push(`Кількість ${fmtQty(qty)} обмежена обсягом: не більше ${fmtPct(p.volumeShare * 100, 0)} звичного денного обсягу регіону (${fmtQty(flow)} од.)${usable < flow * 0.8 ? ', зменшеного, бо за оцінкою угоди йдуть переважно з одного боку ринку' : ''}.`);
  else reasons.push(`Кількість ${fmtQty(qty)} обмежена капіталом: не більше ${fmtPct(s.maxAllocation, 0)} бюджету на один предмет.`);

  return {
    buyPrice: buy.price, sellPrice: sell.price, buyPlacement: buy.placement, sellPlacement: sell.placement,
    qty, worthwhile, trade, tradeQty, breakEven: breakEvenSellPrice(t)?.valid ?? null, reasons, buyAhead: buy.ahead, sellAhead: sell.ahead,
  };
}

export function liquidityOf(s: PeriodStats | null): Liquidity {
  if (!s || s.avgDailyVolume === 0) return 'none';
  const share = s.activeDays / s.period;
  if (s.avgDailyTrades >= 50 && share >= 0.9) return 'high';
  return s.avgDailyTrades >= 10 && share >= 0.7 ? 'medium' : 'low';
}

function findFlags(a: Omit<Analysis, 'flags' | 'score' | 'risk'>, stats: PeriodStats | null, s: Settings): Flag[] {
  const p = PROFILES[s.riskProfile];
  const flags: Flag[] = [];
  const add = (id: string, severity: Flag['severity'], text: string) => flags.push({ id, severity, text });
  const { trade } = a.rec;

  if (a.bestBuy === null || a.bestSell === null) add('one-sided', 'danger', 'На станції немає ордерів з одного боку, ціна не підтверджена.');
  if (trade && trade.netProfit < 0) add('negative-margin', 'danger', `Чиста маржа від'ємна: ${fmtPct(trade.netRoi)}.`);
  else if (trade && trade.netRoi < s.minRoi) add('low-margin', 'warn', `Чистий ROI нижчий за мінімум ${fmtPct(s.minRoi)}.`);

  if (!stats || stats.activeDays < Math.min(5, stats.period))
    add('short-history', 'danger', stats ? `Угоди були лише в ${stats.activeDays} дн. з ${stats.period}.` : 'Немає історії торгів за період.');
  else {
    if (stats.avgDailyTrades < 3 || stats.activeDays < stats.period / 2)
      add('low-volume', 'danger', `Дуже мало угод: ${fmtQty(stats.avgDailyTrades)} на день, активних днів ${stats.activeDays} з ${stats.period}.`);
    if (stats.priceSpike > 1.5 || stats.lastAverage > stats.average * 1.3)
      add('price-spike', 'danger', `Стрибок ціни: до ${fmtPct((stats.priceSpike - 1) * 100, 0)} понад звичний рівень періоду.`);
    if (stats.trend < -15)
      add('falling', stats.trend < -35 ? 'danger' : 'warn', `Ціна падає: ${fmtPct(stats.trend)} за ${stats.period} дн. Поки ордер купівлі виконається, продаж може подешевшати.`);
    if (stats.volatility !== null && stats.volatility > p.maxVolatility)
      add('volatility', 'warn', `Ціна коливається на ${fmtPct(stats.volatility)} за день, для вашого профілю межа ${fmtPct(p.maxVolatility, 0)}.`);
    for (const [side, at, l] of [['buy', a.bestBuy, a.entry], ['sell', a.bestSell, a.exit]] as const) {
      const { touched, estimatedShare } = l;
      const seen = touched ? touched.days / touched.of : 1;
      const word = side === 'buy' ? 'опускалася до найкращої купівлі' : 'піднімалася до найдешевшого продажу';
      // Observed first: did regional prices ever come to this price? The estimate only adds a softer remark.
      if (at !== null && touched && seen < 0.4)
        add(`${side}-unproven`, touched.days === 0 ? 'danger' : 'warn', `Ціна в регіоні ${word} ${fmtPrice(at)} ${touched.days === 0 ? `жодного разу за останні ${touched.of} торгових днів` : `лише ${touched.days} з останніх ${touched.of} торгових днів`}.`);
      else if (estimatedShare !== null && estimatedShare < 0.2)
        flags.push({ id: `${side}-estimate`, severity: 'warn', estimate: true, text: `Середня ціна близька до ${side === 'buy' ? 'продажу, тож купують, імовірно, переважно з ордерів продажу' : 'купівлі, тож продають, імовірно, переважно в ордери купівлі'}. Це непряма оцінка: ESI не показує, які ордери виконалися.` });
    }
    const signs: string[] = [];
    if (a.bestSell !== null && a.bestSell > stats.max * 1.2) signs.push('продаж дорожчий за максимум періоду');
    if (a.bestBuy !== null && a.bestBuy > stats.max) signs.push('купівля дорожча за максимум періоду');
    if (stats.volumeSpike > 10 && stats.priceSpike > 1.3) signs.push('обсяг і ціна підскочили разом');
    const [first, second] = a.book.book.buys;
    if (first && second && first[2] === 1 && first[0] > second[0] * 1.15) signs.push('найкраща купівля тримається на одному ордері, далеко від решти');
    if (signs.length) add('manipulation', 'danger', `Можлива маніпуляція: ${signs.join(', ')}.`);
  }

  if (a.spreadPct !== null && a.spreadPct > p.maxSpread)
    add('wide-spread', a.spreadPct > 100 ? 'danger' : 'warn', `Незвично широкий спред ${fmtPct(a.spreadPct, 0)}. Часто так виглядає ринок без реального попиту.`);
  if (a.book.book.buyOrders < 3 || a.book.book.sellOrders < 3)
    add('thin', 'warn', `Мало ордерів: купівля ${a.book.book.buyOrders}, продаж ${a.book.book.sellOrders}.`);
  else if (trade && a.rec.qty > 0 && a.buyDepth.value < trade.grossPurchase)
    add('thin', 'warn', `Слабка глибина купівлі: біля найкращої ціни лише ${fmtShort(a.buyDepth.value)} ISK. Швидко вийти з позиції буде дорого.`);
  if (a.rec.buyPrice !== null && a.rec.buyPrice > itemCap(s)) add('capital', 'warn', `Одна одиниця дорожча за ліміт на предмет ${fmtShort(itemCap(s))} ISK.`);
  if (a.freshness === 'stale') add('stale', 'warn', 'Ордери застаріли, оновіть дані перед рішенням.');
  return flags;
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));
const logScale = (value: number, from: number, to: number) => (value <= 0 ? 0 : clamp(((Math.log10(value) - from) / (to - from)) * 100));

function scoreOf(a: Omit<Analysis, 'score' | 'risk'>, stats: PeriodStats | null, s: Settings, now: number): Score {
  const { trade, qty } = a.rec;
  const roi = trade?.netRoi ?? 0;
  const pref = Math.max(0.1, s.preferredRoi);
  const thinner = Math.min(a.buyDepth.value, a.sellDepth.value);
  const rivals = a.book.book.recentBuys + a.book.book.recentSells;
  const used = trade && qty > 0 ? trade.requiredCapital / Math.max(1, itemCap(s)) : 0;
  const age = Math.max(0, now - a.book.lastModified) / 60_000;
  const has = (id: string) => a.flags.find((f) => f.id === id);
  const dead = [has('buy-unproven'), has('sell-unproven')].some((f) => f?.severity === 'danger');
  // Observed facts weigh much more than the estimate of the trading side.
  const doubt = (side: string) => (has(`${side}-unproven`) ? (has(`${side}-unproven`)!.severity === 'danger' ? 60 : 30) : has(`${side}-estimate`) ? 10 : 0);
  const spoiled = (has('manipulation') ? 60 : 0) + doubt('buy') + doubt('sell') + (has('price-spike') ? 40 : 0) + (has('falling') ? 25 : 0) + (has('wide-spread') ? (has('wide-spread')!.severity === 'danger' ? 60 : 30) : 0);

  const values: Record<ScoreKey, [number, string]> = {
    roi: [clamp(roi <= pref ? (roi / pref) * 80 : 80 + ((roi - pref) / pref) * 20), `${fmtPct(roi)} при бажаних ${fmtPct(pref)}`],
    volume: [stats ? logScale(stats.avgDailyValue, 6, 10) : 0, stats ? `${fmtShort(stats.avgDailyValue)} ISK на день у регіоні` : 'історії немає'],
    depth: [logScale(thinner, 6, 9.5), `${fmtShort(thinner)} ISK у межах ${DEPTH_PERCENT}% на тонший бік`],
    stability: [
      stats?.volatility == null ? 0 : clamp(100 - stats.volatility * 8 - Math.max(0, Math.abs(stats.trend) - 5) * 2),
      stats?.volatility == null ? 'замало днів' : `коливання ${fmtPct(stats.volatility)} на день, тренд ${fmtPct(stats.trend)}`,
    ],
    competition: [clamp(100 - rivals * 1.5), `${rivals} ордерів виставлено або змінено за добу`],
    capital: [clamp(used * 100), qty > 0 ? `обсяг дозволяє використати ${fmtPct(Math.min(1, used) * 100, 0)} ліміту на предмет` : 'немає доцільної кількості'],
    freshness: [clamp(100 - Math.max(0, age - 5) * (100 / Math.max(10, s.staleMinutes * 2))), `ордерам ${fmtQty(Math.floor(age))} хв`],
    integrity: [clamp(100 - spoiled), spoiled ? 'ціни погано підтверджені, див. попередження' : 'ціни підтверджені історією, підозрілих ознак немає'],
  };
  const sum = Object.values(s.weights).reduce((x, y) => x + y, 0) || 1;
  const parts = (Object.keys(values) as ScoreKey[]).map((key): ScorePart => {
    const [value, note] = values[key];
    return { key, label: WEIGHT_LABELS[key], value, weight: s.weights[key], points: (value * s.weights[key]) / sum, note };
  });

  const caps: Score['caps'] = [];
  if (roi <= 0) caps.push({ limit: 10, reason: 'пара не приносить прибутку' });
  else if (roi < s.minRoi) caps.push({ limit: 40, reason: 'ROI нижчий за ваш мінімум' });
  if (has('one-sided')) caps.push({ limit: 15, reason: 'ордери лише з одного боку' });
  if (has('short-history')) caps.push({ limit: 30, reason: 'недостатньо історії' });
  if (has('low-volume')) caps.push({ limit: 30, reason: 'дуже мало угод' });
  if (has('manipulation')) caps.push({ limit: 45, reason: 'ознаки маніпуляції' });
  if (has('falling')?.severity === 'danger') caps.push({ limit: 50, reason: 'ціна стрімко падає' });
  if (dead) caps.push({ limit: 50, reason: 'однієї з цін регіон останнім часом не досягав' });
  if (a.freshness === 'stale') caps.push({ limit: 60, reason: 'застарілі дані' });
  const raw = parts.reduce((x, part) => x + part.points, 0);
  return { total: Math.round(Math.min(raw, ...caps.map((c) => c.limit))), parts, caps: caps.filter((c) => c.limit < raw) };
}

export function riskOf(flags: Flag[]): Risk {
  if (flags.some((f) => f.severity === 'danger')) return 'high';
  return flags.length === 0 ? 'low' : flags.filter((f) => !f.estimate).length >= 3 ? 'high' : 'medium';
}

/** Complete picture of one item. Pure: equal inputs always give an equal result. */
export function analyze(typeId: number, book: BookEntry, history: HistoryEntry | null, s: Settings, now: number): Analysis {
  const stats = Object.fromEntries(
    PERIODS.map((p) => [p, history ? periodStats(history.days, p, history.lastModified) : null]),
  ) as Record<Period, PeriodStats | null>;
  const main = stats[s.period];
  const bestBuy = book.book.buys[0]?.[0] ?? null;
  const bestSell = book.book.sells[0]?.[0] ?? null;
  const spread = bestBuy !== null && bestSell !== null ? bestSell - bestBuy : null;
  const recent = stats[7] ?? main;
  // An inflated lowest offer says nothing about where trades happen, the usual high replaces it.
  const ask = bestSell !== null && main ? Math.min(bestSell, main.typicalHigh * 1.1) : bestSell;
  const buyShare = recent && bestBuy !== null && ask !== null ? buySideShare(recent.average, bestBuy, ask) : null;
  const entry = sideLiquidity(main, buyShare, bestBuy === null ? null : touchedDays(history, s.period, (d) => d.lowest <= nextUp(bestBuy)));
  const exit = sideLiquidity(main, buyShare === null ? null : 1 - buyShare, bestSell === null ? null : touchedDays(history, s.period, (d) => d.highest >= nextDown(bestSell)));
  const base = {
    typeId, bestBuy, bestSell, spread,
    spreadPct: spread !== null ? (spread / bestBuy!) * 100 : null,
    buyDepth: depthWithin(book.book.buys, DEPTH_PERCENT),
    sellDepth: depthWithin(book.book.sells, DEPTH_PERCENT),
    stats, entry, exit, usableFlow: usableFlow(main, entry, exit), rec: recommend(book, main, s, entry, exit),
    liquidity: liquidityOf(main),
    freshness: freshnessOf(book, s.staleMinutes, now),
    book, history,
  };
  const flags = findFlags(base, main, s);
  return { ...base, flags, risk: riskOf(flags), score: scoreOf({ ...base, flags }, main, s, now) };
}

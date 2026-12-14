import { applyRate, maxC, percentToPpm, toCents, toIsk, type Cents } from './money';
import { ceilToTick, floorToTick } from './ticks';

export type Mode = 'passive' | 'immediate';

export interface Fees {
  /** Percent of gross sale value. Always paid by the seller. */
  salesTax: number;
  /** Percent of order value. Charged when an order is placed, not on immediate trades. */
  buyBroker: number;
  sellBroker: number;
}

export interface RelistPlan {
  /** Expected number of price changes. */
  buyTimes: number;
  sellTimes: number;
  /** Percent off the broker fee on modification: 50 without Advanced Broker Relations. */
  discount: number;
}

export interface TradeInput {
  buyPrice: number;
  sellPrice: number;
  qty: number;
  buyMode: Mode;
  sellMode: Mode;
  fees: Fees;
  additionalCosts?: number;
  relist?: RelistPlan;
}

export interface TradeResult {
  grossPurchase: number;
  buyBrokerFee: number;
  acquisitionCost: number;
  grossRevenue: number;
  salesTax: number;
  sellBrokerFee: number;
  netRevenue: number;
  relistCost: number;
  additionalCosts: number;
  /** Broker fees, sales tax, relisting and additional costs together. */
  totalCosts: number;
  /** Acquisition plus relisting and additional costs. */
  requiredCapital: number;
  netProfit: number;
  netProfitPerUnit: number;
  /** Percent of acquisition cost. */
  netRoi: number;
}

export const MIN_BROKER_FEE = 100;
const MIN_BROKER_CENTS = toCents(MIN_BROKER_FEE);
const MAX_PRICE_CENTS = toCents(10_000_000_000_000);

/** Broker fee of one order. A zero rate means the player switched the fee off. */
export function brokerFee(value: Cents, percent: number, mode: Mode): Cents {
  if (mode === 'immediate' || percent === 0 || value === 0n) return 0n;
  return maxC(MIN_BROKER_CENTS, applyRate(value, percentToPpm(percent)));
}

/**
 * Fee for one price change. The part on the new order value is discounted, a raise
 * also pays the full broker rate on the added value. Source: EVE University wiki.
 */
export function relistFee(newValue: Cents, oldValue: Cents, percent: number, discount: number): Cents {
  if (percent === 0 || newValue === 0n) return 0n;
  const ppm = percentToPpm(percent);
  const part = applyRate(applyRate(newValue, ppm), percentToPpm(Math.max(0, 100 - discount)));
  const raise = newValue > oldValue ? applyRate(newValue - oldValue, ppm) : 0n;
  return maxC(MIN_BROKER_CENTS, part + raise);
}

export function assertQty(qty: number): void {
  if (!Number.isSafeInteger(qty) || qty < 0) throw new RangeError('Quantity must be a whole number');
}

interface Raw {
  gross: Cents; buyFee: Cents; acquisition: Cents; revenue: Cents; tax: Cents; sellFee: Cents;
  net: Cents; relist: Cents; extra: Cents; profit: Cents;
}

function compute(t: TradeInput, buy: Cents, sell: Cents): Raw {
  assertQty(t.qty);
  const q = BigInt(t.qty);
  const gross = buy * q;
  const buyFee = brokerFee(gross, t.fees.buyBroker, t.buyMode);
  const acquisition = gross + buyFee;
  const revenue = sell * q;
  const tax = applyRate(revenue, percentToPpm(t.fees.salesTax));
  const sellFee = brokerFee(revenue, t.fees.sellBroker, t.sellMode);
  const net = revenue - tax - sellFee;
  let relist = 0n;
  if (t.relist) {
    const { buyTimes, sellTimes, discount } = t.relist;
    if (t.buyMode === 'passive') relist += BigInt(Math.max(0, Math.trunc(buyTimes))) * relistFee(gross, gross, t.fees.buyBroker, discount);
    if (t.sellMode === 'passive') relist += BigInt(Math.max(0, Math.trunc(sellTimes))) * relistFee(revenue, revenue, t.fees.sellBroker, discount);
  }
  const extra = t.qty === 0 ? 0n : toCents(Math.max(0, t.additionalCosts ?? 0));
  return { gross, buyFee, acquisition, revenue, tax, sellFee, net, relist, extra, profit: net - acquisition - relist - extra };
}

export function computeTrade(t: TradeInput): TradeResult {
  const r = compute(t, toCents(t.buyPrice), toCents(t.sellPrice));
  const acquisition = toIsk(r.acquisition);
  const profit = toIsk(r.profit);
  return {
    grossPurchase: toIsk(r.gross),
    buyBrokerFee: toIsk(r.buyFee),
    acquisitionCost: acquisition,
    grossRevenue: toIsk(r.revenue),
    salesTax: toIsk(r.tax),
    sellBrokerFee: toIsk(r.sellFee),
    netRevenue: toIsk(r.net),
    relistCost: toIsk(r.relist),
    additionalCosts: toIsk(r.extra),
    totalCosts: toIsk(r.buyFee + r.tax + r.sellFee + r.relist + r.extra),
    requiredCapital: toIsk(r.acquisition + r.relist + r.extra),
    netProfit: profit,
    netProfitPerUnit: t.qty > 0 ? profit / t.qty : 0,
    netRoi: acquisition > 0 ? (profit / acquisition) * 100 : 0,
  };
}

/** profit >= target % of acquisition, compared in integers. */
function meets(r: Raw, targetPpm: bigint): boolean {
  return r.profit * 1_000_000n >= r.acquisition * targetPpm;
}

export interface SolvedPrice {
  /** Exact threshold to 0.01 ISK. */
  exact: number;
  /** Closest price the market accepts that still meets the target. */
  valid: number;
}

/** Lowest selling price that reaches the target net ROI. Target 0 is break-even. */
export function sellPriceForRoi(t: Omit<TradeInput, 'sellPrice'>, targetRoi: number): SolvedPrice | null {
  if (t.qty <= 0) return null;
  const target = percentToPpm(targetRoi);
  const buy = toCents(t.buyPrice);
  const full = { ...t, sellPrice: 0 };
  if (!meets(compute(full, buy, MAX_PRICE_CENTS), target)) return null;
  let lo = 0n;
  let hi = MAX_PRICE_CENTS;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (meets(compute(full, buy, mid), target)) hi = mid;
    else lo = mid + 1n;
  }
  const exact = toIsk(lo);
  return { exact, valid: ceilToTick(exact) };
}

export function breakEvenSellPrice(t: Omit<TradeInput, 'sellPrice'>): SolvedPrice | null {
  return sellPriceForRoi(t, 0);
}

/** Highest purchase price that still reaches the target net ROI at this selling price. */
export function maxBuyPrice(t: Omit<TradeInput, 'buyPrice'>, targetRoi = 0): SolvedPrice | null {
  if (t.qty <= 0) return null;
  const target = percentToPpm(targetRoi);
  const sell = toCents(t.sellPrice);
  const full = { ...t, buyPrice: 0 };
  if (!meets(compute(full, 1n, sell), target)) return null;
  let lo = 1n;
  let hi = sell + 1n;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (meets(compute(full, mid, sell), target)) lo = mid;
    else hi = mid - 1n;
  }
  const exact = toIsk(lo);
  return { exact, valid: floorToTick(exact) };
}

/** Largest quantity whose complete required capital fits the budget. */
export function maxAffordableQty(t: Omit<TradeInput, 'qty'>, budget: number): number {
  if (!(t.buyPrice > 0) || !(budget > 0)) return 0;
  const limit = toCents(budget);
  const fits = (qty: number) => {
    const r = compute({ ...t, qty }, toCents(t.buyPrice), toCents(t.sellPrice));
    return r.acquisition + r.relist + r.extra <= limit;
  };
  let lo = 0;
  let hi = Math.min(Math.floor(budget / t.buyPrice), Number.MAX_SAFE_INTEGER - 1);
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

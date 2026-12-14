import type { Analysis } from './analyze';
import { breakEvenSellPrice, computeTrade, type Fees, type Mode, type TradeInput, type TradeResult } from './finance';
import { fmtPct, fmtPrice, fmtShort } from './format';
import { itemCap, type Settings } from './settings';
import { isValidPrice } from './ticks';

export interface BasketItem {
  typeId: number;
  name: string;
  buyPrice: number;
  sellPrice: number;
  qty: number;
  buyMode: Mode;
  sellMode: Mode;
  fees: Fees;
  additionalCosts: number;
  addedAt: number;
  /** What the market looked like when the item was planned. */
  planned: { bestBuy: number | null; bestSell: number | null; roi: number; score: number | null; dataFrom: number | null };
}

export function tradeInput(i: Pick<BasketItem, 'buyPrice' | 'sellPrice' | 'qty' | 'buyMode' | 'sellMode' | 'fees' | 'additionalCosts'>, s: Settings): TradeInput {
  return {
    buyPrice: i.buyPrice, sellPrice: i.sellPrice, qty: i.qty, buyMode: i.buyMode, sellMode: i.sellMode,
    fees: i.fees, additionalCosts: i.additionalCosts, relist: s.relist,
  };
}

export const itemResult = (i: BasketItem, s: Settings): TradeResult => computeTrade(tradeInput(i, s));
export const itemBreakEven = (i: BasketItem, s: Settings): number | null =>
  i.qty > 0 ? (breakEvenSellPrice(tradeInput(i, s))?.valid ?? null) : null;

export function itemFromAnalysis(a: Analysis, name: string, s: Settings, now: number): BasketItem {
  return {
    typeId: a.typeId,
    name,
    buyPrice: a.rec.buyPrice ?? a.bestBuy ?? a.bestSell ?? 1,
    sellPrice: a.rec.sellPrice ?? a.bestSell ?? a.bestBuy ?? 1,
    qty: Math.max(1, a.rec.qty),
    buyMode: 'passive',
    sellMode: 'passive',
    fees: { ...s.fees },
    additionalCosts: 0,
    addedAt: now,
    planned: { bestBuy: a.bestBuy, bestSell: a.bestSell, roi: a.rec.trade?.netRoi ?? 0, score: a.score.total, dataFrom: a.book.lastModified },
  };
}

export interface Totals {
  items: number;
  buyOrders: number;
  sellOrders: number;
  grossPurchase: number;
  acquisitionCost: number;
  requiredCapital: number;
  brokerFees: number;
  salesTax: number;
  otherCosts: number;
  grossRevenue: number;
  netRevenue: number;
  netProfit: number;
  roi: number;
  remaining: number;
  /** Share of the largest position in the planned capital, percent. */
  concentration: number;
}

export function basketTotals(items: BasketItem[], s: Settings): Totals {
  const t: Totals = {
    items: items.length, buyOrders: 0, sellOrders: 0, grossPurchase: 0, acquisitionCost: 0, requiredCapital: 0, brokerFees: 0,
    salesTax: 0, otherCosts: 0, grossRevenue: 0, netRevenue: 0, netProfit: 0, roi: 0, remaining: s.budget, concentration: 0,
  };
  let largest = 0;
  for (const i of items) {
    const r = itemResult(i, s);
    if (i.qty > 0 && i.buyMode === 'passive') t.buyOrders++;
    if (i.qty > 0 && i.sellMode === 'passive') t.sellOrders++;
    t.grossPurchase += r.grossPurchase;
    t.acquisitionCost += r.acquisitionCost;
    t.requiredCapital += r.requiredCapital;
    t.brokerFees += r.buyBrokerFee + r.sellBrokerFee;
    t.salesTax += r.salesTax;
    t.otherCosts += r.relistCost + r.additionalCosts;
    t.grossRevenue += r.grossRevenue;
    t.netRevenue += r.netRevenue;
    t.netProfit += r.netProfit;
    largest = Math.max(largest, r.requiredCapital);
  }
  t.roi = t.acquisitionCost > 0 ? (t.netProfit / t.acquisitionCost) * 100 : 0;
  t.remaining = s.budget - t.requiredCapital;
  t.concentration = t.requiredCapital > 0 ? (largest / t.requiredCapital) * 100 : 0;
  return t;
}

export interface Notice {
  severity: 'warn' | 'danger';
  text: string;
}

/** Problems of a single planned trade. `now` data may be missing when the item was never analyzed. */
export function itemNotices(i: BasketItem, s: Settings, a: Analysis | null): Notice[] {
  const out: Notice[] = [];
  const r = itemResult(i, s);
  if (i.qty < 1) out.push({ severity: 'danger', text: 'Кількість має бути щонайменше 1.' });
  if (!isValidPrice(i.buyPrice)) out.push({ severity: 'danger', text: `Клієнт не прийме ціну купівлі ${fmtPrice(i.buyPrice)}: дозволено 4 значущі цифри.` });
  if (!isValidPrice(i.sellPrice)) out.push({ severity: 'danger', text: `Клієнт не прийме ціну продажу ${fmtPrice(i.sellPrice)}: дозволено 4 значущі цифри.` });
  if (r.netProfit < 0) out.push({ severity: 'danger', text: `Угода збиткова: ${fmtPct(r.netRoi)}.` });
  else if (r.netRoi < s.minRoi) out.push({ severity: 'warn', text: `ROI ${fmtPct(r.netRoi)} нижчий за ваш мінімум ${fmtPct(s.minRoi)}.` });
  if (r.requiredCapital > itemCap(s) + 0.005)
    out.push({ severity: 'warn', text: `Забагато капіталу в одному предметі: ${fmtPct((r.requiredCapital / s.budget) * 100, 0)} бюджету при ліміті ${fmtPct(s.maxAllocation, 0)}.` });
  if (!a) {
    out.push({ severity: 'warn', text: 'Поточних ринкових даних немає. Оновіть ринок, щоб перевірити план.' });
    return out;
  }
  if (a.freshness === 'stale') out.push({ severity: 'warn', text: 'Ринкові дані застаріли.' });
  if (i.buyMode === 'passive' && a.bestSell !== null && i.buyPrice >= a.bestSell)
    out.push({ severity: 'danger', text: `Ціна купівлі не нижча за найдешевший продаж ${fmtPrice(a.bestSell)}: ордер виконається одразу як миттєва купівля.` });
  if (i.sellMode === 'passive' && a.bestBuy !== null && i.sellPrice <= a.bestBuy)
    out.push({ severity: 'danger', text: `Ціна продажу не вища за найкращу купівлю ${fmtPrice(a.bestBuy)}: ордер виконається одразу як миттєвий продаж.` });
  // Market dangers that do not depend on the planned prices alone.
  const relevant = new Set([...(i.buyMode === 'passive' ? ['buy-unproven'] : []), ...(i.sellMode === 'passive' ? ['sell-unproven'] : []), 'falling', 'price-spike', 'manipulation', 'low-volume', 'short-history']);
  for (const f of a.flags) if (f.severity === 'danger' && relevant.has(f.id)) out.push({ severity: 'danger', text: f.text });
  if (a.bestSell !== null && r.netProfit >= 0) {
    const today = computeTrade({ ...tradeInput(i, s), sellPrice: Math.min(i.sellPrice, a.bestSell) });
    if (today.netRoi < 0) out.push({ severity: 'danger', text: `Ринок змінився: найдешевший продаж уже ${fmtPrice(a.bestSell)}, за такою ціною план збитковий.` });
    else if (today.netRoi < s.minRoi) out.push({ severity: 'warn', text: `Найдешевший продаж зараз ${fmtPrice(a.bestSell)}, за такою ціною ROI лише ${fmtPct(today.netRoi)}.` });
  }
  return out;
}

export function basketNotices(items: BasketItem[], s: Settings): Notice[] {
  const t = basketTotals(items, s);
  const out: Notice[] = [];
  if (t.remaining < -0.005) out.push({ severity: 'danger', text: `Бюджет перевищено на ${fmtShort(-t.remaining)} ISK.` });
  if (s.budget > s.totalCapital) out.push({ severity: 'warn', text: 'Торговий бюджет більший за загальний капітал.' });
  if (t.buyOrders > s.orderSlots) out.push({ severity: 'danger', text: `Ордерів купівлі ${t.buyOrders}, а слотів лише ${s.orderSlots}.` });
  else if (t.buyOrders + t.sellOrders > s.orderSlots)
    out.push({ severity: 'warn', text: `Купівля й продаж разом займуть ${t.buyOrders + t.sellOrders} слотів із ${s.orderSlots}. Виставляйте продажі після того, як закриються купівлі.` });
  if (items.length > 2 && t.concentration > 50) out.push({ severity: 'warn', text: `На один предмет припадає ${fmtPct(t.concentration, 0)} запланованого капіталу.` });
  return out;
}

import { itemResult, type BasketItem } from './basket';
import { computeTrade, type Fees, type Mode } from './finance';
import type { Settings } from './settings';

export type FillKind = 'buy' | 'sell' | 'cost';

/** One real event the player typed in from the game. */
export interface Fill {
  id: string;
  kind: FillKind;
  at: number;
  /** 0 for a cost. */
  qty: number;
  price: number;
  /** Broker fee and tax actually paid, or the amount of a separate cost. */
  fees: number;
}

export interface Trade {
  id: string;
  typeId: number;
  name: string;
  plannedBuy: number;
  plannedSell: number;
  plannedQty: number;
  plannedProfit: number;
  buyMode: Mode;
  sellMode: Mode;
  fees: Fees;
  fills: Fill[];
  /** Wallet transactions the player linked to this trade. They belong to it alone in the financial engine. */
  txIds: number[];
  cancelled: boolean;
  /** The player stopped buying, so a smaller quantity counts as complete. */
  closed: boolean;
  notes: string;
}

export interface Experiment {
  id: string;
  name: string;
  createdAt: number;
  startingCapital: number;
  notes: string;
  trades: Trade[];
}

export type TradeStatus = 'planned' | 'active' | 'completed' | 'cancelled';

export const TRADE_STATUS_LABELS: Record<TradeStatus, string> = {
  planned: 'Заплановано',
  active: 'Активна',
  completed: 'Завершена',
  cancelled: 'Скасована',
};

export const newId = (): string => globalThis.crypto.randomUUID();

export function experimentFromBasket(items: BasketItem[], s: Settings, name: string, now: number): Experiment {
  return {
    id: newId(),
    name: name.trim() || `Експеримент ${new Date(now).toISOString().slice(0, 10)}`,
    createdAt: now,
    startingCapital: s.budget,
    notes: '',
    trades: items.filter((i) => i.qty > 0).map((i) => ({
      id: newId(),
      typeId: i.typeId,
      name: i.name,
      plannedBuy: i.buyPrice,
      plannedSell: i.sellPrice,
      plannedQty: i.qty,
      plannedProfit: itemResult(i, s).netProfit,
      buyMode: i.buyMode,
      sellMode: i.sellMode,
      fees: { ...i.fees },
      fills: [],
      txIds: [],
      cancelled: false,
      closed: false,
      notes: '',
    })),
  };
}

export interface TradeSummary {
  status: TradeStatus;
  boughtQty: number;
  soldQty: number;
  inventory: number;
  /** Averages without fees. */
  avgBuy: number | null;
  avgSell: number | null;
  /** Everything paid for purchases, fees included. */
  invested: number;
  /** Cost of the units already sold, by average cost. */
  soldCost: number;
  inventoryCost: number;
  totalFees: number;
  /** Only finished sales count. Separate costs reduce it at once. */
  realized: number;
  /** Percent of the cost of sold units. */
  roi: number | null;
  /** What the inventory may still bring at the planned price. Never income. */
  unrealized: number;
  /** Average time between purchase and sale, first in first out. */
  holdingMs: number | null;
}

export function summarizeTrade(t: Trade): TradeSummary {
  const of = (k: FillKind) => t.fills.filter((f) => f.kind === k);
  const buys = of('buy');
  const sells = of('sell');
  const add = (fs: Fill[], f: (x: Fill) => number) => fs.reduce((s, x) => s + f(x), 0);
  const boughtQty = add(buys, (f) => f.qty);
  const soldQty = add(sells, (f) => f.qty);
  const inventory = boughtQty - soldQty;
  const invested = add(buys, (f) => f.qty * f.price + f.fees);
  const soldCost = boughtQty > 0 ? (invested * soldQty) / boughtQty : 0;
  const inventoryCost = invested - soldCost;
  const extra = add(of('cost'), (f) => f.fees);
  const revenue = add(sells, (f) => f.qty * f.price - f.fees);
  const realized = revenue - soldCost - extra;

  let status: TradeStatus = 'active';
  if (t.cancelled && boughtQty === 0) status = 'cancelled';
  else if (boughtQty === 0) status = 'planned';
  else if (inventory === 0 && (boughtQty >= t.plannedQty || t.closed || t.cancelled)) status = 'completed';

  const expected = computeTrade({ buyPrice: 0, sellPrice: t.plannedSell, qty: Math.max(0, inventory), buyMode: 'immediate', sellMode: t.sellMode, fees: t.fees });
  return {
    status, boughtQty, soldQty, inventory,
    avgBuy: boughtQty > 0 ? add(buys, (f) => f.qty * f.price) / boughtQty : null,
    avgSell: soldQty > 0 ? add(sells, (f) => f.qty * f.price) / soldQty : null,
    invested, soldCost, inventoryCost,
    totalFees: add(t.fills, (f) => f.fees),
    realized,
    roi: soldCost > 0 ? (realized / soldCost) * 100 : null,
    unrealized: inventory > 0 ? expected.netRevenue - inventoryCost : 0,
    holdingMs: holding(buys, sells),
  };
}

function holding(buys: Fill[], sells: Fill[]): number | null {
  const queue = [...buys].sort((a, b) => a.at - b.at).map((f) => ({ at: f.at, left: f.qty }));
  let units = 0;
  let time = 0;
  for (const s of [...sells].sort((a, b) => a.at - b.at)) {
    let need = s.qty;
    while (need > 0 && queue.length) {
      const lot = queue[0]!;
      const take = Math.min(need, lot.left);
      units += take;
      time += take * Math.max(0, s.at - lot.at);
      need -= take;
      lot.left -= take;
      if (lot.left === 0) queue.shift();
    }
  }
  return units > 0 ? time / units : null;
}

/** Why a new event cannot be saved, or null when it is fine. */
export function fillError(t: Trade, f: Omit<Fill, 'id'>, replacing?: string): string | null {
  if (!Number.isFinite(f.at)) return 'Вкажіть дату.';
  if (!Number.isFinite(f.fees) || f.fees < 0) return 'Витрати мають бути нулем або більшими.';
  if (f.kind === 'cost') return f.fees > 0 ? null : 'Вкажіть суму витрат.';
  if (!Number.isSafeInteger(f.qty) || f.qty < 1) return 'Кількість має бути цілим числом від 1.';
  if (!Number.isFinite(f.price) || f.price <= 0) return 'Ціна має бути більшою за нуль.';
  const after = summarizeTrade({ ...t, fills: [...t.fills.filter((x) => x.id !== replacing), { ...f, id: 'new' }] });
  return after.inventory < 0 ? `Не можна продати більше, ніж куплено: ${after.boughtQty}.` : null;
}

/** Removing a purchase must not leave more units sold than bought. */
export function canRemoveFill(t: Trade, id: string): boolean {
  return summarizeTrade({ ...t, fills: t.fills.filter((f) => f.id !== id) }).inventory >= 0;
}

/** Fees the current profile would charge for one event, as a starting value for the form. */
export function suggestedFees(t: Trade, kind: 'buy' | 'sell', qty: number, price: number): number {
  if (!Number.isSafeInteger(qty) || qty < 1 || !(price > 0)) return 0;
  const r = computeTrade({ buyPrice: kind === 'buy' ? price : 0, sellPrice: kind === 'sell' ? price : 0, qty, buyMode: t.buyMode, sellMode: t.sellMode, fees: t.fees });
  return kind === 'buy' ? r.buyBrokerFee : r.sellBrokerFee + r.salesTax;
}

export interface JournalSummary {
  realized: number;
  unrealized: number;
  invested: number;
  /** Realized profit against the cost of everything sold. */
  roi: number | null;
  profitable: number;
  unprofitable: number;
  counts: Record<TradeStatus, number>;
  avgHoldingMs: number | null;
  best: { name: string; realized: number; roi: number | null }[];
}

export function summarizeJournal(list: Experiment[]): JournalSummary {
  const j: JournalSummary = {
    realized: 0, unrealized: 0, invested: 0, roi: null, profitable: 0, unprofitable: 0,
    counts: { planned: 0, active: 0, completed: 0, cancelled: 0 }, avgHoldingMs: null, best: [],
  };
  let soldCost = 0;
  let heldUnits = 0;
  let heldTime = 0;
  const byItem = new Map<string, { realized: number; cost: number }>();
  for (const t of list.flatMap((e) => e.trades)) {
    const s = summarizeTrade(t);
    j.counts[s.status]++;
    j.realized += s.realized;
    j.unrealized += s.unrealized;
    j.invested += s.invested;
    soldCost += s.soldCost;
    if (s.soldQty > 0) {
      if (s.realized > 0) j.profitable++;
      else j.unprofitable++;
      const i = byItem.get(t.name) ?? { realized: 0, cost: 0 };
      byItem.set(t.name, { realized: i.realized + s.realized, cost: i.cost + s.soldCost });
    }
    if (s.holdingMs !== null) {
      heldUnits += s.soldQty;
      heldTime += s.holdingMs * s.soldQty;
    }
  }
  j.roi = soldCost > 0 ? (j.realized / soldCost) * 100 : null;
  j.avgHoldingMs = heldUnits > 0 ? heldTime / heldUnits : null;
  j.best = [...byItem].map(([name, v]) => ({ name, realized: v.realized, roi: v.cost > 0 ? (v.realized / v.cost) * 100 : null }))
    .filter((x) => x.realized > 0).sort((a, b) => b.realized - a.realized).slice(0, 5);
  return j;
}

// Realized trading profit from synchronized market transactions.
// A sale is matched with purchases of the same item. When no purchase is known (bought before the
// wallet history ESI keeps, looted, mined, received by contract), the sale stays unmatched and no
// profit is shown for it: guessing a cost would invent money.

import { diffIsk, lineValue, prorate, sumIsk } from './finance';
import type { WalletEntry, WalletTransaction } from './capsuleer';

export type CostMethod = 'fifo' | 'wac';

export const METHOD_LABELS: Record<CostMethod, string> = {
  fifo: 'FIFO: першим продається те, що куплено першим',
  wac: 'Середня ціна: собівартість кожної одиниці дорівнює середній ціні всіх куплених',
};

export interface MatchedSale {
  transactionId: number;
  typeId: number;
  date: number;
  qty: number;
  /** Units with a known purchase. */
  matchedQty: number;
  gross: number;
  /** Sales tax from the wallet journal. Null when the journal no longer has the entry. */
  tax: number | null;
  /** Cost of the matched units. */
  cost: number;
  /** gross of matched units − tax share − cost. Null when nothing was matched. */
  realized: number | null;
}

export interface TypeLedger {
  typeId: number;
  boughtQty: number;
  boughtValue: number;
  soldQty: number;
  soldValue: number;
  matchedQty: number;
  unmatchedQty: number;
  realized: number;
  /** Units still held from known purchases, and what they cost. */
  openQty: number;
  openCost: number;
}

export interface Reconciliation {
  method: CostMethod;
  sales: MatchedSale[];
  types: TypeLedger[];
  realized: number;
  unmatchedSales: number;
  salesWithoutTax: number;
  /** Corporation trades are left out: they are not the character's money. */
  skippedCorporate: number;
}

interface Lot { qty: number; cost: number }

export function reconcile(transactions: readonly WalletTransaction[], journal: readonly WalletEntry[], method: CostMethod): Reconciliation {
  const taxByTx = new Map<number, number>();
  for (const e of journal) {
    if (e.refType === 'transaction_tax' && e.contextType === 'market_transaction_id' && e.contextId !== null) {
      taxByTx.set(e.contextId, sumIsk([taxByTx.get(e.contextId) ?? 0, Math.abs(e.amount)]));
    }
  }
  const ordered = [...transactions].sort((a, b) => a.date - b.date || a.id - b.id);
  const lots = new Map<number, Lot[]>();
  const ledgers = new Map<number, TypeLedger>();
  const sales: MatchedSale[] = [];
  let skippedCorporate = 0;
  const ledger = (typeId: number) => {
    let l = ledgers.get(typeId);
    if (!l) ledgers.set(typeId, (l = { typeId, boughtQty: 0, boughtValue: 0, soldQty: 0, soldValue: 0, matchedQty: 0, unmatchedQty: 0, realized: 0, openQty: 0, openCost: 0 }));
    return l;
  };

  for (const t of ordered) {
    if (!t.isPersonal) {
      skippedCorporate++;
      continue;
    }
    const l = ledger(t.typeId);
    const value = lineValue(t.unitPrice, t.qty);
    const queue = lots.get(t.typeId) ?? [];
    lots.set(t.typeId, queue);
    if (t.isBuy) {
      l.boughtQty += t.qty;
      l.boughtValue = sumIsk([l.boughtValue, value]);
      if (method === 'fifo' || queue.length === 0) queue.push({ qty: t.qty, cost: value });
      else {
        const pool = queue[0]!;
        pool.qty += t.qty;
        pool.cost = sumIsk([pool.cost, value]);
      }
      continue;
    }
    l.soldQty += t.qty;
    l.soldValue = sumIsk([l.soldValue, value]);
    let left = t.qty;
    let cost = 0;
    while (left > 0 && queue.length) {
      const lot = queue[0]!;
      const take = Math.min(left, lot.qty);
      const part = prorate(lot.cost, take, lot.qty);
      cost = sumIsk([cost, part]);
      lot.cost = diffIsk(lot.cost, part);
      lot.qty -= take;
      left -= take;
      if (lot.qty === 0) queue.shift();
    }
    const matchedQty = t.qty - left;
    const tax = taxByTx.get(t.id) ?? null;
    let realized: number | null = null;
    if (matchedQty > 0) {
      const gross = prorate(value, matchedQty, t.qty);
      const taxShare = tax === null ? 0 : prorate(tax, matchedQty, t.qty);
      realized = diffIsk(diffIsk(gross, taxShare), cost);
      l.realized = sumIsk([l.realized, realized]);
    }
    l.matchedQty += matchedQty;
    l.unmatchedQty += left;
    sales.push({ transactionId: t.id, typeId: t.typeId, date: t.date, qty: t.qty, matchedQty, gross: value, tax, cost, realized });
  }
  for (const [typeId, queue] of lots) {
    const l = ledger(typeId);
    l.openQty = queue.reduce((s, x) => s + x.qty, 0);
    l.openCost = sumIsk(queue.map((x) => x.cost));
  }
  const types = [...ledgers.values()].sort((a, b) => b.realized - a.realized);
  return {
    method, sales, types,
    realized: sumIsk(types.map((t) => t.realized)),
    unmatchedSales: sales.filter((s) => s.matchedQty < s.qty).length,
    salesWithoutTax: sales.filter((s) => s.tax === null).length,
    skippedCorporate,
  };
}

/** Realized profit of sales inside [from, to), for a period summary or a journal record. */
export function realizedBetween(r: Reconciliation, from: number, to: number): { realized: number; sales: number; unmatched: number } {
  const inside = r.sales.filter((s) => s.date >= from && s.date < to);
  return { realized: sumIsk(inside.map((s) => s.realized)), sales: inside.length, unmatched: inside.filter((s) => s.matchedQty < s.qty).length };
}

export interface TradingDay {
  /** UTC day, YYYY-MM-DD. */
  day: string;
  start: number;
  /** Proceeds of matched units. */
  gross: number;
  /** Cost of the matched units. */
  cost: number;
  salesTax: number;
  brokerFees: number;
  /** gross − cost − tax − broker fees. Broker fees are those paid that day, for any order. */
  net: number;
  sales: number;
  unmatched: number;
}

/** One record per UTC day with sales, for the operations journal. Unmatched units add nothing. */
export function tradingDays(r: Reconciliation, journal: readonly WalletEntry[]): TradingDay[] {
  const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
  const days = new Map<string, { start: number; gross: number[]; cost: number[]; tax: number[]; sales: number; unmatched: number }>();
  for (const s of r.sales) {
    if (s.matchedQty === 0) continue;
    const key = dayOf(s.date);
    const d = days.get(key) ?? { start: Date.parse(`${key}T00:00:00Z`), gross: [], cost: [], tax: [], sales: 0, unmatched: 0 };
    d.gross.push(prorate(s.gross, s.matchedQty, s.qty));
    d.cost.push(s.cost);
    d.tax.push(s.tax === null ? 0 : prorate(s.tax, s.matchedQty, s.qty));
    d.sales++;
    if (s.matchedQty < s.qty) d.unmatched++;
    days.set(key, d);
  }
  const broker = new Map<string, number[]>();
  for (const e of journal) if (e.refType === 'brokers_fee') broker.set(dayOf(e.date), [...(broker.get(dayOf(e.date)) ?? []), Math.abs(e.amount)]);
  return [...days.entries()].map(([day, d]) => {
    const gross = sumIsk(d.gross);
    const cost = sumIsk(d.cost);
    const salesTax = sumIsk(d.tax);
    const brokerFees = sumIsk(broker.get(day) ?? []);
    return { day, start: d.start, gross, cost, salesTax, brokerFees, net: diffIsk(diffIsk(gross, cost), sumIsk([salesTax, brokerFees])), sales: d.sales, unmatched: d.unmatched };
  }).sort((a, b) => b.start - a.start);
}

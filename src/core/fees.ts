// Which wallet journal fee belongs to which market transaction or order.
//
// ESI gives a sales tax entry (`transaction_tax`) a context only sometimes, and a broker fee
// (`brokers_fee`) never a market order id: the allowed context types in the ESI specification have
// no order id at all. So NEXORA links fees by what ESI does give, in this order:
//   1. the context id of the entry, when it names the market transaction;
//   2. the same second: a sales tax is booked with the sale it belongs to, a broker fee when an order
//      is placed or changed, which is the `issued` time of that order;
//   3. otherwise the fee stays unattributed and is reported, never dropped and never invented.

import type { CharOrder, WalletEntry, WalletTransaction } from './capsuleer';
import { allocateIsk, lineValue, sumIsk } from './finance';

/** How a fee was tied to its transaction or order. */
export type FeeLink = 'context' | 'time' | 'shared';
export const FEE_LINK_LABELS: Record<FeeLink, string> = {
  context: 'за посиланням у журналі ESI',
  time: 'за часом: та сама секунда',
  shared: 'спільна сума кількох угод тієї секунди, поділена пропорційно сумі угоди',
};

export interface TaxOfSale { amount: number; link: FeeLink }

const second = (t: number) => Math.floor(t / 1000);

/** Sales tax per personal sell transaction id. Sales with no tax entry are simply absent. */
export function attributeTaxes(transactions: readonly WalletTransaction[], journal: readonly WalletEntry[]): Map<number, TaxOfSale> {
  const out = new Map<number, TaxOfSale>();
  const sells = transactions.filter((t) => t.isPersonal && !t.isBuy);
  const known = new Set(sells.map((t) => t.id));
  const loose: WalletEntry[] = [];
  for (const e of journal) {
    if (e.refType !== 'transaction_tax') continue;
    if (e.contextType === 'market_transaction_id' && e.contextId !== null && known.has(e.contextId)) {
      const prev = out.get(e.contextId);
      out.set(e.contextId, { amount: sumIsk([prev?.amount ?? 0, Math.abs(e.amount)]), link: 'context' });
    } else loose.push(e);
  }
  // A sale is booked at the second of its journal entry; the transaction date is the same second.
  const dateOf = new Map(journal.map((e) => [e.id, e.date]));
  const bySecond = new Map<number, WalletTransaction[]>();
  for (const t of sells) {
    if (out.has(t.id)) continue;
    const s = second(dateOf.get(t.journalRefId) ?? t.date);
    bySecond.set(s, [...(bySecond.get(s) ?? []), t]);
  }
  const taxBySecond = new Map<number, WalletEntry[]>();
  for (const e of loose) taxBySecond.set(second(e.date), [...(taxBySecond.get(second(e.date)) ?? []), e]);
  for (const [s, group] of bySecond) {
    const taxes = taxBySecond.get(s) ?? [];
    if (!taxes.length) continue;
    taxBySecond.delete(s);
    const amounts = taxes.map((e) => Math.abs(e.amount));
    if (group.length === 1) {
      out.set(group[0]!.id, { amount: sumIsk(amounts), link: taxes.length === 1 ? 'time' : 'shared' });
      continue;
    }
    if (amounts.length === group.length) {
      // Same rate for every sale of one second: the larger sale carries the larger tax.
      const g = [...group].sort((a, b) => lineValue(a.unitPrice, a.qty) - lineValue(b.unitPrice, b.qty));
      const a = [...amounts].sort((x, y) => x - y);
      const distinct = new Set(g.map((t) => lineValue(t.unitPrice, t.qty))).size === g.length;
      if (distinct) {
        g.forEach((t, i) => out.set(t.id, { amount: a[i]!, link: 'time' }));
        continue;
      }
    }
    // Weights are ISK amounts with cents, so the split goes through allocateIsk, not prorate (whole units only).
    const parts = allocateIsk(sumIsk(amounts), group.map((t) => lineValue(t.unitPrice, t.qty)));
    group.forEach((t, i) => out.set(t.id, { amount: parts[i]!, link: 'shared' }));
  }
  return out;
}

export interface BrokerFee {
  entryId: number;
  date: number;
  amount: number;
  /** The order placed or changed at that second, when exactly one fits. */
  orderId: number | null;
  typeId: number | null;
  isBuy: boolean | null;
  link: 'time' | null;
}

/**
 * Broker fees with the order they paid for. An order shows only its last change (`issued`), so fees
 * of earlier changes of the same order stay unattributed: they are real costs, just not tied to an item.
 */
export function attributeBrokerFees(journal: readonly WalletEntry[], orders: readonly CharOrder[]): BrokerFee[] {
  const unique = new Map<number, CharOrder>();
  for (const o of orders) if (!o.isCorporation) unique.set(o.orderId, o);
  const bySecond = new Map<number, CharOrder[]>();
  for (const o of unique.values()) bySecond.set(second(o.issued), [...(bySecond.get(second(o.issued)) ?? []), o]);
  const used = new Set<number>();
  return journal.filter((e) => e.refType === 'brokers_fee').sort((a, b) => a.date - b.date || a.id - b.id).map((e): BrokerFee => {
    const s = second(e.date);
    const fits = [...(bySecond.get(s) ?? []), ...(bySecond.get(s - 1) ?? []), ...(bySecond.get(s + 1) ?? [])].filter((o) => !used.has(o.orderId));
    const o = fits.length === 1 ? fits[0]! : null;
    if (o) used.add(o.orderId);
    return { entryId: e.id, date: e.date, amount: Math.abs(e.amount), orderId: o?.orderId ?? null, typeId: o?.typeId ?? null, isBuy: o?.isBuy ?? null, link: o ? 'time' : null };
  });
}

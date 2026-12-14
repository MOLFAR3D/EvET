import { itemResult, type BasketItem } from './basket';
import type { Settings } from './settings';

export type Side = 'buy' | 'sell';
export type OrderStatus = 'planned' | 'placed' | 'partial' | 'done' | 'cancelled' | 'skipped';

export const STATUS_LABELS: Record<OrderStatus, string> = {
  planned: 'Заплановано',
  placed: 'Виставлено',
  partial: 'Частково виконано',
  done: 'Виконано',
  cancelled: 'Скасовано',
  skipped: 'Пропущено',
};

export interface PlannedOrder {
  id: string;
  typeId: number;
  name: string;
  side: Side;
  immediate: boolean;
  qty: number;
  price: number;
  brokerFee: number;
  salesTax: number;
  /** Capital tied up by a purchase. Zero for a sale. */
  capital: number;
  targetSell: number;
  potentialProfit: number;
  status: OrderStatus;
  filledQty: number;
}

/** Every basket item becomes one purchase and one later sale. Purchases come first. */
export function buildQueue(items: BasketItem[], s: Settings): PlannedOrder[] {
  const make = (side: Side) =>
    items.filter((i) => i.qty > 0).map((i): PlannedOrder => {
      const r = itemResult(i, s);
      const buy = side === 'buy';
      return {
        id: `${side}:${i.typeId}`,
        typeId: i.typeId,
        name: i.name,
        side,
        immediate: (buy ? i.buyMode : i.sellMode) === 'immediate',
        qty: i.qty,
        price: buy ? i.buyPrice : i.sellPrice,
        brokerFee: buy ? r.buyBrokerFee : r.sellBrokerFee,
        salesTax: buy ? 0 : r.salesTax,
        capital: buy ? r.requiredCapital : 0,
        targetSell: i.sellPrice,
        potentialProfit: r.netProfit,
        status: 'planned',
        filledQty: 0,
      };
    });
  return [...make('buy'), ...make('sell')];
}

/** Keeps what the player already marked when the basket changes. */
export function mergeQueue(fresh: PlannedOrder[], old: PlannedOrder[]): PlannedOrder[] {
  const before = new Map(old.map((o) => [o.id, o]));
  const merged = fresh.map((o) => {
    const was = before.get(o.id);
    return was && was.status !== 'planned' ? { ...o, status: was.status, filledQty: Math.min(was.filledQty, o.qty) } : o;
  });
  // An order that is already in the game must not vanish from the list because the basket changed.
  const ids = new Set(fresh.map((o) => o.id));
  return [...merged, ...old.filter((o) => !ids.has(o.id) && (o.status === 'placed' || o.status === 'partial'))];
}

// Clipboard formats. Evidence for each one is in CLIENT_COMPATIBILITY.md.

/** Plain number the client can read: no thousands separators, dot for decimals. */
export function plainNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '');
}

/** Multibuy "Import from clipboard": item name and quantity. Buys at market price, not at the planned one. */
export function multibuyText(items: { name: string; qty: number }[]): string {
  return items.filter((i) => i.qty > 0).map((i) => `${i.name} ${i.qty}`).join('\n');
}

/** Sell Items window, "Import prices from clipboard": item name and price. */
export function multisellPricesText(items: { name: string; price: number }[]): string {
  return items.filter((i) => i.price > 0).map((i) => `${i.name} ${plainNumber(i.price)}`).join('\n');
}

/** Market quickbar "Import Quickbar": a folder with the planned items. */
export function quickbarText(names: string[], folder: string): string {
  if (names.length === 0) return '';
  return [`+ ${folder}`, ...names.map((n) => `- ${n}`)].join('\n');
}

// The character's live orders next to the public market. Only advice: NEXORA never changes an order.

import { diffIsk, lineValue, sumIsk, unitProceeds, type Fees } from './finance';
import type { CharOrder } from './capsuleer';
import type { EsiOrder } from './types';

export const EXPIRY_WARNING_MS = 48 * 3600_000;

export interface Competition {
  /** Best competing price at the same station, null when nobody competes there. */
  best: number | null;
  /** Units of competitors with a better price at the same station. */
  aheadVolume: number;
  aheadOrders: number;
  /** Buy orders elsewhere in the region with a better price and a range wider than their station. They may reach this station. */
  maybeAhead: number;
}

export type OrderFlag = 'outbid' | 'undercut' | 'expiring' | 'partial' | 'below-cost' | 'top';

export const FLAG_LABELS: Record<OrderFlag, string> = {
  outbid: 'Перебито',
  undercut: 'Хтось дешевше',
  expiring: 'Скоро завершиться',
  partial: 'Частково виконано',
  'below-cost': 'Нижче собівартості',
  top: 'Найкраща ціна',
};

export interface OrderView {
  order: CharOrder;
  filled: number;
  fillShare: number;
  expiresAt: number;
  /** ISK tied up: escrow of a buy order, value at the order price of a sell order. */
  exposure: number;
  competition: Competition | null;
  flags: OrderFlag[];
  /** Kept after tax and broker fee per unit, sell orders only. */
  netPerUnit: number | null;
  /** Average known purchase cost per unit, from the reconciliation. */
  costPerUnit: number | null;
}

export function competitionFor(o: CharOrder, market: readonly EsiOrder[], mine: ReadonlySet<number>): Competition {
  let best: number | null = null;
  let aheadVolume = 0;
  let aheadOrders = 0;
  let maybeAhead = 0;
  for (const m of market) {
    if (m.type_id !== o.typeId || m.is_buy_order !== o.isBuy || mine.has(m.order_id)) continue;
    const better = o.isBuy ? m.price > o.price : m.price < o.price;
    if (m.location_id === o.locationId) {
      if (best === null || (o.isBuy ? m.price > best : m.price < best)) best = m.price;
      // An equal price placed earlier also sells first.
      const equalEarlier = m.price === o.price && Date.parse(m.issued) < o.issued;
      if (better || equalEarlier) {
        aheadVolume += m.volume_remain;
        aheadOrders++;
      }
    } else if (o.isBuy && better && m.range !== 'station') maybeAhead++;
  }
  return { best, aheadVolume, aheadOrders, maybeAhead };
}

export function viewOrder(o: CharOrder, now: number, competition: Competition | null, fees: Fees, costPerUnit: number | null): OrderView {
  const filled = o.volumeTotal - o.volumeRemain;
  const expiresAt = o.issued + o.durationDays * 86_400_000;
  const exposure = o.isBuy ? (o.escrow ?? lineValue(o.price, o.volumeRemain)) : lineValue(o.price, o.volumeRemain);
  const netPerUnit = o.isBuy ? null : unitProceeds(o.price, fees, 'passive');
  const flags: OrderFlag[] = [];
  if (competition) {
    if (competition.aheadOrders > 0) flags.push(o.isBuy ? 'outbid' : 'undercut');
    else flags.push('top');
  }
  if (o.durationDays > 0 && expiresAt - now < EXPIRY_WARNING_MS) flags.push('expiring');
  if (filled > 0 && o.volumeRemain > 0) flags.push('partial');
  if (netPerUnit !== null && costPerUnit !== null && netPerUnit < costPerUnit) flags.push('below-cost');
  return { order: o, filled, fillShare: o.volumeTotal ? filled / o.volumeTotal : 0, expiresAt, exposure, competition, flags, netPerUnit, costPerUnit };
}

export interface PortfolioSummary {
  buyOrders: number;
  sellOrders: number;
  escrow: number;
  sellValue: number;
  exposure: number;
  attention: number;
}

export function summarizePortfolio(views: readonly OrderView[]): PortfolioSummary {
  const buys = views.filter((v) => v.order.isBuy);
  const sells = views.filter((v) => !v.order.isBuy);
  const escrow = sumIsk(buys.map((v) => v.exposure));
  const sellValue = sumIsk(sells.map((v) => v.exposure));
  return {
    buyOrders: buys.length, sellOrders: sells.length, escrow, sellValue,
    exposure: sumIsk([escrow, sellValue]),
    attention: views.filter((v) => v.flags.some((f) => f !== 'top' && f !== 'partial')).length,
  };
}

/** How far a price would have to move to become the best again. Information, never an action. */
export const gapToBest = (v: OrderView): number | null => (v.competition?.best == null ? null : diffIsk(v.competition.best, v.order.price));

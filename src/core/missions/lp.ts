// What a loyalty point may be worth at one corporation's LP store, at current market prices.
// This is "potential" value: LP becomes ISK only after the player buys the offer and sells the item.
// Offers come from ESI /loyalty/stores/{corporation_id}/offers; prices from the hub order book.

import { diffIsk, lineValue, ratioIsk, saleProceeds, sumIsk, type Fees } from '../finance';

export interface LpOffer {
  offerId: number;
  typeId: number;
  quantity: number;
  lp: number;
  isk: number;
  /** Analysis kredits (ak_cost); offers that need them are left out of ISK value. */
  ak: number;
  required: { typeId: number; quantity: number }[];
}

export function readOffers(v: unknown): LpOffer[] {
  if (!Array.isArray(v)) return [];
  const out: LpOffer[] = [];
  const int = (x: unknown) => (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null);
  for (const o of v) {
    if (!o || typeof o !== 'object') continue;
    const r = o as Record<string, unknown>;
    const offerId = int(r.offer_id), typeId = int(r.type_id), quantity = int(r.quantity), lp = int(r.lp_cost);
    const isk = typeof r.isk_cost === 'number' && Number.isFinite(r.isk_cost) && r.isk_cost >= 0 ? r.isk_cost : null;
    if (offerId === null || typeId === null || !quantity || lp === null || isk === null) continue;
    const required = Array.isArray(r.required_items)
      ? r.required_items.map((x) => (x && typeof x === 'object' ? { typeId: int((x as Record<string, unknown>).type_id), quantity: int((x as Record<string, unknown>).quantity) } : null))
        .filter((x): x is { typeId: number; quantity: number } => !!x && x.typeId !== null && !!x.quantity)
      : [];
    out.push({ offerId, typeId, quantity, lp, isk, ak: int(r.ak_cost) ?? 0, required });
  }
  return out;
}

/** Market numbers for one item at the hub: best sell order price and how many units trade a day. */
export interface LpPrice { sell: number | null; buy: number | null; dailyVolume: number | null }

export type LpSale = 'sell-order' | 'instant';

export interface LpValue {
  offer: LpOffer;
  /** Proceeds after tax and broker for the offer's quantity. */
  proceeds: number | null;
  /** ISK paid to the store plus required items at their sell price. */
  cost: number | null;
  profit: number | null;
  iskPerLp: number | null;
  /** Days of the hub's trade volume this offer's quantity would take. */
  daysOfVolume: number | null;
  missing: string[];
}

/** Value of each offer. Offers without a price for the item or a required item get no ISK/LP. */
export function valueOffers(offers: readonly LpOffer[], price: (typeId: number) => LpPrice | undefined, fees: Fees, sale: LpSale): LpValue[] {
  return offers.map((offer) => {
    const missing: string[] = [];
    const p = price(offer.typeId);
    const unit = sale === 'sell-order' ? p?.sell : p?.buy;
    if (unit == null) missing.push('ціна предмета');
    if (offer.ak > 0) missing.push('потрібні Analysis Kredits');
    const parts = offer.required.map((r) => {
      const rp = price(r.typeId)?.sell;
      if (rp == null) missing.push(`ціна потрібного предмета #${r.typeId}`);
      return rp == null ? null : lineValue(rp, r.quantity);
    });
    const gross = unit == null ? null : lineValue(unit, offer.quantity);
    const proceeds = saleProceeds(gross, fees, sale === 'sell-order' ? 'passive' : 'immediate');
    const cost = missing.length ? null : sumIsk([offer.isk, ...parts]);
    const profit = proceeds === null || cost === null || missing.length ? null : diffIsk(proceeds, cost);
    const vol = p?.dailyVolume;
    return {
      offer, proceeds, cost, profit,
      iskPerLp: profit === null || offer.lp === 0 ? null : ratioIsk(profit, offer.lp),
      daysOfVolume: vol ? offer.quantity / vol : null,
      missing,
    };
  }).sort((a, b) => (b.iskPerLp ?? -Infinity) - (a.iskPerLp ?? -Infinity));
}

/**
 * A single rate to value LP with: the median ISK/LP of the best offers that the market can absorb
 * (one offer needs at most `maxDays` of the hub's daily volume). Null when no offer qualifies.
 */
export function lpRate(values: readonly LpValue[], top = 5, maxDays = 1): number | null {
  const ok = values.filter((v) => v.iskPerLp !== null && v.iskPerLp > 0 && v.daysOfVolume !== null && v.daysOfVolume <= maxDays).slice(0, top).map((v) => v.iskPerLp!);
  if (!ok.length) return null;
  const s = [...ok].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// Offer shape as ESI /loyalty/stores/{id}/offers returns it; prices and volumes are made up.
import { describe, expect, it } from 'vitest';
import { lpRate, readOffers, valueOffers, type LpPrice } from '../src/core/missions/lp';

const fees = { salesTax: 7.5, buyBroker: 3, sellBroker: 3 };
const raw = [
  { ak_cost: 0, isk_cost: 1_000_000, lp_cost: 1000, offer_id: 1, quantity: 10, required_items: [], type_id: 100 },
  { ak_cost: 0, isk_cost: 500_000, lp_cost: 2000, offer_id: 2, quantity: 1, required_items: [{ quantity: 2, type_id: 200 }], type_id: 101 },
  { ak_cost: 0, isk_cost: 0, lp_cost: 500, offer_id: 3, quantity: 1, required_items: [], type_id: 102 },
  { ak_cost: 40, isk_cost: 0, lp_cost: 500, offer_id: 4, quantity: 1, required_items: [], type_id: 100 },
  { lp_cost: 'x', offer_id: 5 },
];
const prices = new Map<number, LpPrice>([
  [100, { sell: 400_000, buy: 350_000, dailyVolume: 100 }],
  [101, { sell: 9_000_000, buy: 8_000_000, dailyVolume: 0.5 }],
  [200, { sell: 1_000_000, buy: 900_000, dailyVolume: 50 }],
]);

describe('LP store value', () => {
  const offers = readOffers(raw);
  it('reads valid offers and drops broken ones', () => {
    expect(offers.map((o) => o.offerId)).toEqual([1, 2, 3, 4]);
    expect(offers[1]!.required).toEqual([{ typeId: 200, quantity: 2 }]);
  });
  it('values an offer after tax, broker, store ISK and required items', () => {
    const v = valueOffers(offers, (id) => prices.get(id), fees, 'sell-order');
    const one = v.find((x) => x.offer.offerId === 1)!;
    // 10 × 400 000 = 4 000 000; minus 7.5 % tax and 3 % broker = 3 580 000; minus 1 000 000 paid to the store.
    expect(one).toMatchObject({ proceeds: 3_580_000, cost: 1_000_000, profit: 2_580_000, iskPerLp: 2580, daysOfVolume: 0.1 });
    const two = v.find((x) => x.offer.offerId === 2)!;
    expect(two).toMatchObject({ cost: 2_500_000, profit: 5_555_000, iskPerLp: 2777.5, daysOfVolume: 2 });
  });
  it('gives no ISK/LP without a price or when Analysis Kredits are needed', () => {
    const v = valueOffers(offers, (id) => prices.get(id), fees, 'instant');
    expect(v.find((x) => x.offer.offerId === 3)).toMatchObject({ iskPerLp: null, missing: ['ціна предмета'] });
    expect(v.find((x) => x.offer.offerId === 4)!.iskPerLp).toBeNull();
    // Instant sale: no broker fee. 10 × 350 000 × 0.925 − 1 000 000.
    expect(v.find((x) => x.offer.offerId === 1)!.profit).toBe(2_237_500);
  });
  it('rates LP only by offers the market can absorb', () => {
    const v = valueOffers(offers, (id) => prices.get(id), fees, 'sell-order');
    expect(lpRate(v)).toBe(2580);
    expect(lpRate(v, 5, 3)).toBe((2580 + 2777.5) / 2);
    expect(lpRate([])).toBeNull();
  });
});

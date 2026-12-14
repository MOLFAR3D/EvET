import { describe, expect, it } from 'vitest';
import { breakEvenSellPrice, computeTrade, maxAffordableQty, maxBuyPrice, relistFee, sellPriceForRoi, type TradeInput } from '../src/core/finance';
import { toCents, toIsk } from '../src/core/money';
import { ceilToTick, floorToTick, isValidPrice, nextDown, nextUp, tickSize } from '../src/core/ticks';

const fees = { salesTax: 7.5, buyBroker: 2.4, sellBroker: 2.4 };
const base: TradeInput = { buyPrice: 1_000_000, sellPrice: 1_200_000, qty: 10, buyMode: 'passive', sellMode: 'passive', fees };

// Small deterministic generator, so a failing case can be repeated.
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('computeTrade', () => {
  it('matches a passive/passive trade worked out by hand', () => {
    const r = computeTrade(base);
    expect(r.grossPurchase).toBe(10_000_000);
    expect(r.buyBrokerFee).toBe(240_000);
    expect(r.acquisitionCost).toBe(10_240_000);
    expect(r.grossRevenue).toBe(12_000_000);
    expect(r.salesTax).toBe(900_000);
    expect(r.sellBrokerFee).toBe(288_000);
    expect(r.netRevenue).toBe(10_812_000);
    expect(r.netProfit).toBe(572_000);
    expect(r.netProfitPerUnit).toBe(57_200);
    expect(r.netRoi).toBeCloseTo(5.5859, 3);
    expect(r.totalCosts).toBe(240_000 + 900_000 + 288_000);
  });

  it('charges broker fees only on the sides that place an order', () => {
    expect(computeTrade({ ...base, buyMode: 'immediate' }).buyBrokerFee).toBe(0);
    const instantSale = computeTrade({ ...base, sellMode: 'immediate' });
    expect(instantSale.sellBrokerFee).toBe(0);
    expect(instantSale.salesTax).toBe(900_000);
  });

  it('applies the 100 ISK minimum broker fee per order', () => {
    const r = computeTrade({ ...base, buyPrice: 5, sellPrice: 10, qty: 10 });
    expect(r.buyBrokerFee).toBe(100);
    expect(r.sellBrokerFee).toBe(100);
    expect(r.netProfit).toBe(100 - 7.5 - 100 - 50 - 100);
  });

  it('adds relisting and additional costs to capital and takes them from profit', () => {
    const r = computeTrade({ ...base, additionalCosts: 50_000, relist: { buyTimes: 1, sellTimes: 2, discount: 50 } });
    expect(r.relistCost).toBe(120_000 + 2 * 144_000);
    expect(r.requiredCapital).toBe(10_240_000 + 408_000 + 50_000);
    expect(r.netProfit).toBe(572_000 - 408_000 - 50_000);
  });

  it('charges the full rate on the raised part when an order price goes up', () => {
    // 2.4% × 50% × 11M + 2.4% × 1M
    expect(toIsk(relistFee(toCents(11_000_000), toCents(10_000_000), 2.4, 50))).toBe(132_000 + 24_000);
    expect(toIsk(relistFee(toCents(9_000_000), toCents(10_000_000), 2.4, 50))).toBe(108_000);
    expect(toIsk(relistFee(toCents(100), toCents(100), 2.4, 50))).toBe(100);
  });

  it('is all zero for quantity 0 and rejects broken quantities', () => {
    const r = computeTrade({ ...base, qty: 0, additionalCosts: 10 });
    expect(r.netProfit).toBe(0);
    expect(r.netRoi).toBe(0);
    expect(() => computeTrade({ ...base, qty: 1.5 })).toThrow();
    expect(() => computeTrade({ ...base, qty: -1 })).toThrow();
    expect(() => computeTrade({ ...base, buyPrice: Number.NaN })).toThrow();
  });

  it('stays exact where floating point drifts', () => {
    const r = computeTrade({ ...base, buyPrice: 0.07, sellPrice: 0.1, qty: 1_000_000_000, fees: { salesTax: 0, buyBroker: 0, sellBroker: 0 } });
    expect(r.grossPurchase).toBe(70_000_000);
    expect(r.netProfit).toBe(30_000_000);
  });

  it('keeps revenue minus all costs equal to profit for random trades', () => {
    const next = rng(7);
    for (let i = 0; i < 500; i++) {
      const buyPrice = floorToTick(10 ** (next() * 8));
      const r = computeTrade({ ...base, buyPrice, sellPrice: ceilToTick(buyPrice * (1 + next())), qty: 1 + Math.floor(next() * 5000) });
      expect(Math.round((r.grossRevenue - r.grossPurchase - r.totalCosts) * 100)).toBe(Math.round(r.netProfit * 100));
    }
  });
});

describe('solved prices', () => {
  it('finds the break-even of the default profile near 13.65% above the purchase price', () => {
    const b = breakEvenSellPrice(base)!;
    expect(b.exact / base.buyPrice).toBeCloseTo(1.024 / 0.901, 6);
    expect(isValidPrice(b.valid)).toBe(true);
    expect(computeTrade({ ...base, sellPrice: b.valid }).netProfit).toBeGreaterThanOrEqual(0);
    expect(computeTrade({ ...base, sellPrice: b.exact - 0.01 }).netProfit).toBeLessThan(0);
  });

  it('is the exact threshold for random inputs and both directions', () => {
    const next = rng(42);
    for (let i = 0; i < 300; i++) {
      const buyPrice = floorToTick(10 ** (next() * 8));
      const qty = 1 + Math.floor(next() * 300);
      const target = Math.round(next() * 30);
      const t: TradeInput = { ...base, buyPrice, qty };
      const s = sellPriceForRoi(t, target)!;
      expect(computeTrade({ ...t, sellPrice: s.exact }).netRoi).toBeGreaterThanOrEqual(target - 1e-9);
      expect(computeTrade({ ...t, sellPrice: s.exact - 0.01 }).netRoi).toBeLessThan(target);
      const m = maxBuyPrice({ ...t, sellPrice: s.valid }, target)!;
      expect(m.exact).toBeGreaterThanOrEqual(buyPrice);
      expect(computeTrade({ ...t, sellPrice: s.valid, buyPrice: m.exact + 0.01 }).netRoi).toBeLessThan(target);
    }
  });

  it('returns null when no price can work', () => {
    expect(sellPriceForRoi({ ...base, fees: { ...fees, salesTax: 100 } }, 0)).toBeNull();
    expect(maxBuyPrice({ ...base, qty: 1, sellPrice: 50 }, 0)).toBeNull();
    expect(breakEvenSellPrice({ ...base, qty: 0 })).toBeNull();
  });
});

describe('maxAffordableQty', () => {
  it('includes the broker fee in the budget', () => {
    expect(maxAffordableQty(base, 30_000_000)).toBe(29); // 30 units would cost 30.72M
    const next = rng(3);
    for (let i = 0; i < 300; i++) {
      const t = { ...base, buyPrice: floorToTick(10 ** (next() * 7)), additionalCosts: next() * 1000, relist: { buyTimes: 1, sellTimes: 0, discount: 50 } };
      const budget = 30_000_000;
      const q = maxAffordableQty(t, budget);
      if (q > 0) expect(computeTrade({ ...t, qty: q }).requiredCapital).toBeLessThanOrEqual(budget);
      expect(computeTrade({ ...t, qty: q + 1 }).requiredCapital).toBeGreaterThan(budget);
    }
  });
  it('is 0 without money or price', () => {
    expect(maxAffordableQty(base, 0)).toBe(0);
    expect(maxAffordableQty({ ...base, buyPrice: 0 }, 100)).toBe(0);
  });
});

describe('price increments', () => {
  it('uses four significant digits', () => {
    expect(tickSize(768_300)).toBe(100);
    expect(tickSize(1234)).toBe(1);
    expect(tickSize(12.34)).toBe(0.01);
    expect(tickSize(0.05)).toBe(0.01);
    expect(nextUp(768_300)).toBe(768_400);
    expect(nextDown(812_600)).toBe(812_500);
    expect(nextUp(9999)).toBe(10_000);
    expect(nextDown(10_000)).toBe(9999);
    expect(nextDown(0.01)).toBe(0.01);
    expect(floorToTick(123_456)).toBe(123_400);
    expect(ceilToTick(123_456)).toBe(123_500);
    expect(isValidPrice(812_650)).toBe(false);
    expect(isValidPrice(812_600)).toBe(true);
    expect(isValidPrice(0.005)).toBe(false);
  });
  it('always lands on a valid price', () => {
    const next = rng(11);
    for (let i = 0; i < 1000; i++) {
      const p = 10 ** (next() * 12 - 2);
      for (const v of [floorToTick(p), ceilToTick(p), nextUp(p), nextDown(p)]) expect(isValidPrice(v)).toBe(true);
      expect(nextUp(floorToTick(p))).toBeGreaterThan(floorToTick(p));
    }
  });
});

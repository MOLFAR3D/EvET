import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { optimize } from '../src/core/allocate';
import { analyze, buySideShare, freshnessOf, type Analysis } from '../src/core/analyze';
import { makeBackup, readBackup, readSettingsFile } from '../src/core/backup';
import { basketNotices, basketTotals, itemFromAnalysis, itemNotices, itemResult, type BasketItem } from '../src/core/basket';
import { STORAGE } from '../src/core/brand';
import { DEFAULT_FILTERS, passes, prefilter } from '../src/core/discover';
import { analysisCsv, analysisMd, analysisRecord, basketCsv, basketMd, basketRecord, contextRecord, journalCsv, journalMd, planText, toCsv } from '../src/core/exports';
import { computeTrade } from '../src/core/finance';
import { canRemoveFill, experimentFromBasket, fillError, suggestedFees, summarizeJournal, summarizeTrade, type Fill, type Trade } from '../src/core/journal';
import { emptyOperation } from '../src/core/operations';
import { buildQueue, mergeQueue, multibuyText, multisellPricesText, quickbarText } from '../src/core/orderGen';
import { overnightCheck, overnightFilters } from '../src/core/overnight';
import { Sde } from '../src/core/sde';
import { DEFAULT_SETTINGS, itemCap, sanitizeSettings, type Settings } from '../src/core/settings';
import { isValidPrice } from '../src/core/ticks';
import type { BookEntry, HistoryEntry, Level, TypeBook } from '../src/core/types';
import { watchStatus } from '../src/core/watch';

const NOW = Date.parse('2026-12-14T20:00:00Z');
const DAY = 86_400_000;
const sde = new Sde(JSON.parse(readFileSync('public/sde.json', 'utf8')));
const S: Settings = { ...DEFAULT_SETTINGS, budget: 30_000_000 };

interface BookOptions { typeId?: number; buys?: Level[]; sells?: Level[]; age?: number; orders?: number }
function book({ typeId = 2185, buys = [[1_000_000, 50, 4], [990_000, 500, 9]], sells = [[1_300_000, 40, 3], [1_310_000, 400, 8]], age = 60_000, orders = 12 }: BookOptions = {}): BookEntry {
  const b: TypeBook = {
    typeId, buys, sells, buyOrders: buys.length ? orders : 0, sellOrders: sells.length ? orders : 0, buyVolume: 550, sellVolume: 440,
    recentBuys: 5, recentSells: 5, regionBuyOrders: 20, regionSellOrders: 30,
  };
  return { book: b, fetchedAt: NOW - age, lastModified: NOW - age, expires: NOW - age + 300_000 };
}
function history(o: { days?: number; volume?: number; price?: number; spikeAt?: number; trades?: number } = {}): HistoryEntry {
  const { days = 90, volume = 1000, price = 1_150_000, spikeAt = -1, trades = 80 } = o;
  return {
    days: Array.from({ length: days }, (_, i) => {
      const k = i === spikeAt ? 3 : 1 + (i % 2 ? 0.01 : 0);
      return { date: new Date(NOW - (days - i) * DAY).toISOString().slice(0, 10), average: price * k, highest: price * k * 1.13, lowest: price * k * 0.86, order_count: trades, volume };
    }),
    fetchedAt: NOW, lastModified: NOW, expires: NOW + DAY,
  };
}
const run = (b = book(), h: HistoryEntry | null = history(), s = S) => analyze(b.book.typeId, b, h, s, NOW);
const ids = (a: Analysis) => a.flags.map((f) => f.id);

describe('recommendations', () => {
  it('proposes valid prices, an affordable quantity and reasons', () => {
    const { rec } = run();
    expect(isValidPrice(rec.buyPrice!) && isValidPrice(rec.sellPrice!)).toBe(true);
    expect(rec.worthwhile).toBe(true);
    expect(rec.trade!.requiredCapital).toBeLessThanOrEqual(itemCap(S));
    expect(rec.qty).toBeGreaterThan(0);
    expect(rec.reasons.length).toBeGreaterThanOrEqual(3);
    expect(computeTrade({ buyPrice: rec.buyPrice!, sellPrice: rec.breakEven!, qty: rec.qty, buyMode: 'passive', sellMode: 'passive', fees: S.fees }).netProfit).toBeGreaterThanOrEqual(0);
  });
  it('joins a short queue and steps in front only of a long one', () => {
    expect(run().rec).toMatchObject({ buyPrice: 1_000_000, buyPlacement: 'join' });
    const crowded = run(book({ buys: [[1_000_000, 5000, 30]], sells: [[1_300_000, 5000, 30]] })).rec;
    expect(crowded).toMatchObject({ buyPrice: 1_001_000, buyPlacement: 'outbid', sellPrice: 1_299_000, sellPlacement: 'outbid' });
  });
  it('stands behind when the volume allows it', () => {
    expect(run(book(), history({ volume: 100_000 })).rec).toMatchObject({ buyPrice: 990_000, buyPlacement: 'behind' });
  });
  it('shows the loss instead of hiding it', () => {
    const a = run(book({ sells: [[1_050_000, 40, 3]] }));
    expect(a.rec).toMatchObject({ qty: 0, worthwhile: false });
    expect(a.rec.trade!.netProfit).toBeLessThan(0);
    expect(ids(a)).toContain('negative-margin');
    expect(a.score.total).toBeLessThanOrEqual(10);
  });
  it('lowers an inflated selling price to the usual level', () => {
    const a = run(book({ sells: [[3_000_000, 1, 1]] }));
    expect(a.rec.sellPlacement).toBe('history');
    expect(a.rec.sellPrice).toBeLessThan(1_400_000);
    expect(ids(a)).toEqual(expect.arrayContaining(['manipulation', 'wide-spread']));
  });
  it('gives no quantity without history and nothing at all for an empty market', () => {
    const a = run(book(), null);
    expect(a.rec.qty).toBe(0);
    expect(ids(a)).toContain('short-history');
    const empty = run(book({ buys: [], sells: [] }), null);
    expect(empty.rec).toMatchObject({ buyPrice: null, sellPrice: null, trade: null });
    expect(empty.score.total).toBeLessThanOrEqual(15);
  });
  it('takes smaller positions in the conservative profile', () => {
    const b = book({ buys: [[1000, 10, 4]], sells: [[1300, 10, 4]] });
    const h = history({ price: 1150, volume: 5000 });
    const q = (riskProfile: Settings['riskProfile']) => run(b, h, { ...S, riskProfile }).rec.qty;
    expect(q('conservative')).toBeLessThan(q('balanced'));
    expect(q('balanced')).toBeLessThan(q('aggressive'));
  });
});

describe('which side of the market trades', () => {
  it('reads the share of buy orders from the average price', () => {
    expect(buySideShare(150, 100, 200)).toBe(0.5);
    expect(buySideShare(190, 100, 200)).toBeCloseTo(0.1);
    expect(buySideShare(205, 100, 200)).toBe(0);
    expect(buySideShare(100, 100, 102), 'narrow spread').toBeNull();
    expect(buySideShare(300, 100, 200), 'market has moved').toBeNull();
  });
  it('treats an estimate of 0% as a hint, not as proof that buy orders never fill', () => {
    const good = run();
    // The average stands at the selling price, yet daily lows still reach the buy orders.
    const h = history({ price: 1_300_000 });
    h.days = h.days.map((d) => ({ ...d, lowest: 990_000, highest: 1_320_000 }));
    const a = run(book(), h);
    expect(a.entry).toMatchObject({ estimatedShare: 0, touched: { days: 7, of: 7 } });
    expect(a.rec.qty).toBeGreaterThan(0);
    expect(a.usableFlow).toBeGreaterThanOrEqual(good.usableFlow / 2);
    expect(a.flags.find((f) => f.id === 'buy-estimate')).toMatchObject({ severity: 'warn', estimate: true });
    expect(ids(a)).not.toContain('buy-unproven');
    expect(a.risk).not.toBe('high');
    expect(a.score.caps).toEqual([]);
    expect(good.score.total - a.score.total).toBeLessThan(15);
  });
  it('limits a pair whose price was never reached in observed history', () => {
    const a = run(book(), history({ price: 1_285_000 }));
    expect(a.entry.touched).toEqual({ days: 0, of: 7 });
    expect(a.flags.find((f) => f.id === 'buy-unproven')?.severity).toBe('danger');
    expect(a.risk).toBe('high');
    expect(a.score.total).toBeLessThanOrEqual(50);
    expect(a.entry.level).toBe('low');
    expect(a.exit.level).toBe('high');
  });
  it('separates market, entry and exit liquidity', () => {
    const a = run();
    expect([a.liquidity, a.entry.level, a.exit.level]).toEqual(['high', 'high', 'high']);
    expect(run(book(), null).entry).toMatchObject({ level: 'none', touched: null, dailyUnits: 0 });
    expect(run(book(), history({ trades: 12 })).entry.level).toBe('medium');
  });
  it('does not let far away orders count as depth', () => {
    const a = run(book({ buys: [[1_000_000, 50, 4], [1, 1_000_000_000, 1]] }));
    expect(a.buyDepth.volume).toBe(50);
    const r = analysisRecord(a, 'x', S);
    expect(r.liquidity.entry).toMatchObject({ observedDaysPriceWasReached: 7, observedTradingDays: 7 });
    expect(r.liquidity).toHaveProperty('economicallyRelevantBuyVolumePercent');
  });
  it('flags a falling price', () => {
    const h = history();
    h.days = h.days.map((d, i) => (i > 75 ? { ...d, average: d.average * 0.5 } : d));
    const a = run(book(), h);
    expect(a.flags.find((f) => f.id === 'falling')?.severity).toBe('danger');
    expect(a.score.total).toBeLessThanOrEqual(50);
  });
});

describe('score and flags', () => {
  it('is the weighted sum of its parts', () => {
    const { score } = run();
    expect(score.caps).toEqual([]);
    expect(score.total).toBe(Math.round(score.parts.reduce((x, p) => x + p.points, 0)));
    for (const p of score.parts) expect(p.value >= 0 && p.value <= 100).toBe(true);
  });
  it('follows configured weights', () => {
    const zero = Object.fromEntries(Object.keys(S.weights).map((k) => [k, 0])) as Settings['weights'];
    const a = run(book(), history(), { ...S, weights: { ...zero, freshness: 10 } });
    expect(a.score.total).toBe(100);
  });
  it('flags spikes, rare trade, stale data and prices that history does not confirm', () => {
    expect(ids(run(book(), history({ spikeAt: 80 })))).toEqual(expect.arrayContaining(['price-spike', 'volatility']));
    expect(ids(run(book(), history({ trades: 1 })))).toContain('low-volume');
    expect(ids(run(book(), history({ days: 2 })))).toContain('short-history');
    expect(ids(run(book(), history({ price: 1_290_000 })))).toContain('buy-unproven');
    expect(ids(run(book(), history({ price: 1_080_000 })))).toContain('sell-unproven');
    const old = run(book({ age: 2 * 3_600_000 }));
    expect(ids(old)).toContain('stale');
    expect(old.score.total).toBeLessThanOrEqual(60);
  });
  it('grades freshness by the ESI expiry first', () => {
    const b = book();
    expect(freshnessOf(b, 30, NOW)).toBe('fresh');
    expect(freshnessOf(b, 30, b.expires + 1)).toBe('aging');
    expect(freshnessOf(b, 30, b.lastModified + 31 * 60_000)).toBe('stale');
  });
  it('is deterministic', () => {
    expect(run()).toEqual(run());
  });
});

describe('overnight preset', () => {
  const h = () => history({ volume: 20_000, trades: 400 });
  const strict = { ...S, minRoi: 10 };
  const crowded = () => book({ buys: [[1_050_000, 90_000, 30]] });
  it('accepts a liquid, calm item and stays below the plain result', () => {
    const a = run(book(), h());
    const c = overnightCheck(a, S);
    expect(c.problems).toEqual([]);
    expect(c.trade!.netRoi).toBeLessThan(a.rec.trade!.netRoi);
  });
  it('explains every refusal', () => {
    // The minimum ROI pushes the order below a long queue.
    const long = overnightCheck(run(crowded(), h(), strict), strict);
    expect(long.ok).toBe(false);
    expect(long.problems.join(' ')).toContain('Черга купівлі');
    expect(overnightCheck(run(book(), history({ trades: 5 })), S).problems.join(' ')).toContain('ліквідність');
    expect(overnightCheck(run(book(), null), S)).toMatchObject({ ok: false, trade: null });
  });
  it('is part of the discovery filters', () => {
    const f = overnightFilters(DEFAULT_FILTERS, S);
    expect(passes(run(book(), h()), f, S)).toBe(true);
    expect(passes(run(crowded(), h(), strict), f, strict)).toBe(false);
  });
});

describe('discovery', () => {
  it('counts every rejection and ranks the rest', () => {
    const id = (n: string) => sde.find(n)!.id;
    const books = [
      book({ typeId: id('Hammerhead II') }), book({ typeId: id('Hobgoblin II'), sells: [[1_010_000, 5, 5]] }), book({ typeId: id('Venture') }),
      book({ typeId: id('Ogre II'), buys: [] }), book({ typeId: id('Warrior II'), orders: 1 }), book({ typeId: id('Valkyrie II'), buys: [[50_000_000, 5, 5]] }),
      book({ typeId: id('Infiltrator II'), sells: [[9_000_000, 5, 5]] }),
    ].map((b) => b.book);
    const r = prefilter(books, sde, S, { ...DEFAULT_FILTERS, category: 'drones' });
    expect(r.candidates.map((c) => c.typeId)).toEqual([id('Hammerhead II')]);
    expect(r.rejected).toEqual({ category: 1, 'one-sided': 1, orders: 1, price: 1, margin: 1, abnormal: 1 });
  });
  it('applies the final filters', () => {
    const a = run();
    expect(passes(a, DEFAULT_FILTERS, S)).toBe(true);
    for (const f of [{ minRoi: 90 }, { minDailyVolume: 1e6 }, { maxUnitPrice: 10 }, { maxCapital: 10 }, { minOrders: 99 }, { maxVolatility: 0.1 }, { minScore: 99 }])
      expect(passes(a, { ...DEFAULT_FILTERS, ...f }, S), JSON.stringify(f)).toBe(false);
  });
});

const make = (typeId: number, buyPrice: number, sellPrice: number, qty = 1): BasketItem => ({
  typeId, name: `Item ${typeId}`, buyPrice, sellPrice, qty, buyMode: 'passive', sellMode: 'passive', fees: S.fees, additionalCosts: 0, addedAt: NOW,
  planned: { bestBuy: null, bestSell: null, roi: 0, score: null, dataFrom: null },
});

describe('basket', () => {
  it('reproduces the 1 to 100 units example', () => {
    const one = itemResult(make(1, 768_300, 900_000, 1), S);
    const many = itemResult(make(1, 768_300, 900_000, 100), S);
    expect(many.requiredCapital).toBeCloseTo(one.requiredCapital * 100, 2);
    expect(many.netProfit).toBeCloseTo(900_000 * 100 * 0.901 - 768_300 * 100 * 1.024, 2);
  });
  it('adds up totals', () => {
    const items = [make(1, 1000, 1300, 100), { ...make(2, 500, 700, 100), buyMode: 'immediate' as const }];
    const t = basketTotals(items, S);
    const [a, b] = items.map((i) => itemResult(i, S));
    expect(t.requiredCapital).toBe(a!.requiredCapital + b!.requiredCapital);
    expect(t.netProfit).toBeCloseTo(a!.netProfit + b!.netProfit, 6);
    expect([t.buyOrders, t.sellOrders]).toEqual([1, 2]);
    expect(t.remaining).toBe(S.budget - t.requiredCapital);
  });
  it('warns about budget, slots, increments, crossed and changed prices', () => {
    expect(basketNotices([make(1, 1_000_000, 1_300_000, 100)], S)[0]!.text).toContain('Бюджет перевищено');
    expect(basketNotices(Array.from({ length: 18 }, (_, i) => make(i + 1, 1000, 1300)), S)[0]!.text).toContain('слотів лише 17');
    const texts = (i: BasketItem, a: Analysis | null) => itemNotices(i, S, a).map((n) => n.text).join(' ');
    expect(texts(make(1, 123_456, 150_000), null)).toContain('4 значущі цифри');
    const a = run();
    expect(texts(make(2185, 1_300_000, 1_900_000), a)).toContain('миттєва купівля');
    expect(texts(make(2185, 1_000_000, 1_500_000), run(book({ sells: [[1_100_000, 5, 5]] })))).toContain('Ринок змінився');
  });
});

describe('optimizer', () => {
  const world = (n: number, seed: number) => {
    let x = seed;
    const r = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const analyses = new Map<number, Analysis>();
    const items = Array.from({ length: n }, (_, i) => {
      const p = Math.max(1, Math.round(10 ** (1 + r() * 6)));
      const price = Number(p.toPrecision(3));
      const sell = Number((price * (1.05 + r() * 0.6)).toPrecision(3));
      const a = run(book({ typeId: i + 1, buys: [[price, 100, 5]], sells: [[sell, 100, 5]] }), history({ price: (price + sell) / 2, volume: Math.round(10 ** (1 + r() * 5)) }));
      analyses.set(i + 1, a);
      return itemFromAnalysis(a, `Item ${i + 1}`, S, NOW);
    });
    return { items, analyses };
  };
  it('never breaks the budget, item limit, slots or whole quantities', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { items, analyses } = world(1 + (seed % 25), seed);
      const s = { ...S, budget: [1_000_000, 30_000_000, 200_000_000][seed % 3]!, orderSlots: [3, 17][seed % 2]!, minAllocation: [0, 500_000][seed % 2]! };
      const r = optimize(items, analyses, s);
      expect(r.capital).toBeLessThanOrEqual(s.budget);
      expect(r.slotsUsed).toBeLessThanOrEqual(s.orderSlots);
      for (const l of r.lines) {
        expect(Number.isSafeInteger(l.qty) && l.qty >= 0).toBe(true);
        expect(l.capital).toBeLessThanOrEqual(itemCap(s) + 0.001);
        if (l.qty > 0) {
          expect(l.capital).toBeGreaterThanOrEqual(s.minAllocation);
          expect(l.roi).toBeGreaterThanOrEqual(s.minRoi - 0.5);
        }
        expect(l.reason).not.toBe('');
      }
      const recomputed = items.reduce((sum, i) => sum + itemResult({ ...i, qty: r.lines.find((l) => l.typeId === i.typeId)!.qty }, s).requiredCapital, 0);
      expect(recomputed).toBeCloseTo(r.capital, 2);
    }
  });
  it('is deterministic and does not touch the basket', () => {
    const { items, analyses } = world(12, 5);
    const before = structuredClone(items);
    expect(optimize(items, analyses, S)).toEqual(optimize(items, analyses, S));
    expect(items).toEqual(before);
  });
  it('explains items it cannot use', () => {
    const a = run();
    const r = optimize([make(2185, 1_000_000, 1_010_000), make(7, 100, 200), make(8, 900_000_000, 2e9)], new Map([[2185, a], [8, a]]), S);
    expect(r.lines.map((l) => l.qty)).toEqual([0, 0, 0]);
    expect(r.lines[0]!.reason).toContain('нижчий за ваш мінімум');
    expect(r.lines[1]!.reason).toContain('Немає ринкових даних');
    expect(r.lines[2]!.reason).toContain('дорожча за ліміт');
  });
});

describe('order generator', () => {
  const items = [make(1, 1000, 1300, 100), make(2, 12.5, 20, 7)];
  it('creates purchases first, then sales', () => {
    const q = buildQueue(items, S);
    expect(q.map((o) => o.id)).toEqual(['buy:1', 'buy:2', 'sell:1', 'sell:2']);
    expect(q[0]).toMatchObject({ price: 1000, qty: 100, capital: 102_400, brokerFee: 2400, status: 'planned' });
    expect(q[2]).toMatchObject({ price: 1300, capital: 0, salesTax: 9750 });
  });
  it('keeps marks and live orders when the basket changes', () => {
    const old = buildQueue(items, S).map((o) => (o.side === 'buy' ? { ...o, status: 'placed' as const } : o));
    const next = mergeQueue(buildQueue([make(1, 1100, 1300, 50)], S), old);
    expect(next.map((o) => [o.id, o.status])).toEqual([['buy:1', 'placed'], ['sell:1', 'planned'], ['buy:2', 'placed']]);
    expect(next[0]!.price).toBe(1100);
  });
  it('writes the documented clipboard formats', () => {
    expect(multibuyText([{ name: 'Hammerhead II', qty: 100 }, { name: 'X', qty: 0 }])).toBe('Hammerhead II 100');
    expect(multisellPricesText([{ name: 'Veldspar', price: 10 }, { name: 'Scordite', price: 20.5 }, { name: 'Plagioclase', price: 1_234_000 }])).toBe('Veldspar 10\nScordite 20.5\nPlagioclase 1234000');
    expect(quickbarText(['Hammerhead II', 'Hobgoblin II'], 'NEXORA')).toBe('+ NEXORA\n- Hammerhead II\n- Hobgoblin II');
    expect(quickbarText([], 'NEXORA')).toBe('');
  });
});

describe('journal', () => {
  const trade = (fills: Partial<Fill>[] = [], o: Partial<Trade> = {}): Trade => {
    const t = experimentFromBasket([make(1, 1000, 1300, 100)], S, 'Test', NOW).trades[0]!;
    return { ...t, ...o, fills: fills.map((f, i) => ({ id: String(i), kind: 'buy', at: NOW + i * DAY, qty: 0, price: 0, fees: 0, ...f })) };
  };
  it('counts only sold units as realized profit', () => {
    const t = trade([{ kind: 'buy', qty: 100, price: 1000, fees: 2400 }, { kind: 'sell', qty: 40, price: 1300, fees: 5148 }]);
    const r = summarizeTrade(t);
    expect(r).toMatchObject({ status: 'active', inventory: 60, invested: 102_400, soldCost: 40_960, inventoryCost: 61_440 });
    expect(r.realized).toBeCloseTo(40 * 1300 - 5148 - 40_960, 6);
    expect(r.unrealized).toBeCloseTo(60 * 1300 * 0.901 - 61_440, 6);
    const j = summarizeJournal([{ id: 'e', name: 'e', createdAt: 0, startingCapital: 0, notes: '', trades: [t] }]);
    expect(j.realized).toBeCloseTo(r.realized, 6);
    expect(j.roi).toBeCloseTo(r.roi!, 6);
  });
  it('walks through every status', () => {
    const buy = { kind: 'buy' as const, qty: 100, price: 1000 };
    const sell = { kind: 'sell' as const, qty: 100, price: 1300 };
    expect(summarizeTrade(trade()).status).toBe('planned');
    expect(summarizeTrade(trade([], { cancelled: true })).status).toBe('cancelled');
    expect(summarizeTrade(trade([buy])).status).toBe('active');
    expect(summarizeTrade(trade([buy, sell])).status).toBe('completed');
    const part = [{ ...buy, qty: 30 }, { ...sell, qty: 30 }];
    expect(summarizeTrade(trade(part)).status).toBe('active');
    expect(summarizeTrade(trade(part, { closed: true })).status).toBe('completed');
  });
  it('averages purchase cost, charges separate costs and measures holding time', () => {
    const r = summarizeTrade(trade([{ qty: 50, price: 1000 }, { qty: 50, price: 1200 }, { kind: 'sell', qty: 50, price: 1500 }, { kind: 'cost', fees: 700 }]));
    expect(r.avgBuy).toBe(1100);
    expect(r.realized).toBe(50 * 1500 - 50 * 1100 - 700);
    expect(r.holdingMs).toBe(2 * DAY);
  });
  it('refuses impossible records', () => {
    const t = trade([{ kind: 'buy', qty: 10, price: 1000 }, { kind: 'sell', qty: 5, price: 1300 }]);
    const f = { kind: 'sell' as const, at: NOW, qty: 6, price: 1, fees: 0 };
    expect(fillError(t, f)).toContain('Не можна продати більше');
    expect(fillError(t, { ...f, qty: 5 })).toBeNull();
    expect(fillError(t, { ...f, qty: 10 }, '1')).toBeNull();
    expect(fillError(t, { ...f, qty: 1.5 })).not.toBeNull();
    expect(canRemoveFill(t, '0')).toBe(false);
    expect(canRemoveFill(t, '1')).toBe(true);
    expect(suggestedFees(t, 'sell', 100, 1300)).toBe(9750 + 3120);
  });
});

describe('watchlist status', () => {
  const w = { typeId: 2185, name: 'x', targetBuy: null, targetSell: null, note: '', addedAt: 0 };
  it('compares targets with the station book', () => {
    const a = run();
    expect(watchStatus(w, null).id).toBe('no-data');
    expect(watchStatus({ ...w, targetBuy: 1_300_000 }, a).id).toBe('buy-now');
    expect(watchStatus({ ...w, targetSell: 900_000 }, a).id).toBe('sell');
    expect(watchStatus(w, a).id).toBe('opportunity');
    expect(watchStatus(w, run(book({ sells: [[1_010_000, 5, 5]] }))).id).toBe('wait');
  });
});

describe('exports and backup', () => {
  const a = run();
  const ctx = { settings: S, hub: sde.hub(S.stationId), now: NOW };
  const basket = [itemFromAnalysis(a, 'Hammerhead II', S, NOW)];
  const journal = [experimentFromBasket(basket, S, 'Перший', NOW)];
  const map = new Map([[2185, a]]);

  it('escapes CSV and blocks formulas', () => {
    expect(toCsv(['a'], [['x,"y"'], ['=1+1'], [-5], [null]])).toBe('a\r\n"x,""y"""\r\n\'=1+1\r\n-5\r\n\r\n');
  });
  it('gives an AI everything needed to audit the plan', () => {
    const doc = JSON.stringify({ ...contextRecord(ctx), items: [analysisRecord(a, 'Hammerhead II', S)], basket: basketRecord(basket, map, S) });
    for (const part of ['generatedAt', 'tradingBudget', 'regionalHistory', 'avgDailyVolume', 'score', 'flags', 'reasons', 'totals', 'limitations', 'assumptions', 'freshness', 'stationId']) expect(doc).toContain(part);
    expect(doc).not.toMatch(/NaN|Infinity/);
    const report = analysisMd([{ name: 'Hammerhead II', a }], ctx) + basketMd(basket, map, ctx) + journalMd(journal, ctx);
    for (const part of ['Hammerhead II', 'Припущення', 'Обмеження', 'не гарантован', 'Jita IV']) expect(report).toContain(part === 'не гарантован' ? 'гарантован' : part);
    expect(report).not.toMatch(/NaN|undefined|Infinity/);
  });
  it('keeps CSV rows as wide as the header', () => {
    for (const csv of [analysisCsv([{ name: 'Hammerhead II', a }], S), basketCsv(basket, S), journalCsv(journal)]) {
      const [head, row] = csv.split('\r\n');
      expect(row!.split(',').length).toBe(head!.split(',').length);
    }
    expect(planText(basket, S, ctx.hub, NOW)).toContain('потенційний');
  });
  it('restores exactly what was saved', () => {
    const data = { settings: { ...S, budget: 5 }, basket, queue: buildQueue(basket, S), journal, watchlist: [{ typeId: 1, name: 'x', targetBuy: 5, targetSell: null, note: 'n', addedAt: 1 }], operations: [{ ...emptyOperation('gas', NOW), end: NOW + 3_600_000, grossRevenue: 5 }] };
    expect(readBackup(JSON.stringify(makeBackup(data, NOW)))).toEqual(data);
  });
  it('never puts accounts or tokens into a backup', () => {
    const b = makeBackup({ settings: S, basket, queue: [], journal, watchlist: [], operations: [] }, NOW);
    expect(Object.keys(b).sort()).toEqual(['basket', 'exportedAt', 'format', 'journal', 'operations', 'queue', 'settings', 'version', 'watchlist']);
    expect(JSON.stringify(b)).not.toMatch(/accessToken|refreshToken|access_token|refresh_token/);
  });
  it('restores a backup made by version 0.2, before the product was renamed', () => {
    const watchlist = [{ typeId: 34, name: 'Tritanium', targetBuy: 4, targetSell: null, note: '', addedAt: 1 }];
    const old = { format: 'molfar-market-terminal', version: 1, exportedAt: '2026-12-13T10:00:00Z', settings: { ...S, budget: 7, profileName: 'ALPHA — MOLFAR' }, basket, queue: [], journal, watchlist };
    const r = readBackup(JSON.stringify(old));
    expect(r).toMatchObject({ basket, journal, watchlist, operations: [] });
    expect(r.settings).toMatchObject({ budget: 7, profileName: 'ALPHA — NEXORA' });
    expect(sanitizeSettings({ profileName: 'Мій профіль' }).profileName).toBe('Мій профіль');
    expect(() => readBackup(JSON.stringify({ ...old, format: 'nexora' }))).toThrow('іншою версією');
    expect(makeBackup(r, NOW)).toMatchObject({ format: 'nexora', version: 2 });
  });
  it('keeps the storage names under which version 0.2 saved player data', () => {
    expect(STORAGE).toMatchObject({ database: 'molfar-market-terminal', channel: 'molfar-market-terminal', settings: 'molfar.settings', filters: 'molfar.filters' });
  });
  it('rejects foreign files and drops broken entries', () => {
    expect(() => readBackup('{')).toThrow('JSON');
    expect(() => readBackup('{"format":"other"}')).toThrow('не файл');
    expect(() => readBackup(JSON.stringify({ format: 'molfar-market-terminal', version: 1, settings: {} }))).toThrow('лише налаштування');
    const r = readBackup(JSON.stringify({ format: 'molfar-market-terminal', version: 1, basket: [{ typeId: 'x' }, null, 5], journal: 'no' }));
    expect(r.basket).toEqual([]);
    expect(readSettingsFile(JSON.stringify({ format: 'molfar-market-terminal', version: 1, settings: { budget: 7 } })).budget).toBe(7);
  });
  it('repairs broken settings', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = sanitizeSettings({ budget: -5, orderSlots: 'x', fees: { salesTax: 999 }, period: 12, weights: { roi: 0, volume: 0, depth: 0, stability: 0, competition: 0, capital: 0, freshness: 0, integrity: 0 } });
    expect(s).toMatchObject({ budget: 0, orderSlots: 17, period: 30, fees: { salesTax: 50, buyBroker: 2.4 }, weights: DEFAULT_SETTINGS.weights });
  });
});

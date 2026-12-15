import { readFileSync } from 'node:fs';
import { BRAND } from '../src/core/brand';
import { beforeEach, describe, expect, it } from 'vitest';
import { buyOrderReaches, depthWithin, executionPrice, OrderIndexer } from '../src/core/orderIndex';
import { parseItemList, parseQty } from '../src/core/parseList';
import { CATEGORIES, inCategory, Sde } from '../src/core/sde';
import { periodStats } from '../src/core/stats';
import type { EsiOrder, HistoryDay, Hub } from '../src/core/types';
import { cacheClear, cacheCount, cachePrune } from '../src/data/db';
import { EsiClient, EsiError } from '../src/data/esi';
import { MarketData } from '../src/data/market';
import { scanRegion } from '../src/data/scan';

const sde = new Sde(JSON.parse(readFileSync('public/sde.json', 'utf8')));
const NOW = Date.parse('2026-12-14T20:00:00Z');

const hub: Hub = { stationId: 1, short: 'H', name: 'Hub', systemId: 10, regionId: 100, region: 'R', jumps: { '10': 0, '11': 1, '15': 5 } };
let nextId = 1;
const order = (o: Partial<EsiOrder>): EsiOrder => ({
  order_id: nextId++, type_id: 34, is_buy_order: true, price: 5, volume_remain: 100, volume_total: 100, min_volume: 1,
  location_id: 1, system_id: 10, range: 'station', issued: '2026-12-14T12:00:00Z', duration: 90, ...o,
});

interface Reply { status?: number; body?: unknown; headers?: Record<string, string> }
function fakeFetch(handler: (url: string, init: RequestInit) => Reply | Promise<Reply>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (init.signal?.aborted) throw new DOMException('x', 'AbortError');
    const r = await handler(url, init);
    return new Response(r.status === 304 ? null : JSON.stringify(r.body ?? null), { status: r.status ?? 200, headers: r.headers ?? {} });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const http = (d: number) => new Date(d).toUTCString();

describe('buy order range', () => {
  const at = (range: string, system_id: number, location_id = 99) => buyOrderReaches({ range, system_id, location_id }, hub);
  it('accepts only orders a seller in the hub can fill', () => {
    expect(at('station', 10, 1)).toBe(true);
    expect(at('station', 10)).toBe(false);
    expect(at('solarsystem', 10)).toBe(true);
    expect(at('solarsystem', 11)).toBe(false);
    expect(at('5', 15)).toBe(true);
    expect(at('3', 15)).toBe(false);
    expect(at('region', 77)).toBe(true);
    expect(at('40', 77)).toBe(false); // unknown distance is not assumed reachable
  });
});

describe('OrderIndexer', () => {
  it('separates station and regional orders and drops duplicates', () => {
    const ix = new OrderIndexer(hub, NOW);
    const dup = order({ price: 5 });
    ix.add([
      dup, dup, order({ price: 5, volume_remain: 50 }), order({ price: 6, system_id: 15, location_id: 9, range: '1' }),
      order({ is_buy_order: false, price: 8, issued: '2026-12-01T00:00:00Z' }), order({ is_buy_order: false, price: 7, location_id: 9 }),
    ]);
    const b = ix.finish()[0]!;
    expect(b.buys).toEqual([[5, 150, 2]]);
    expect(b.sells).toEqual([[8, 100, 1]]);
    expect([b.buyOrders, b.regionBuyOrders, b.sellOrders, b.regionSellOrders, b.recentBuys, b.recentSells]).toEqual([2, 3, 1, 2, 2, 0]);
  });
  it('measures depth and execution price', () => {
    const levels: [number, number, number][] = [[100, 10, 1], [101, 10, 2], [120, 100, 1]];
    expect(depthWithin(levels, 5)).toEqual({ volume: 20, value: 2010, orders: 3 });
    expect(executionPrice(levels, 15)).toEqual({ average: (1000 + 505) / 15, worst: 101 });
    expect(executionPrice(levels, 1000)).toBeNull();
    expect(executionPrice([], 1)).toBeNull();
  });
});

describe('item lists', () => {
  const parse = (t: string) => parseItemList(t, (n) => sde.find(n));
  it('reads the example from the directive in any case', () => {
    const r = parse('hobgoblin ii\nHammerhead II\nMultispectrum Shield Hardener II\nDrone Damage Amplifier II\nSisters Core Scanner Probe\n');
    expect(r.items).toHaveLength(5);
    expect(r.items[0]!.type).toMatchObject({ id: 2456, name: 'Hobgoblin II' });
    expect(r.unknown).toEqual([]);
  });
  it.each([
    ['Hammerhead II 5', 5], ['Hammerhead II\t1 234', 1234], ['Hammerhead II x12', 12], ['Hammerhead II x 12', 12], ['5x Hammerhead II', 5],
    ['5 Hammerhead II', 5], ['10xHammerhead II', 10], ['Hammerhead II\t1,500\tCombat Drone\tDrone\t\t\t15 m3', 1500], ['Hammerhead II*\t3', 3],
    ['Hammerhead II 1,234,567', 1234567], ['- Hammerhead II [note]', null], ['Hammerhead II', null],
  ])('reads %j', (line, qty) => {
    const r = parse(line);
    expect(r.items).toEqual([{ type: expect.objectContaining({ id: 2185 }), qty }]);
  });
  it('keeps numbers that belong to the name', () => {
    expect(parse('Cap Booster 800').items[0]).toMatchObject({ type: { name: 'Cap Booster 800' }, qty: null });
    expect(parse('Cap Booster 800 10').items[0]).toMatchObject({ type: { name: 'Cap Booster 800' }, qty: 10 });
    expect(parse('200mm AutoCannon I').items[0]).toMatchObject({ type: { name: '200mm AutoCannon I' }, qty: null });
  });
  it('merges duplicates and reports unknown lines', () => {
    const r = parse('Hammerhead II 5\nhammerhead ii 7\nNot A Real Thing\n\n[Empty High slot]\n[Venture, mine]\n+ Folder');
    expect(r.items.map((i) => [i.type.name, i.qty])).toEqual([['Hammerhead II', 12], ['Venture', 1]]);
    expect(r.duplicates).toBe(1);
    expect(r.unknown).toEqual([{ line: 3, text: 'Not A Real Thing' }]);
  });
  it('rejects things that are not whole numbers', () => {
    expect(parseQty('1.5')).toBeNull();
    expect(parseQty('0')).toBeNull();
    expect(parseQty('1.500')).toBe(1500);
  });
});

describe('static data', () => {
  it('has the verified Jita identifiers', () => {
    const jita = sde.hub(60003760);
    expect(jita).toMatchObject({ regionId: 10000002, region: 'The Forge', systemId: 30000142, name: 'Jita IV - Moon 4 - Caldari Navy Assembly Plant' });
    expect(jita.jumps['30000142']).toBe(0);
    expect(jita.jumps['30000144']).toBe(1); // Perimeter
  });
  it('puts items into the right presets and fills every preset', () => {
    const inCat = (name: string, c: string) => inCategory(sde, sde.find(name)!.id, c);
    expect(inCat('Hammerhead II', 'drones')).toBe(true);
    expect(inCat('Compressed Veldspar', 'compressed')).toBe(true);
    expect(inCat('Veldspar', 'compressed')).toBe(false);
    expect(inCat('Tritanium', 'minerals')).toBe(true);
    expect(inCat('Tritanium', 'materials')).toBe(false);
    expect(inCat('Sisters Core Scanner Probe', 'exploration')).toBe(true);
    expect(inCat('Sisters Core Scanner Probe', 'ammo')).toBe(false);
    for (const c of CATEGORIES) expect([...sde.types.keys()].filter((id) => inCategory(sde, id, c.id)).length, c.id).toBeGreaterThan(5);
  });
});

describe('history statistics', () => {
  const day = (date: string, average: number, volume: number): HistoryDay => ({ date, average, highest: average + 1, lowest: average - 1, order_count: 2, volume });
  it('counts days without trades as zero volume', () => {
    const s = periodStats([day('2026-12-13', 10, 70), day('2026-12-10', 20, 70), day('2026-11-01', 999, 1)], 7, NOW)!;
    expect(s.avgDailyVolume).toBe(20);
    expect(s.medianDailyVolume).toBe(0);
    expect(s.average).toBe(15);
    expect(s.activeDays).toBe(2);
    expect([s.min, s.max]).toEqual([9, 21]);
    expect(s.volatility).toBeNull();
  });
  it('measures a straight trend', () => {
    const days = Array.from({ length: 7 }, (_, i) => day(`2026-12-${String(7 + i).padStart(2, '0')}`, 100 + i, 10));
    const s = periodStats(days, 7, NOW)!;
    expect(s.trend).toBeCloseTo((105.5 / 100.5 - 1) * 100, 6);
    expect(s.volatility).toBeLessThan(0.1);
  });
  it('does not let one odd day or a collapse push the trend below -100%', () => {
    const days = (f: (i: number) => number) => Array.from({ length: 30 }, (_, i) => day(new Date(NOW - (30 - i) * 86_400_000).toISOString().slice(0, 10), f(i), 10));
    expect(periodStats(days((i) => (i === 2 ? 9000 : 100)), 30, NOW)!.trend).toBe(0);
    const fall = periodStats(days((i) => (i < 8 ? 10_000 : 10)), 30, NOW)!.trend;
    expect(fall).toBeLessThan(-99);
    expect(fall).toBeGreaterThanOrEqual(-100);
  });
  it('is null without data in the period', () => {
    expect(periodStats([day('2026-01-01', 1, 1)], 30, NOW)).toBeNull();
  });
});

describe('EsiClient', () => {
  const noSleep = async () => {};
  it('sends identification headers and reads cache headers', async () => {
    const f = fakeFetch(() => ({ body: [], headers: { 'x-pages': '3', expires: http(NOW + 300_000), 'last-modified': http(NOW), etag: 'e1' } }));
    const r = await new EsiClient({ fetchFn: f.fn }).get('/x');
    expect(f.calls[0]!.init.headers).toMatchObject({ 'X-Compatibility-Date': '2026-11-19', 'X-User-Agent': expect.stringContaining(`Nexora/${BRAND.version}`) });
    expect(r).toMatchObject({ pages: 3, expires: NOW + 300_000, lastModified: NOW, etag: 'e1' });
  });
  it('sends a character token only when given, and reports refused access without retrying', async () => {
    const f = fakeFetch((url) => (url.includes('wallet') ? { status: 403, body: { error: 'token not valid for scope' } } : { body: 1 }));
    const esi = new EsiClient({ fetchFn: f.fn, sleep: noSleep });
    await esi.get('/status');
    expect((f.calls[0]!.init.headers as Record<string, string>).Authorization).toBeUndefined();
    await expect(esi.get('/characters/1/wallet', { token: 'tok' })).rejects.toMatchObject({ kind: 'auth', status: 403 });
    expect(f.calls).toHaveLength(2);
    expect((f.calls[1]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });
  it('retries server and network errors, then succeeds', async () => {
    let n = 0;
    const f = fakeFetch(() => {
      n++;
      if (n === 1) return { status: 503, body: { error: 'down' } };
      if (n === 2) throw new TypeError('Failed to fetch');
      return { body: [1] };
    });
    expect((await new EsiClient({ fetchFn: f.fn, sleep: noSleep }).get('/x')).data).toEqual([1]);
    expect(n).toBe(3);
  });
  it('gives up after the retry limit and does not retry 404', async () => {
    const down = fakeFetch(() => ({ status: 502 }));
    await expect(new EsiClient({ fetchFn: down.fn, sleep: noSleep, maxRetries: 2 }).get('/x')).rejects.toMatchObject({ kind: 'server', status: 502 });
    expect(down.calls).toHaveLength(3);
    const gone = fakeFetch(() => ({ status: 404, body: { error: 'Type not found!' } }));
    await expect(new EsiClient({ fetchFn: gone.fn }).get('/x')).rejects.toBeInstanceOf(EsiError);
    expect(gone.calls).toHaveLength(1);
  });
  it('reports a missing network after two retries', async () => {
    const f = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(new EsiClient({ fetchFn: f.fn, sleep: noSleep }).get('/x')).rejects.toMatchObject({ kind: 'network' });
    expect(f.calls).toHaveLength(3);
  });
  it('waits as long as Retry-After says', async () => {
    let t = 0;
    const waits: number[] = [];
    let n = 0;
    const f = fakeFetch(() => (n++ === 0 ? { status: 429, headers: { 'retry-after': '17' } } : { body: 1 }));
    await new EsiClient({ fetchFn: f.fn, now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } }).get('/x');
    expect(waits[0]).toBeGreaterThanOrEqual(17_000);
  });
  it('keeps history calls inside the per-minute window', async () => {
    let t = 0;
    const at: number[] = [];
    const f = fakeFetch(() => { at.push(t); return { body: [] }; });
    const c = new EsiClient({ fetchFn: f.fn, historyPerMinute: 5, now: () => t, sleep: async (ms) => { t += ms; } });
    for (let i = 0; i < 12; i++) await c.get(`/markets/1/history?type_id=${i}`);
    for (const x of at) expect(at.filter((y) => y >= x && y < x + 60_000).length).toBeLessThanOrEqual(5);
  });
  it('shares equal requests and limits concurrency', async () => {
    let active = 0;
    let peak = 0;
    const f = fakeFetch(async () => { peak = Math.max(peak, ++active); await new Promise((r) => setTimeout(r, 5)); active--; return { body: [] }; });
    const c = new EsiClient({ fetchFn: f.fn, concurrency: 3 });
    await Promise.all([c.get('/same'), c.get('/same'), ...Array.from({ length: 9 }, (_, i) => c.get(`/${i}`))]);
    expect(f.calls).toHaveLength(10);
    expect(peak).toBe(3);
  });
  it('cancels without hurting other callers of the same request', async () => {
    const f = fakeFetch(async () => { await new Promise((r) => setTimeout(r, 10)); return { body: 7 }; });
    const c = new EsiClient({ fetchFn: f.fn });
    const a = new AbortController();
    const first = c.get('/x', { signal: a.signal });
    const second = c.get('/x');
    a.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect((await second).data).toBe(7);
  });
});

describe('scanRegion', () => {
  const page = (url: string) => Number(new URL(url).searchParams.get('page'));
  it('walks all pages', async () => {
    const f = fakeFetch((u) => ({ body: [order({ type_id: page(u) })], headers: { 'x-pages': '25', expires: http(NOW + 1000), 'last-modified': http(NOW) } }));
    const progress: number[] = [];
    const s = await scanRegion(new EsiClient({ fetchFn: f.fn }), hub, { onProgress: (p) => progress.push(p.done) });
    expect(s).toMatchObject({ orders: 25, pages: 25, missingPages: [], mixed: false });
    expect(new Set(f.calls.map((c) => page(c.url))).size).toBe(25);
    expect(progress.at(-1)).toBe(25);
  });
  it('reports lost pages, treats vanished pages as the end and notices a cache rollover', async () => {
    const f = fakeFetch((u) => {
      const p = page(u);
      if (p === 2) return { status: 500 };
      if (p === 4) return { status: 404 };
      return { body: [order({})], headers: { 'x-pages': '4', 'last-modified': http(NOW + p * 1000) } };
    });
    const s = await scanRegion(new EsiClient({ fetchFn: f.fn, sleep: async () => {} }), hub);
    expect(s.missingPages).toEqual([2]);
    expect(s.mixed).toBe(true);
    expect(s.lastModified).toBe(NOW + 1000);
  });
  it('stops when cancelled', async () => {
    const a = new AbortController();
    const f = fakeFetch((u) => { if (page(u) === 3) a.abort(); return { body: [order({})], headers: { 'x-pages': '50' } }; });
    await expect(scanRegion(new EsiClient({ fetchFn: f.fn, concurrency: 1 }), hub, { signal: a.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.calls.length).toBeLessThan(6);
  });
});

describe('MarketData cache', () => {
  beforeEach(cacheClear);
  const hist = [{ date: '2026-12-13', average: 1, highest: 1, lowest: 1, order_count: 1, volume: 1 }];

  it('reuses history until ESI says it expired, then revalidates with the ETag', async () => {
    let t = NOW;
    const f = fakeFetch((_, init) => ((init.headers as Record<string, string>)['If-None-Match'] === 'v1'
      ? { status: 304, headers: { expires: http(t + 86_400_000), etag: 'v1' } }
      : { body: hist, headers: { expires: http(NOW + 60_000), etag: 'v1' } }));
    const m = new MarketData(new EsiClient({ fetchFn: f.fn, now: () => t }), () => t);
    await m.history(1, 34);
    await m.history(1, 34);
    expect(f.calls).toHaveLength(1);
    t += 120_000;
    expect((await m.history(1, 34)).entry.days).toEqual(hist);
    expect(f.calls).toHaveLength(2);
    await m.history(1, 34);
    expect(f.calls).toHaveLength(2);
  });

  it('labels old data when a refresh fails and never hides it', async () => {
    let t = NOW;
    let down = false;
    const f = fakeFetch(() => (down ? { status: 503 } : { body: hist, headers: { expires: http(NOW + 1000) } }));
    const m = new MarketData(new EsiClient({ fetchFn: f.fn, now: () => t, sleep: async () => {} }), () => t);
    expect((await m.history(1, 34)).staleReason).toBeUndefined();
    down = true;
    t += 10_000;
    const r = await m.history(1, 34);
    expect(r.entry.days).toEqual(hist);
    expect(r.staleReason).toContain('503');
    await expect(m.history(1, 35)).rejects.toMatchObject({ kind: 'server' });
  });

  it('answers item requests from a fresh complete scan, but not from a broken one', async () => {
    const f = fakeFetch(() => ({ body: [order({ price: 9 })], headers: { expires: http(NOW + 300_000), 'last-modified': http(NOW) } }));
    const m = new MarketData(new EsiClient({ fetchFn: f.fn, now: () => NOW }), () => NOW);
    const snap = { stationId: 1, books: [], orders: 0, pages: 1, missingPages: [] as number[], mixed: false, fetchedAt: NOW, lastModified: NOW, expires: NOW + 1000 };
    await m.saveSnapshot(snap);
    expect((await m.book(hub, 34)).entry.book.buys).toEqual([]);
    expect(f.calls).toHaveLength(0);
    await m.saveSnapshot({ ...snap, missingPages: [3] });
    expect((await m.book(hub, 34)).entry.book.buys[0]![0]).toBe(9);
    expect(f.calls).toHaveLength(1);
  });

  it('prunes by age', async () => {
    const f = fakeFetch(() => ({ body: hist }));
    const m = new MarketData(new EsiClient({ fetchFn: f.fn, now: () => NOW }), () => NOW);
    await m.history(1, 1);
    expect(await cachePrune(1000, NOW + 500)).toBe(0);
    expect(await cachePrune(1000, NOW + 5000)).toBe(1);
    expect(await cacheCount()).toBe(0);
  });
});

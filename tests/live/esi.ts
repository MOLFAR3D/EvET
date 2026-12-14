// Checks the real ESI service. Run with: npm run verify:esi
// Uses about 900 rate limit tokens of 12 000 per 15 minutes and 12 history calls.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { analyze } from '../../src/core/analyze';
import { DEFAULT_FILTERS, prefilter } from '../../src/core/discover';
import { Sde } from '../../src/core/sde';
import { DEFAULT_SETTINGS as s } from '../../src/core/settings';
import { isValidPrice } from '../../src/core/ticks';
import { EsiClient, EsiError } from '../../src/data/esi';
import { MarketData } from '../../src/data/market';
import { scanRegion, scanType, type Snapshot } from '../../src/data/scan';

const NAMES = ['Hobgoblin II', 'Hammerhead II', 'Multispectrum Shield Hardener II', 'Drone Damage Amplifier II', 'Sisters Core Scanner Probe'];
const sde = new Sde(JSON.parse(readFileSync('public/sde.json', 'utf8')));
const hub = sde.hub(s.stationId);
const esi = new EsiClient({ concurrency: 16 });
const report = (k: string, v: unknown) => console.log(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

describe('ESI', () => {
  it('serves the status and browser headers', async () => {
    const r = await fetch('https://esi.evetech.net/status', { headers: { Origin: 'https://example.github.io', 'X-Compatibility-Date': '2026-11-19' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const pre = await fetch('https://esi.evetech.net/markets/10000002/orders', {
      method: 'OPTIONS',
      headers: { Origin: 'https://example.github.io', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-compatibility-date,x-user-agent,if-none-match' },
    });
    const allowed = pre.headers.get('access-control-allow-headers')?.toLowerCase() ?? '';
    for (const h of ['x-compatibility-date', 'x-user-agent', 'if-none-match']) expect(allowed).toContain(h);
    report('players', ((await r.json()) as { players: number }).players);
  });

  it('knows the same item ids as the bundled data', async () => {
    const r = await esi.post<{ inventory_types: { id: number; name: string }[] }>('/universe/ids', NAMES);
    const ids = Object.fromEntries(r.data!.inventory_types.map((t) => [t.name, t.id]));
    for (const n of NAMES) expect(ids[n], n).toBe(sde.find(n)!.id);
    report('ids', ids);
  });

  it('answers 304 to a known ETag and 404 to an unknown type', async () => {
    const path = `/markets/${hub.regionId}/orders?type_id=2185&order_type=all`;
    const first = await esi.get(path);
    expect(first.etag).toBeTruthy();
    expect((await esi.get(path, { etag: first.etag })).data).toBeNull();
    const missing = await esi.get(`/markets/${hub.regionId}/history?type_id=999999999`).catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(EsiError);
    expect((missing as EsiError).kind).toBe('not-found');
  });

  it('gives prices and history for the sample items', async () => {
    const m = new MarketData(esi);
    for (const n of NAMES) {
      const id = sde.find(n)!.id;
      const a = analyze(id, (await m.book(hub, id)).entry, (await m.history(hub.regionId, id)).entry, s, Date.now());
      expect(a.bestBuy).toBeGreaterThan(0);
      expect(a.bestSell).toBeGreaterThan(a.bestBuy!);
      expect(a.stats[30]!.avgDailyVolume).toBeGreaterThan(0);
      report(n, { buy: a.bestBuy, sell: a.bestSell, roi: +a.rec.trade!.netRoi.toFixed(1), perDay: Math.round(a.stats[30]!.avgDailyVolume), entry: a.entry.level, exit: a.exit.level, buyDays: a.entry.touched, score: a.score.total });
    }
  });
});

describe('complete region scan', () => {
  let snap: Snapshot;
  let ms = 0;
  beforeAll(async () => {
    const t = Date.now();
    snap = await scanRegion(esi, hub);
    ms = Date.now() - t;
  });
  it('reads every page', () => {
    expect(snap.missingPages).toEqual([]);
    expect(snap.orders).toBeGreaterThan(200_000);
    report('scan', { orders: snap.orders, pages: snap.pages, types: snap.books.length, seconds: +(ms / 1000).toFixed(1), lastModified: new Date(snap.lastModified).toISOString() });
  });
  it('finds sane books and candidates', () => {
    const tops = snap.books.flatMap((b) => [b.buys[0]?.[0], b.sells[0]?.[0]]).filter((p): p is number => p !== undefined);
    const valid = tops.filter(isValidPrice).length / tops.length;
    report('best prices on the 4 digit grid', `${(valid * 100).toFixed(2)}%`);
    expect(valid).toBeGreaterThan(0.9);
    const pre = prefilter(snap.books, sde, s, DEFAULT_FILTERS);
    report('candidates', { scanned: pre.scanned, kept: pre.candidates.length, ...pre.rejected });
    expect(pre.candidates.length).toBeGreaterThan(50);
  });
  it('agrees with the single item endpoint', async () => {
    // The scan and this call may come from different five minute caches, so only close prices are required.
    const id = sde.find('Hammerhead II')!.id;
    const one = await scanType(esi, hub, id);
    const all = snap.books.find((b) => b.typeId === id)!;
    report('Hammerhead II scan / single', { scan: [all.buys[0]![0], all.sells[0]![0]], single: [one.book.buys[0]![0], one.book.sells[0]![0]] });
    expect(Math.abs(one.book.buys[0]![0] / all.buys[0]![0] - 1)).toBeLessThan(0.1);
    expect(Math.abs(one.book.sells[0]![0] / all.sells[0]![0] - 1)).toBeLessThan(0.1);
  });
});

// Manual experiment on live data: npx vite-node is not needed, run through vitest with LIVE=1
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { analyze } from '../../src/core/analyze';
import { DEFAULT_FILTERS, passes, prefilter } from '../../src/core/discover';
import { Sde } from '../../src/core/sde';
import { DEFAULT_SETTINGS as s } from '../../src/core/settings';
import { EsiClient } from '../../src/data/esi';
import { MarketData } from '../../src/data/market';
import { scanRegion } from '../../src/data/scan';

it('live', async () => {
  const sde = new Sde(JSON.parse(readFileSync('public/sde.json', 'utf8')));
  const esi = new EsiClient({ concurrency: 16 });
  const hub = sde.hub(s.stationId);
  const snap = await scanRegion(esi, hub);
  console.log(snap.orders, snap.pages, snap.missingPages, snap.mixed, new Date(snap.lastModified).toISOString());
  const m = new MarketData(esi);
  await m.saveSnapshot(snap);
  const pre = prefilter(snap.books, sde, s, DEFAULT_FILTERS);
  console.log(pre.scanned, pre.candidates.length, pre.rejected);
  const out = [];
  for (const c of pre.candidates.slice(0, 50)) {
    const b = (await m.cachedBook(hub, c.typeId))!;
    const h = await m.history(hub.regionId, c.typeId);
    out.push(analyze(c.typeId, b, h.entry, s, Date.now()));
  }
  out.sort((a, b) => b.score.total - a.score.total);
  for (const a of out.slice(0, 30))
    console.log(a.score.total, sde.name(a.typeId), a.rec.buyPrice, a.rec.sellPrice, a.rec.buyPlacement, a.rec.sellPlacement, 'q', a.rec.qty, 'roi', a.rec.trade?.netRoi.toFixed(1), 'profit', Math.round(a.rec.trade?.netProfit ?? 0), 'vol', a.stats[30]?.avgDailyVolume.toFixed(0), a.risk, a.liquidity, a.flags.map((f) => f.id).join(','), passes(a, DEFAULT_FILTERS, s));
  console.log(JSON.stringify(out[0]!.rec.reasons, null, 1), JSON.stringify(out[0]!.score.parts.map((p) => [p.key, Math.round(p.value), p.note])));
  for (const n of ['Hammerhead II', 'Tritanium']) {
    const id = sde.find(n)!.id;
    const a = analyze(id, (await m.book(hub, id)).entry, (await m.history(hub.regionId, id)).entry, s, Date.now());
    console.log(n, a.bestBuy, a.bestSell, a.score.total, a.score.caps, a.rec, a.flags);
  }
}, 600_000);

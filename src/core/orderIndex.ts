import type { EsiOrder, Hub, Level, TypeBook } from './types';

/** Price steps kept per side. Totals always cover the complete book. */
export const MAX_LEVELS = 40;

/**
 * Can a seller standing in the hub station fill this buy order?
 * A regional buy order is not automatically reachable: its range decides.
 */
export function buyOrderReaches(o: Pick<EsiOrder, 'location_id' | 'system_id' | 'range'>, hub: Hub): boolean {
  if (o.location_id === hub.stationId) return true;
  switch (o.range) {
    case 'region':
      return true;
    case 'station':
      return false;
    case 'solarsystem':
      return o.system_id === hub.systemId;
    default: {
      const range = Number(o.range);
      const jumps = hub.jumps[String(o.system_id)];
      return Number.isFinite(range) && jumps !== undefined && jumps <= range;
    }
  }
}

interface Acc {
  buys: Map<number, Level>;
  sells: Map<number, Level>;
  t: TypeBook;
}

export class OrderIndexer {
  private acc = new Map<number, Acc>();
  private seen = new Set<number>();
  count = 0;

  constructor(
    private hub: Hub,
    private now: number,
  ) {}

  add(orders: EsiOrder[]): void {
    for (const o of orders) {
      // Pages can shift while the cache rolls over, so the same order may come twice.
      if (this.seen.has(o.order_id)) continue;
      this.seen.add(o.order_id);
      this.count++;
      let a = this.acc.get(o.type_id);
      if (!a) {
        a = { buys: new Map(), sells: new Map(), t: emptyBook(o.type_id) };
        this.acc.set(o.type_id, a);
      }
      const recent = this.now - Date.parse(o.issued) < 86_400_000;
      if (o.is_buy_order) {
        a.t.regionBuyOrders++;
        if (!buyOrderReaches(o, this.hub)) continue;
        a.t.buyOrders++;
        a.t.buyVolume += o.volume_remain;
        if (recent) a.t.recentBuys++;
        push(a.buys, o);
      } else {
        a.t.regionSellOrders++;
        if (o.location_id !== this.hub.stationId) continue;
        a.t.sellOrders++;
        a.t.sellVolume += o.volume_remain;
        if (recent) a.t.recentSells++;
        push(a.sells, o);
      }
    }
  }

  finish(): TypeBook[] {
    const out: TypeBook[] = [];
    for (const a of this.acc.values()) {
      a.t.buys = [...a.buys.values()].sort((x, y) => y[0] - x[0]).slice(0, MAX_LEVELS);
      a.t.sells = [...a.sells.values()].sort((x, y) => x[0] - y[0]).slice(0, MAX_LEVELS);
      out.push(a.t);
    }
    return out;
  }
}

function push(side: Map<number, Level>, o: EsiOrder) {
  const l = side.get(o.price);
  if (l) {
    l[1] += o.volume_remain;
    l[2]++;
  } else side.set(o.price, [o.price, o.volume_remain, 1]);
}

export function emptyBook(typeId: number): TypeBook {
  return {
    typeId,
    buys: [],
    sells: [],
    buyOrders: 0,
    sellOrders: 0,
    buyVolume: 0,
    sellVolume: 0,
    recentBuys: 0,
    recentSells: 0,
    regionBuyOrders: 0,
    regionSellOrders: 0,
  };
}

export interface Depth {
  volume: number;
  value: number;
  orders: number;
}

/** Units and ISK available within a percentage of the best price. */
export function depthWithin(levels: Level[], percent: number): Depth {
  const best = levels[0]?.[0];
  const r = { volume: 0, value: 0, orders: 0 };
  if (best === undefined) return r;
  for (const [p, v, n] of levels) {
    if (Math.abs(p - best) / best > percent / 100 + 1e-12) break;
    r.volume += v;
    r.value += p * v;
    r.orders += n;
  }
  return r;
}

/** Average price of taking `qty` units from the book right now, or null if the visible book is too thin. */
export function executionPrice(levels: Level[], qty: number): { average: number; worst: number } | null {
  if (qty <= 0) return null;
  let left = qty;
  let cost = 0;
  for (const [p, v] of levels) {
    const take = Math.min(left, v);
    cost += take * p;
    left -= take;
    if (left <= 0) return { average: cost / qty, worst: p };
  }
  return null;
}

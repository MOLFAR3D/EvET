// Character assets as a tree of places and containers, with a value that says how it was reached.

import { lineValue, saleProceeds, sumIsk, type Fees } from './finance';
import type { Asset } from './capsuleer';

export interface PriceQuote {
  /** Best buy order a seller could fill now. */
  bid: number | null;
  /** Best sell order, for listing next to it. */
  ask: number | null;
}

export interface Valuation {
  /** Selling to buy orders now, after sales tax. */
  immediate: number | null;
  /** Listing at the best sell price and waiting, after tax and broker fee. Not a promise that it sells. */
  passive: number | null;
}

export interface AssetNode {
  asset: Asset;
  children: AssetNode[];
  value: Valuation;
  /** Value of this item and everything inside it. */
  total: Valuation;
  /** Items inside (and itself) without any price. */
  unpriced: number;
}

export interface AssetPlace {
  locationId: number;
  locationType: string;
  roots: AssetNode[];
  total: Valuation;
  items: number;
  unpriced: number;
}

const add = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : sumIsk([a, b]));

/**
 * Items whose location is another item go inside it. A cycle in broken data cannot hang the tree:
 * an item is placed once and a container already on the path is not entered again.
 */
export function buildAssetTree(assets: readonly Asset[], price: (typeId: number) => PriceQuote | null, fees: Fees): AssetPlace[] {
  const byId = new Map(assets.map((a) => [a.itemId, a]));
  const children = new Map<number, Asset[]>();
  const roots: Asset[] = [];
  for (const a of assets) {
    if (byId.has(a.locationId) && a.locationId !== a.itemId) {
      const list = children.get(a.locationId) ?? [];
      list.push(a);
      children.set(a.locationId, list);
    } else roots.push(a);
  }
  const valueOf = (a: Asset): Valuation => {
    // A blueprint copy cannot be sold on the market.
    const q = a.isBpc ? null : price(a.typeId);
    const bid = q?.bid ?? null;
    const ask = q?.ask ?? null;
    return {
      immediate: bid === null ? null : saleProceeds(lineValue(bid, a.qty), fees, 'immediate'),
      passive: ask === null ? null : saleProceeds(lineValue(ask, a.qty), fees, 'passive'),
    };
  };
  const visit = (a: Asset, path: Set<number>): AssetNode => {
    const value = valueOf(a);
    const kids = path.has(a.itemId) ? [] : (children.get(a.itemId) ?? []).map((c) => visit(c, new Set([...path, a.itemId])));
    const total = kids.reduce<Valuation>((t, k) => ({ immediate: add(t.immediate, k.total.immediate), passive: add(t.passive, k.total.passive) }), value);
    const unpriced = (value.immediate === null && value.passive === null ? 1 : 0) + kids.reduce((s, k) => s + k.unpriced, 0);
    return { asset: a, children: kids, value, total, unpriced };
  };
  const places = new Map<number, AssetPlace>();
  for (const r of roots) {
    const node = visit(r, new Set());
    const p = places.get(r.locationId) ?? { locationId: r.locationId, locationType: r.locationType, roots: [], total: { immediate: null, passive: null }, items: 0, unpriced: 0 };
    p.roots.push(node);
    p.total = { immediate: add(p.total.immediate, node.total.immediate), passive: add(p.total.passive, node.total.passive) };
    p.unpriced += node.unpriced;
    places.set(r.locationId, p);
  }
  const count = (n: AssetNode): number => 1 + n.children.reduce((s, c) => s + count(c), 0);
  for (const p of places.values()) p.items = p.roots.reduce((s, n) => s + count(n), 0);
  return [...places.values()].sort((a, b) => (b.total.immediate ?? 0) - (a.total.immediate ?? 0));
}

export function totalOf(places: readonly AssetPlace[]): Valuation & { unpriced: number; items: number } {
  return {
    immediate: places.reduce<number | null>((s, p) => add(s, p.total.immediate), null),
    passive: places.reduce<number | null>((s, p) => add(s, p.total.passive), null),
    unpriced: places.reduce((s, p) => s + p.unpriced, 0),
    items: places.reduce((s, p) => s + p.items, 0),
  };
}

/** All items, flattened, with the quantity of each type. For pricing requests. */
export function typeTotals(assets: readonly Asset[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const a of assets) m.set(a.typeId, (m.get(a.typeId) ?? 0) + a.qty);
  return m;
}

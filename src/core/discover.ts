import type { Analysis, Liquidity, Risk } from './analyze';
import { computeTrade } from './finance';
import { depthWithin } from './orderIndex';
import { overnightCheck } from './overnight';
import { inCategory, type Sde } from './sde';
import { itemCap, type Settings } from './settings';
import { nextDown, nextUp } from './ticks';
import type { TypeBook } from './types';

export interface DiscoverFilters {
  category: string;
  minRoi: number;
  minDailyVolume: number;
  /** 0 means no limit. */
  maxUnitPrice: number;
  maxCapital: number;
  minOrders: number;
  maxVolatility: number;
  minScore: number;
  liquidity: Liquidity;
  risk: Risk;
  /** Extra checks for orders left for 8 to 12 hours. */
  overnight: boolean;
}

export const DEFAULT_FILTERS: DiscoverFilters = {
  category: 'all',
  minRoi: 5,
  minDailyVolume: 1,
  maxUnitPrice: 0,
  maxCapital: 0,
  minOrders: 3,
  maxVolatility: 0,
  minScore: 0,
  liquidity: 'low',
  risk: 'high',
  overnight: false,
};

export interface Candidate {
  typeId: number;
  roi: number;
  /** Order book only estimate that decides whose history is requested first. */
  rank: number;
}

export const REJECT_LABELS = {
  category: 'інша категорія',
  'one-sided': 'немає ордерів з одного боку',
  orders: 'замало ордерів',
  price: 'одиниця дорожча за ліміт',
  margin: 'маржа після витрат замала',
  abnormal: 'ненормальна маржа понад 150%',
} as const;
export type RejectReason = keyof typeof REJECT_LABELS;

export interface PrefilterResult {
  candidates: Candidate[];
  rejected: Record<RejectReason, number>;
  scanned: number;
}

const MAX_SANE_ROI = 150;

/** Stages 2 and 3: uses only the order book, costs no requests. */
export function prefilter(books: TypeBook[], sde: Sde, s: Settings, f: DiscoverFilters): PrefilterResult {
  const rejected: PrefilterResult['rejected'] = { category: 0, 'one-sided': 0, orders: 0, price: 0, margin: 0, abnormal: 0 };
  const candidates: Candidate[] = [];
  const cap = Math.min(itemCap(s), f.maxCapital || Infinity);
  const maxPrice = Math.min(cap, f.maxUnitPrice || Infinity);
  for (const b of books) {
    const reason = ((): RejectReason | null => {
      if (!inCategory(sde, b.typeId, f.category)) return 'category';
      const buy = b.buys[0]?.[0];
      const sell = b.sells[0]?.[0];
      if (buy === undefined || sell === undefined) return 'one-sided';
      if (b.buyOrders < f.minOrders || b.sellOrders < f.minOrders) return 'orders';
      const buyPrice = nextUp(buy);
      if (buyPrice > maxPrice) return 'price';
      // A realistic position, so the 100 ISK minimum fee does not distort cheap items.
      const qty = Math.max(1, Math.floor(cap / buyPrice));
      const { netRoi } = computeTrade({
        buyPrice, sellPrice: nextDown(sell), qty, buyMode: 'passive', sellMode: 'passive', fees: s.fees, relist: s.relist,
      });
      if (netRoi < f.minRoi) return 'margin';
      if (netRoi > MAX_SANE_ROI) return 'abnormal';
      const depth = Math.min(depthWithin(b.buys, 5).value, depthWithin(b.sells, 5).value);
      // Orders touched within a day on both sides are the best sign of real trade before history is known.
      const activity = Math.log2(1 + Math.min(b.recentBuys, b.recentSells, 60));
      candidates.push({ typeId: b.typeId, roi: netRoi, rank: Math.min(netRoi, 40) ** 0.5 * activity * Math.log10(10 + depth) });
      return null;
    })();
    if (reason) rejected[reason]++;
  }
  candidates.sort((a, b) => b.rank - a.rank || a.typeId - b.typeId);
  return { candidates, rejected, scanned: books.length };
}

const LIQUIDITY_ORDER: Liquidity[] = ['none', 'low', 'medium', 'high'];
const RISK_ORDER: Risk[] = ['low', 'medium', 'high'];

/** Stage 6 filters, applied to finished analyses. */
export function passes(a: Analysis, f: DiscoverFilters, s: Settings): boolean {
  const stats = a.stats[s.period];
  const { rec } = a;
  if (!rec.trade || rec.trade.netRoi < f.minRoi) return false;
  if ((stats?.avgDailyVolume ?? 0) < f.minDailyVolume) return false;
  if (f.maxUnitPrice && (rec.buyPrice ?? Infinity) > f.maxUnitPrice) return false;
  if (f.maxCapital && rec.trade.requiredCapital > f.maxCapital) return false;
  if (rec.trade.requiredCapital > s.budget) return false;
  if (Math.min(a.book.book.buyOrders, a.book.book.sellOrders) < f.minOrders) return false;
  if (f.maxVolatility && (stats?.volatility ?? Infinity) > f.maxVolatility) return false;
  if (a.score.total < f.minScore) return false;
  if (f.overnight && !overnightCheck(a, s).ok) return false;
  if (LIQUIDITY_ORDER.indexOf(a.liquidity) < LIQUIDITY_ORDER.indexOf(f.liquidity)) return false;
  return RISK_ORDER.indexOf(a.risk) <= RISK_ORDER.indexOf(f.risk);
}

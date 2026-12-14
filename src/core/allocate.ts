import { usableFlow, type Analysis, type Risk } from './analyze';
import { tradeInput, type BasketItem } from './basket';
import { computeTrade, maxAffordableQty } from './finance';
import { fmtPct, fmtQty, fmtShort } from './format';
import { itemCap, PROFILES, type Settings } from './settings';

export interface AllocationLine {
  typeId: number;
  name: string;
  currentQty: number;
  qty: number;
  capital: number;
  profit: number;
  roi: number;
  reason: string;
}

export interface Allocation {
  lines: AllocationLine[];
  capital: number;
  profit: number;
  roi: number;
  remaining: number;
  slotsUsed: number;
}

const RISK_FACTOR: Record<Risk, number> = { low: 1, medium: 0.8, high: 0.5 };

interface Work {
  item: BasketItem;
  /** Value of the first ISK put into this item: ROI weighted by score and risk. */
  density: number;
  /** Quantity limit from capital share and traded volume. */
  max: number;
  limitedBy: 'capital' | 'volume';
  qty: number;
  reason: string;
}

/**
 * Splits the budget between basket items, deterministically.
 *
 * Small equal steps go to the item whose next step is worth most. The worth falls as a
 * position approaches its limit, which spreads capital instead of filling the single
 * item with the largest theoretical profit.
 */
export function optimize(items: BasketItem[], analyses: ReadonlyMap<number, Analysis>, s: Settings): Allocation {
  const cap = Math.min(itemCap(s), s.budget);
  const cost = (w: Work, qty: number) => (qty === 0 ? 0 : computeTrade({ ...tradeInput(w.item, s), qty }).requiredCapital);

  const work = items.map((item): Work => {
    const w: Work = { item, density: 0, max: 0, limitedBy: 'capital', qty: 0, reason: '' };
    const a = analyses.get(item.typeId);
    const affordable = maxAffordableQty(tradeInput(item, s), cap);
    if (!a) return { ...w, reason: 'Немає ринкових даних. Оновіть ринок і повторіть.' };
    if (affordable === 0) return { ...w, reason: `Одна одиниця дорожча за ліміт на предмет ${fmtShort(cap)} ISK.` };
    const flow = usableFlow(a.stats[s.period], a.buyShare);
    if (flow <= 0) return { ...w, reason: 'Обсяг торгів невідомий або йде лише з одного боку ринку.' };
    const byVolume = Math.max(1, Math.floor(flow * PROFILES[s.riskProfile].volumeShare));
    const max = Math.min(affordable, byVolume);
    const { netRoi } = computeTrade({ ...tradeInput(item, s), qty: max });
    if (netRoi < s.minRoi) return { ...w, reason: `ROI ${fmtPct(netRoi)} нижчий за ваш мінімум ${fmtPct(s.minRoi)}.` };
    // A very large ROI usually means an unreliable price, so its pull is limited.
    const density = Math.min(netRoi, Math.max(40, s.preferredRoi * 3)) * (a.score.total / 100) * RISK_FACTOR[a.risk];
    return { ...w, density, max, limitedBy: byVolume < affordable ? 'volume' : 'capital' };
  });

  // Only the most valuable items receive an order slot.
  const usable = work.filter((w) => w.max > 0 && w.density > 0).sort((a, b) => b.density - a.density || a.item.typeId - b.item.typeId);
  const slots = Math.max(0, s.orderSlots);
  const needsSlot = (w: Work) => w.item.buyMode === 'passive';
  let used = 0;
  let pool = usable.filter((w) => {
    if (!needsSlot(w)) return true;
    if (used < slots) {
      used++;
      return true;
    }
    w.reason = `Усі ${slots} слотів зайняті вигіднішими предметами.`;
    return false;
  });

  for (;;) {
    fill(pool, s.budget, cost);
    // Positions below the minimum are dropped one by one, smallest value first, and their money is shared again.
    const small = pool.filter((w) => cost(w, w.qty) < s.minAllocation);
    if (small.length === 0) break;
    const worst = small.reduce((x, y) => (y.density < x.density || (y.density === x.density && y.item.typeId > x.item.typeId) ? y : x));
    worst.reason = cost(worst, worst.max) < s.minAllocation
      ? `Навіть найбільша доцільна кількість ${fmtQty(worst.max)} менша за мінімальну позицію ${fmtShort(s.minAllocation)} ISK.`
      : `Бюджету не вистачило на мінімальну позицію ${fmtShort(s.minAllocation)} ISK.`;
    worst.qty = 0;
    pool = pool.filter((w) => w !== worst);
  }

  const lines = work.map((w): AllocationLine => {
    const r = computeTrade({ ...tradeInput(w.item, s), qty: w.qty });
    let reason = w.reason;
    if (w.qty > 0) {
      reason = w.qty < w.max
        ? 'Частка врівноважена з іншими предметами.'
        : w.limitedBy === 'volume'
          ? `Досягнуто межі обсягу: ${fmtPct(PROFILES[s.riskProfile].volumeShare * 100, 0)} звичного денного обсягу регіону.`
          : `Досягнуто ліміту ${fmtPct(s.maxAllocation, 0)} бюджету на предмет.`;
    }
    return { typeId: w.item.typeId, name: w.item.name, currentQty: w.item.qty, qty: w.qty, capital: r.requiredCapital, profit: r.netProfit, roi: r.netRoi, reason };
  });
  const capital = lines.reduce((x, l) => x + l.capital, 0);
  const profit = lines.reduce((x, l) => x + l.profit, 0);
  return {
    lines, capital, profit,
    roi: capital > 0 ? (profit / capital) * 100 : 0,
    remaining: s.budget - capital,
    slotsUsed: work.filter((w) => w.qty > 0 && needsSlot(w)).length,
  };
}

function fill(pool: Work[], budget: number, cost: (w: Work, qty: number) => number): void {
  for (const w of pool) w.qty = 0;
  const step = Math.max(1, budget / 400);
  const spent = new Map(pool.map((w) => [w, 0]));
  let left = budget;
  const open = new Set(pool);
  while (open.size > 0) {
    let best: Work | null = null;
    let bestValue = -1;
    for (const w of open) {
      // Falls to half at the limit: large positions are harder to sell.
      const value = w.density * (1 - 0.5 * (w.qty / w.max));
      if (value > bestValue) {
        best = w;
        bestValue = value;
      }
    }
    const w = best!;
    let add = Math.min(w.max - w.qty, Math.max(1, Math.floor(step / w.item.buyPrice)));
    // Fees are included, so the last step may have to shrink to fit.
    while (add > 0 && cost(w, w.qty + add) - spent.get(w)! > left) add = Math.floor(add / 2);
    if (add === 0) {
      open.delete(w);
      continue;
    }
    w.qty += add;
    const total = cost(w, w.qty);
    left -= total - spent.get(w)!;
    spent.set(w, total);
    if (w.qty >= w.max) open.delete(w);
  }
}

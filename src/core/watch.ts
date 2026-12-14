import type { Analysis } from './analyze';

export interface WatchItem {
  typeId: number;
  name: string;
  targetBuy: number | null;
  targetSell: number | null;
  note: string;
  addedAt: number;
}

export interface WatchStatus {
  id: 'no-data' | 'buy-now' | 'buy-order' | 'sell' | 'opportunity' | 'wait';
  label: string;
  /** Sorting: the most useful first. */
  rank: number;
}

export function watchStatus(w: WatchItem, a: Analysis | null): WatchStatus {
  if (!a) return { id: 'no-data', label: 'Немає даних', rank: 5 };
  if (w.targetBuy !== null && a.bestSell !== null && a.bestSell <= w.targetBuy) return { id: 'buy-now', label: 'Продають за вашою ціною', rank: 0 };
  if (w.targetSell !== null && a.bestBuy !== null && a.bestBuy >= w.targetSell) return { id: 'sell', label: 'Купують за вашою ціною', rank: 1 };
  if (a.rec.worthwhile && !a.flags.some((f) => f.severity === 'danger')) return { id: 'opportunity', label: 'Є маржа після комісій', rank: 2 };
  if (w.targetBuy !== null && a.bestBuy !== null && a.bestBuy < w.targetBuy) return { id: 'buy-order', label: 'Ордер за ціллю буде першим', rank: 3 };
  return { id: 'wait', label: 'Чекати', rank: 4 };
}

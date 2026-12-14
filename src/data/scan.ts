import { emptyBook, OrderIndexer } from '../core/orderIndex';
import type { BookEntry, EsiOrder, Hub, TypeBook } from '../core/types';
import { EsiError, isAbort, type EsiClient } from './esi';

export interface Snapshot {
  stationId: number;
  books: TypeBook[];
  orders: number;
  pages: number;
  /** Pages that could not be loaded after all retries. */
  missingPages: number[];
  /** ESI refreshed its cache while the scan was running. */
  mixed: boolean;
  fetchedAt: number;
  /** Oldest page, so freshness is never overstated. */
  lastModified: number;
  expires: number;
}

export interface ScanProgress {
  done: number;
  total: number;
  orders: number;
}

export interface ScanOptions {
  signal?: AbortSignal | undefined;
  onProgress?: (p: ScanProgress) => void;
  now?: () => number;
}

/** Downloads every order page of the region and builds the station index. */
export async function scanRegion(esi: EsiClient, hub: Hub, opt: ScanOptions = {}): Promise<Snapshot> {
  const now = opt.now ?? Date.now;
  const indexer = new OrderIndexer(hub, now());
  const modified: number[] = [];
  const expires: number[] = [];
  const missing: number[] = [];

  const load = async (page: number) => {
    const r = await esi.get<EsiOrder[]>(`/markets/${hub.regionId}/orders?order_type=all&page=${page}`, { signal: opt.signal });
    if (!Array.isArray(r.data)) throw new EsiError('data');
    indexer.add(r.data);
    modified.push(r.lastModified);
    expires.push(r.expires);
    return r.pages;
  };

  const total = await load(1);
  let done = 1;
  opt.onProgress?.({ done, total, orders: indexer.count });

  await Promise.all(
    Array.from({ length: total - 1 }, async (_, i) => {
      const page = i + 2;
      try {
        await load(page);
      } catch (e) {
        if (isAbort(e)) throw e;
        // The book can shrink during a scan: a 404 on a late page means it no longer exists.
        if (!(e instanceof EsiError && e.kind === 'not-found')) missing.push(page);
      }
      done++;
      if (done % 8 === 0 || done === total) opt.onProgress?.({ done, total, orders: indexer.count });
    }),
  );

  return {
    stationId: hub.stationId,
    books: indexer.finish(),
    orders: indexer.count,
    pages: total,
    missingPages: missing.sort((a, b) => a - b),
    mixed: new Set(modified).size > 1,
    fetchedAt: now(),
    lastModified: Math.min(...modified),
    expires: Math.min(...expires),
  };
}

/** Orders of a single type, through the same index. */
export async function scanType(esi: EsiClient, hub: Hub, typeId: number, opt: ScanOptions = {}): Promise<BookEntry> {
  const now = opt.now ?? Date.now;
  const indexer = new OrderIndexer(hub, now());
  const page = (p: number) =>
    esi.get<EsiOrder[]>(`/markets/${hub.regionId}/orders?order_type=all&type_id=${typeId}&page=${p}`, { signal: opt.signal });
  const first = await page(1);
  const all = [first, ...(await Promise.all(Array.from({ length: first.pages - 1 }, (_, i) => page(i + 2))))];
  for (const r of all) {
    if (!Array.isArray(r.data)) throw new EsiError('data');
    indexer.add(r.data);
  }
  return {
    book: indexer.finish().find((b) => b.typeId === typeId) ?? emptyBook(typeId),
    fetchedAt: now(),
    lastModified: Math.min(...all.map((r) => r.lastModified)),
    expires: Math.min(...all.map((r) => r.expires)),
  };
}

// Public market data for the Neural Link server: the same ESI client and order index as the browser,
// with a small in-memory cache. Nothing here needs a login.

import { emptyBook } from '../src/core/orderIndex';
import type { BookEntry, HistoryDay, HistoryEntry, Hub, TypeBook } from '../src/core/types';
import { EsiError, type EsiClient } from '../src/data/esi';
import { scanRegion, scanType } from '../src/data/scan';
import { fetchAdjustedPrices, fetchCostIndices, fetchRoute, type AdjustedPrices, type CostIndices } from '../src/data/industry';

interface Cached<T> { value: T; until: number }

export class Market {
  private books = new Map<string, Cached<BookEntry>>();
  private histories = new Map<string, Cached<HistoryEntry>>();
  private regions = new Map<number, Cached<{ books: TypeBook[]; fetchedAt: number; lastModified: number; missing: number }>>();
  private pending = new Map<string, Promise<unknown>>();
  private adjustedCache: AdjustedPrices | null = null;
  private indicesCache: CostIndices | null = null;

  constructor(
    readonly esi: EsiClient,
    private now: () => number = Date.now,
  ) {}

  private once<T>(key: string, f: () => Promise<T>): Promise<T> {
    const p = this.pending.get(key) as Promise<T> | undefined;
    if (p) return p;
    const run = f().finally(() => this.pending.delete(key));
    this.pending.set(key, run);
    return run;
  }

  async book(hub: Hub, typeId: number): Promise<BookEntry> {
    const key = `${hub.stationId}:${typeId}`;
    const hit = this.books.get(key);
    if (hit && hit.until > this.now()) return hit.value;
    return this.once(`b${key}`, async () => {
      const b = await scanType(this.esi, hub, typeId, { now: this.now });
      this.books.set(key, { value: b, until: Math.max(b.expires, this.now() + 60_000) });
      return b;
    });
  }

  async history(regionId: number, typeId: number): Promise<HistoryEntry | null> {
    const key = `${regionId}:${typeId}`;
    const hit = this.histories.get(key);
    if (hit && hit.until > this.now()) return hit.value;
    return this.once(`h${key}`, async () => {
      try {
        const r = await this.esi.get<HistoryDay[]>(`/markets/${regionId}/history?type_id=${typeId}`);
        const h: HistoryEntry = { days: Array.isArray(r.data) ? r.data : [], fetchedAt: r.fetchedAt, lastModified: r.lastModified, expires: r.expires };
        this.histories.set(key, { value: h, until: Math.max(r.expires, this.now() + 3600_000) });
        return h;
      } catch (e) {
        if (e instanceof EsiError && e.kind === 'not-found') return null;
        throw e;
      }
    });
  }

  /** CCP adjusted prices, kept until ESI's expiry. */
  async adjusted(): Promise<AdjustedPrices> {
    if (this.adjustedCache && this.adjustedCache.expires > this.now()) return this.adjustedCache;
    return this.once('adjusted', async () => (this.adjustedCache = await fetchAdjustedPrices(this.esi)));
  }

  /** System cost indices, kept until ESI's expiry. */
  async indices(): Promise<CostIndices> {
    if (this.indicesCache && this.indicesCache.expires > this.now()) return this.indicesCache;
    return this.once('indices', async () => (this.indicesCache = await fetchCostIndices(this.esi)));
  }

  route(from: number, to: number, safer: boolean): Promise<number[]> {
    return this.once(`route${from}:${to}:${safer}`, () => fetchRoute(this.esi, from, to, safer ? 'Safer' : 'Shorter'));
  }

  /** Whole-region scan for discovery. About 400 requests: kept for ten minutes. */
  async region(hub: Hub) {
    const hit = this.regions.get(hub.stationId);
    if (hit && hit.until > this.now()) return hit.value;
    return this.once(`r${hub.stationId}`, async () => {
      const s = await scanRegion(this.esi, hub, { now: this.now });
      const value = { books: s.books, fetchedAt: s.fetchedAt, lastModified: s.lastModified, missing: s.missingPages.length };
      this.regions.set(hub.stationId, { value, until: this.now() + 10 * 60_000 });
      return value;
    });
  }

  /** Best buy and sell of many types at one hub, a few requests at a time. Unpriced types stay out. */
  async quotes(hub: Hub, ids: readonly number[], limit = 100): Promise<Map<number, BookEntry>> {
    const out = new Map<number, BookEntry>();
    await Promise.all(ids.slice(0, limit).map(async (id) => {
      try {
        out.set(id, await this.book(hub, id));
      } catch {
        out.set(id, { book: emptyBook(id), fetchedAt: 0, lastModified: 0, expires: 0 });
      }
    }));
    return out;
  }
}

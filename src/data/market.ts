import { emptyBook } from '../core/orderIndex';
import type { BookEntry, HistoryDay, HistoryEntry, Hub, TypeBook } from '../core/types';
import { cacheGet, cacheSet, type CacheRecord } from './db';
import { EsiError, isAbort, type EsiClient } from './esi';
import { scanType, type Snapshot } from './scan';

const snapKey = (stationId: number) => `snapshot:${stationId}`;
const bookKey = (stationId: number, typeId: number) => `book:${stationId}:${typeId}`;
const historyKey = (regionId: number, typeId: number) => `history:${regionId}:${typeId}`;

export interface Fetched<T> {
  entry: T;
  /** Set when fresh data could not be loaded and the older cached copy is returned. */
  staleReason?: string;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const toEntry = (r: CacheRecord<HistoryDay[]>): HistoryEntry => ({
  days: r.value,
  fetchedAt: r.fetchedAt,
  lastModified: r.lastModified,
  expires: r.expires,
});

/** Market data with an IndexedDB cache that follows the ESI expiry times. */
export class MarketData {
  private snapshots = new Map<number, Snapshot>();
  private snapIndex = new Map<number, Map<number, TypeBook>>();

  constructor(
    private esi: EsiClient,
    private now: () => number = Date.now,
  ) {}

  async loadSnapshot(stationId: number): Promise<Snapshot | null> {
    const hit = this.snapshots.get(stationId);
    if (hit) return hit;
    const rec = await cacheGet<Snapshot>(snapKey(stationId));
    if (rec) this.setSnapshot(rec.value);
    return rec?.value ?? null;
  }

  private setSnapshot(s: Snapshot) {
    this.snapshots.set(s.stationId, s);
    this.snapIndex.set(s.stationId, new Map(s.books.map((b) => [b.typeId, b])));
  }

  async saveSnapshot(s: Snapshot): Promise<void> {
    this.setSnapshot(s);
    const { fetchedAt, lastModified, expires } = s;
    await cacheSet({ key: snapKey(s.stationId), value: s, fetchedAt, lastModified, expires, etag: null });
  }

  /** Drops the in-memory copies after the cache was cleared. */
  forget(): void {
    this.snapshots.clear();
    this.snapIndex.clear();
  }

  private async fromSnapshot(stationId: number, typeId: number): Promise<BookEntry | null> {
    const snap = await this.loadSnapshot(stationId);
    if (!snap) return null;
    const found = this.snapIndex.get(stationId)?.get(typeId);
    const complete = snap.missingPages.length === 0;
    if (!found && !complete) return null;
    return {
      book: found ?? emptyBook(typeId),
      fetchedAt: snap.fetchedAt,
      lastModified: snap.lastModified,
      // A page that failed to load could hold orders of any type, so such a scan never replaces a direct request.
      expires: complete ? snap.expires : 0,
    };
  }

  /** Newest locally known book, from a full scan or from a single item request. */
  async cachedBook(hub: Hub, typeId: number): Promise<BookEntry | null> {
    const scan = await this.fromSnapshot(hub.stationId, typeId);
    const rec = await cacheGet<TypeBook>(bookKey(hub.stationId, typeId));
    if (!rec) return scan;
    const single = { book: rec.value, fetchedAt: rec.fetchedAt, lastModified: rec.lastModified, expires: rec.expires };
    return !scan || single.lastModified >= scan.lastModified ? single : scan;
  }

  async book(hub: Hub, typeId: number, signal?: AbortSignal): Promise<Fetched<BookEntry>> {
    const cached = await this.cachedBook(hub, typeId);
    if (cached && cached.expires > this.now()) return { entry: cached };
    try {
      const entry = await scanType(this.esi, hub, typeId, { signal, now: this.now });
      const { book, fetchedAt, lastModified, expires } = entry;
      await cacheSet({ key: bookKey(hub.stationId, typeId), value: book, fetchedAt, lastModified, expires, etag: null });
      return { entry };
    } catch (e) {
      if (isAbort(e) || !cached) throw e;
      return { entry: cached, staleReason: errorText(e) };
    }
  }

  async cachedHistory(regionId: number, typeId: number): Promise<HistoryEntry | null> {
    const rec = await cacheGet<HistoryDay[]>(historyKey(regionId, typeId));
    return rec ? toEntry(rec) : null;
  }

  async history(regionId: number, typeId: number, signal?: AbortSignal): Promise<Fetched<HistoryEntry>> {
    const key = historyKey(regionId, typeId);
    const rec = await cacheGet<HistoryDay[]>(key);
    if (rec && rec.expires > this.now()) return { entry: toEntry(rec) };
    try {
      const r = await this.esi.get<HistoryDay[]>(`/markets/${regionId}/history?type_id=${typeId}`, { signal, etag: rec?.etag });
      const days = r.data ?? rec?.value;
      if (!Array.isArray(days)) throw new EsiError('data');
      const fresh: CacheRecord<HistoryDay[]> = {
        key,
        // 90 day statistics need about three months, the rest of the year is not stored.
        value: days.slice(-120),
        fetchedAt: r.fetchedAt,
        lastModified: r.lastModified,
        expires: r.expires,
        etag: r.etag,
      };
      await cacheSet(fresh);
      return { entry: toEntry(fresh) };
    } catch (e) {
      if (isAbort(e) || !rec) throw e;
      return { entry: toEntry(rec), staleReason: errorText(e) };
    }
  }
}

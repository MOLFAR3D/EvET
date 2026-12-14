import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { STORAGE } from '../core/brand';

export interface CacheRecord<T = unknown> {
  key: string;
  value: T;
  fetchedAt: number;
  lastModified: number;
  expires: number;
  etag: string | null;
}

interface Schema extends DBSchema {
  /** Player data: basket, queue, journal, watchlist. */
  kv: { key: string; value: unknown };
  /** Market data. Safe to delete at any time. */
  cache: { key: string; value: CacheRecord; indexes: { fetchedAt: number } };
}

let db: Promise<IDBPDatabase<Schema>> | null = null;

export function database(): Promise<IDBPDatabase<Schema>> {
  db ??= openDB<Schema>(STORAGE.database, 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('cache', { keyPath: 'key' }).createIndex('fetchedAt', 'fetchedAt');
    },
  });
  return db;
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await (await database()).get('kv', key)) as T | undefined;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await (await database()).put('kv', value, key);
}

export async function cacheGet<T>(key: string): Promise<CacheRecord<T> | undefined> {
  return (await (await database()).get('cache', key)) as CacheRecord<T> | undefined;
}

export async function cacheSet<T>(record: CacheRecord<T>): Promise<void> {
  await (await database()).put('cache', record);
}

export async function cacheClear(): Promise<void> {
  await (await database()).clear('cache');
}

export async function cacheCount(): Promise<number> {
  return (await database()).count('cache');
}

/** Removes records older than the limit. */
export async function cachePrune(maxAgeMs: number, now = Date.now()): Promise<number> {
  const tx = (await database()).transaction('cache', 'readwrite');
  let removed = 0;
  for (let c = await tx.store.index('fetchedAt').openCursor(IDBKeyRange.upperBound(now - maxAgeMs)); c; c = await c.continue()) {
    await c.delete();
    removed++;
  }
  await tx.done;
  return removed;
}

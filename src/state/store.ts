import { useSyncExternalStore } from 'react';
import { STORAGE } from '../core/brand';
import { kvGet, kvSet } from '../data/db';

export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(f: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const v = typeof next === 'function' ? (next as (p: T) => T)(value) : next;
      if (Object.is(v, value)) return;
      value = v;
      listeners.forEach((f) => f());
    },
    subscribe(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}

/** Called when the browser refuses to save, so that the player is told about it. */
export const storageProblem = createStore<string | null>(null);
const fail = (e: unknown) => storageProblem.set(`Браузер не зміг зберегти дані: ${e instanceof Error ? e.message : String(e)}. Зробіть резервну копію.`);

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(STORAGE.channel);
const reloaders = new Map<string, () => void>();
channel?.addEventListener('message', (e: MessageEvent<string>) => reloaders.get(e.data)?.());

export interface PersistentStore<T> extends Store<T> {
  hydrate(): Promise<void>;
  /** Resolves when everything set so far is on disk. */
  flush(): Promise<void>;
}

/** Store saved in IndexedDB and kept equal between open tabs. */
export function persistentStore<T>(key: string, initial: T, read: (raw: unknown) => T): PersistentStore<T> {
  const store = createStore(initial);
  let ready = false;
  let writing: Promise<void> = Promise.resolve();
  const load = async () => {
    const raw = await kvGet(key);
    if (raw !== undefined) store.set(read(raw));
  };
  reloaders.set(key, () => void load());
  return {
    ...store,
    set(next) {
      const before = store.get();
      store.set(next);
      // Writing before the saved copy was read would erase it.
      if (!ready || Object.is(before, store.get())) return;
      const value = store.get();
      writing = writing.then(() => kvSet(key, value)).then(() => channel?.postMessage(key), fail);
    },
    async hydrate() {
      try {
        await load();
      } catch (e) {
        fail(e);
      }
      ready = true;
    },
    flush: () => writing,
  };
}

/** Store saved in LocalStorage. Reads synchronously, so the first frame is already correct. */
export function localStore<T>(key: string, read: (raw: unknown) => T): Store<T> {
  const parse = (text: string | null): T => {
    try {
      return read(text === null ? null : JSON.parse(text));
    } catch {
      return read(null);
    }
  };
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(key);
  } catch (e) {
    fail(e);
  }
  const store = createStore(parse(saved));
  if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key === key && store.set(parse(e.newValue)));
  return {
    ...store,
    set(next) {
      store.set(next);
      try {
        localStorage.setItem(key, JSON.stringify(store.get()));
      } catch (e) {
        fail(e);
      }
    },
  };
}

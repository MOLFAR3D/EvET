// Read-only client for ESI: public endpoints and, with a token, the character's own data.

import { BRAND } from '../core/brand';

export const ESI_BASE = 'https://esi.evetech.net';
export const COMPATIBILITY_DATE = '2026-11-19';
export const APP_AGENT = `Nexora/${BRAND.version}`;

export type EsiErrorKind = 'network' | 'not-found' | 'rate' | 'server' | 'client' | 'data' | 'auth';

const MESSAGES: Record<EsiErrorKind, string> = {
  network: 'ESI недоступний: немає мережі або запит заблоковано.',
  'not-found': 'ESI не має таких даних.',
  rate: 'Перевищено ліміт запитів ESI. Зачекайте хвилину й повторіть.',
  server: 'Сервер ESI відповів помилкою. Часто так буває під час щоденного перезапуску об 11:00 UTC.',
  client: 'ESI відхилив запит.',
  data: 'ESI повернув дані в неочікуваному форматі.',
  auth: 'ESI не прийняв вхід персонажа: дозвіл відкликано або його не надано.',
};

export class EsiError extends Error {
  constructor(
    public kind: EsiErrorKind,
    public status = 0,
    detail = '',
  ) {
    super(MESSAGES[kind] + (status ? ` (HTTP ${status}${detail ? `: ${detail}` : ''})` : ''));
    this.name = 'EsiError';
  }
}

export interface EsiResponse<T> {
  /** Null when the server confirmed the cached copy (304). */
  data: T | null;
  pages: number;
  fetchedAt: number;
  lastModified: number;
  expires: number;
  etag: string | null;
}

type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface EsiOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
  sleep?: Sleep;
  concurrency?: number;
  maxRetries?: number;
  /** History calls per minute. CCP allows 100 per IP and the game client shares that limit. */
  historyPerMinute?: number;
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal | undefined;
  etag?: string | null | undefined;
  /** SSO access token for character endpoints. Never stored by the client. */
  token?: string | undefined;
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';
const abortError = () => new DOMException('Aborted', 'AbortError');

export const sleepMs: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const stop = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

interface Shared {
  promise: Promise<EsiResponse<unknown>>;
  controller: AbortController;
  waiters: number;
}

export class EsiClient {
  private active = 0;
  private waiting: (() => void)[] = [];
  private inflight = new Map<string, Shared>();
  private pausedUntil = 0;
  private historyCalls: number[] = [];
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: Sleep;
  private readonly concurrency: number;
  private readonly maxRetries: number;
  historyPerMinute: number;
  requests = 0;

  constructor(o: EsiOptions = {}) {
    this.fetchFn = o.fetchFn ?? ((...a) => fetch(...a));
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? sleepMs;
    this.concurrency = o.concurrency ?? 10;
    this.maxRetries = o.maxRetries ?? 4;
    this.historyPerMinute = o.historyPerMinute ?? 60;
  }

  /** Equal simultaneous GET requests share one network call. */
  get<T>(path: string, opt: RequestOptions = {}): Promise<EsiResponse<T>> {
    if (opt.signal?.aborted) return Promise.reject(abortError());
    const key = `${path}|${opt.etag ?? ''}|${opt.token ?? ''}`;
    let found = this.inflight.get(key);
    if (!found || found.controller.signal.aborted) {
      const controller = new AbortController();
      const entry: Shared = { promise: this.run<unknown>(path, { ...opt, signal: controller.signal }), controller, waiters: 0 };
      found = entry;
      this.inflight.set(key, entry);
      const clear = () => {
        if (this.inflight.get(key) === entry) this.inflight.delete(key);
      };
      entry.promise.then(clear, clear);
    }
    const shared = found;
    shared.waiters++;
    return new Promise<EsiResponse<T>>((resolve, reject) => {
      const leave = () => {
        reject(abortError());
        if (--shared.waiters === 0) shared.controller.abort();
      };
      opt.signal?.addEventListener('abort', leave, { once: true });
      const done = () => opt.signal?.removeEventListener('abort', leave);
      shared.promise.then(
        (r) => {
          done();
          resolve(r as EsiResponse<T>);
        },
        (e) => {
          done();
          reject(e);
        },
      );
    });
  }

  post<T>(path: string, body: unknown, signal?: AbortSignal, token?: string): Promise<EsiResponse<T>> {
    return this.run<T>(path, { method: 'POST', body, signal, token });
  }

  private async acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw abortError();
    if (this.active < this.concurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal?.removeEventListener('abort', stop);
        resolve();
      };
      const stop = () => {
        this.waiting = this.waiting.filter((w) => w !== go);
        reject(abortError());
      };
      this.waiting.push(go);
      signal?.addEventListener('abort', stop, { once: true });
    });
  }

  private release() {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }

  /** Sliding one minute window for the history endpoint. */
  private async historySlot(signal?: AbortSignal) {
    for (;;) {
      const t = this.now();
      this.historyCalls = this.historyCalls.filter((x) => t - x < 60_000);
      if (this.historyCalls.length < this.historyPerMinute) {
        this.historyCalls.push(t);
        return;
      }
      await this.sleep(this.historyCalls[0]! + 60_000 - t + 50, signal);
    }
  }

  private async run<T>(path: string, opt: RequestOptions): Promise<EsiResponse<T>> {
    const isHistory = path.includes('/history');
    for (let attempt = 0; ; attempt++) {
      if (isHistory) await this.historySlot(opt.signal);
      await this.acquire(opt.signal);
      let failure: EsiError;
      let retryAfter = 0;
      try {
        const wait = this.pausedUntil - this.now();
        if (wait > 0) await this.sleep(wait, opt.signal);
        this.requests++;
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'X-Compatibility-Date': COMPATIBILITY_DATE,
          'X-User-Agent': APP_AGENT,
        };
        if (opt.etag) headers['If-None-Match'] = opt.etag;
        if (opt.token) headers.Authorization = `Bearer ${opt.token}`;
        if (opt.body !== undefined) headers['Content-Type'] = 'application/json';
        const init: RequestInit = { method: opt.method ?? 'GET', headers };
        if (opt.signal) init.signal = opt.signal;
        if (opt.body !== undefined) init.body = JSON.stringify(opt.body);
        const r = await this.fetchFn(ESI_BASE + path, init);
        if (r.ok || r.status === 304) return await this.read<T>(r);

        const detail = await r.json().then(
          (b: { error?: string } | null) => b?.error ?? '',
          () => '',
        );
        if (r.status === 404) throw new EsiError('not-found', 404, detail);
        if (r.status === 401 || r.status === 403) throw new EsiError('auth', r.status, detail);
        if (r.status === 429 || r.status === 420) {
          failure = new EsiError('rate', r.status, detail);
          retryAfter = (Number(r.headers.get('retry-after')) || Number(r.headers.get('x-esi-error-limit-reset')) || 10) * 1000;
          // Every request waits, otherwise the rest of the queue would only dig deeper.
          this.pausedUntil = Math.max(this.pausedUntil, this.now() + retryAfter);
        } else if (r.status >= 500) failure = new EsiError('server', r.status, detail);
        else throw new EsiError('client', r.status, detail);
      } catch (e) {
        if (isAbort(e) || (e instanceof EsiError && e.kind !== 'data')) throw e;
        failure = e instanceof EsiError ? e : new EsiError('network');
      } finally {
        this.release();
      }
      // Without a network long pauses only keep the player waiting for the same answer.
      if (attempt >= (failure.kind === 'network' ? Math.min(2, this.maxRetries) : this.maxRetries)) throw failure;
      await this.sleep(Math.max(retryAfter, 500 * 2 ** attempt * (0.75 + Math.random() / 2)), opt.signal);
    }
  }

  private async read<T>(r: Response): Promise<EsiResponse<T>> {
    let data: T | null = null;
    if (r.status !== 304) {
      try {
        data = (await r.json()) as T;
      } catch (e) {
        if (isAbort(e)) throw e;
        throw new EsiError('data', r.status);
      }
    }
    const t = this.now();
    const stamp = (h: string, fallback: number) => Date.parse(r.headers.get(h) ?? '') || fallback;
    return {
      data,
      pages: Number(r.headers.get('x-pages')) || 1,
      fetchedAt: t,
      lastModified: stamp('last-modified', t),
      expires: stamp('expires', t + 60_000),
      etag: r.headers.get('etag'),
    };
  }
}

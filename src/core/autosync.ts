// When the automatic character sync asks ESI again. Pure: time comes as a parameter.

/** Where a section keeps its time stamp in the character data, and how often it may be asked again. */
export interface SyncRule {
  field: string;
  /** Seconds between two requests: no shorter than the cache time ESI states for the route. */
  seconds: number;
}

/**
 * Sections whose data is older than their interval. A failed attempt counts as a request, so a section
 * that keeps failing is asked again only after its interval, not every minute.
 */
export function dueSections<S extends string>(
  rules: Record<S, SyncRule>,
  allowed: readonly S[],
  data: Record<string, unknown> | undefined,
  attempts: Partial<Record<S, number>>,
  now: number,
): S[] {
  return allowed.filter((s) => {
    const stamp = (data?.[rules[s].field] as { fetchedAt?: unknown } | undefined)?.fetchedAt;
    const last = Math.max(typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : 0, attempts[s] ?? 0);
    return now - last >= rules[s].seconds * 1000;
  });
}

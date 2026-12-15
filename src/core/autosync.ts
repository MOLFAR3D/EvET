// When the automatic character sync asks ESI again. Pure: time comes as a parameter.

/** Where a section keeps its time stamp in the character data, and how often it may be asked again. */
export interface SyncRule {
  field: string;
  /** Seconds between two requests: no shorter than the cache time ESI states for the route. */
  seconds: number;
}

/** A timer tick comes a little less than a full interval after the previous request was stamped. */
export const SYNC_SLACK_MS = 5_000;

/**
 * Sections whose data is older than their interval, less a few seconds of slack so that a one-minute section
 * is not skipped to the next tick. A failed attempt counts as a request, so a section that keeps failing is
 * asked again only after its interval, not every minute.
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
    return now - last >= rules[s].seconds * 1000 - SYNC_SLACK_MS;
  });
}

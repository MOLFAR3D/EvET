// Public industry data from ESI: CCP adjusted prices, system cost indices and routes.
// No caching here: the app keeps copies in IndexedDB, the MCP server in memory.
import type { DataStamp } from '../core/types';
import { EsiError, type EsiClient } from './esi';

export interface AdjustedPrices extends DataStamp {
  prices: Map<number, number>;
}

export type CostActivity = 'manufacturing' | 'researching_time_efficiency' | 'researching_material_efficiency' | 'copying' | 'invention' | 'reaction';
export interface CostIndices extends DataStamp {
  systems: Map<number, Partial<Record<CostActivity, number>>>;
}

const stamp = (r: { fetchedAt: number; lastModified: number; expires: number }): DataStamp => ({ fetchedAt: r.fetchedAt, lastModified: r.lastModified, expires: r.expires });
const fail = (what: string) => new EsiError('data', 0, what);

export async function fetchAdjustedPrices(esi: EsiClient, signal?: AbortSignal): Promise<AdjustedPrices> {
  const r = await esi.get<unknown>('/markets/prices', { signal });
  if (!Array.isArray(r.data)) throw fail('/markets/prices');
  const prices = new Map<number, number>();
  for (const row of r.data as { type_id?: unknown; adjusted_price?: unknown }[]) {
    if (Number.isSafeInteger(row.type_id) && typeof row.adjusted_price === 'number' && Number.isFinite(row.adjusted_price) && row.adjusted_price >= 0) {
      prices.set(row.type_id as number, row.adjusted_price);
    }
  }
  return { prices, ...stamp(r) };
}

export async function fetchCostIndices(esi: EsiClient, signal?: AbortSignal): Promise<CostIndices> {
  const r = await esi.get<unknown>('/industry/systems', { signal });
  if (!Array.isArray(r.data)) throw fail('/industry/systems');
  const systems = new Map<number, Partial<Record<CostActivity, number>>>();
  for (const row of r.data as { solar_system_id?: unknown; cost_indices?: unknown }[]) {
    if (!Number.isSafeInteger(row.solar_system_id) || !Array.isArray(row.cost_indices)) continue;
    const entry: Partial<Record<CostActivity, number>> = {};
    for (const c of row.cost_indices as { activity?: unknown; cost_index?: unknown }[]) {
      if (typeof c.activity === 'string' && typeof c.cost_index === 'number' && Number.isFinite(c.cost_index) && c.cost_index >= 0) entry[c.activity as CostActivity] = c.cost_index;
    }
    systems.set(row.solar_system_id as number, entry);
  }
  return { systems, ...stamp(r) };
}

export type RoutePreference = 'Shorter' | 'Safer' | 'LessSecure';

/** Systems of a route, origin and destination included. ESI computes it; nothing flies anywhere. */
export async function fetchRoute(esi: EsiClient, from: number, to: number, preference: RoutePreference, signal?: AbortSignal): Promise<number[]> {
  const r = await esi.post<{ route?: unknown }>(`/route/${from}/${to}`, { preference }, signal);
  const route = r.data?.route;
  if (!Array.isArray(route) || !route.every((x) => Number.isSafeInteger(x))) throw fail('/route');
  return route as number[];
}

/** Ship and pod kills of the last hour by system: a hint of activity, not a forecast. */
export async function fetchSystemKills(esi: EsiClient, signal?: AbortSignal): Promise<Map<number, { ships: number; pods: number; npcs: number }> & { stamp?: DataStamp }> {
  const r = await esi.get<unknown>('/universe/system_kills', { signal });
  if (!Array.isArray(r.data)) throw fail('/universe/system_kills');
  const out = new Map<number, { ships: number; pods: number; npcs: number }>() as Map<number, { ships: number; pods: number; npcs: number }> & { stamp?: DataStamp };
  for (const row of r.data as Record<string, unknown>[]) {
    const n = (k: string) => (Number.isSafeInteger(row[k]) ? (row[k] as number) : 0);
    if (Number.isSafeInteger(row.system_id)) out.set(row.system_id as number, { ships: n('ship_kills'), pods: n('pod_kills'), npcs: n('npc_kills') });
  }
  out.stamp = stamp(r);
  return out;
}

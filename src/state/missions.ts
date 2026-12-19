// Mission Intelligence state: the agent directory and mission database (loaded on demand), the
// player's mission journal, favourites and recently viewed missions, LP store offers.

import { readAgentData, type AgentData } from '../core/missions/agents';
import { readMissionData, type MissionData } from '../core/missions/data';
import { readImports, type ImportBatch } from '../core/missions/importer';
import { readRuns, type MissionRun } from '../core/missions/journal';
import { readOffers, type LpOffer } from '../core/missions/lp';
import { readCombat, type CombatData } from '../core/missions/prep';
import { esi } from './app';
import { createStore, localStore, persistentStore } from './store';

export const runsStore = persistentStore<MissionRun[]>('missions.runs', [], readRuns);
/** Corporation observations, one batch per import, kept apart from the mission database. */
export const importsStore = persistentStore<ImportBatch[]>('missions.imports', [], readImports);

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 120).slice(0, 200) : []);
export const favouriteMissions = localStore<string[]>('nexora.missions.favourites', ids);
export const recentMissions = localStore<string[]>('nexora.missions.recent', ids);
export function viewedMission(id: string): void {
  recentMissions.set((r) => [id, ...r.filter((x) => x !== id)].slice(0, 12));
}
export function toggleFavourite(id: string): void {
  favouriteMissions.set((f) => (f.includes(id) ? f.filter((x) => x !== id) : [id, ...f]));
}

function lazy<T>(file: string, read: (v: unknown) => T, what: string) {
  const store = createStore<T | null>(null);
  const error = createStore<string | null>(null);
  let loading: Promise<T> | null = null;
  const load = (): Promise<T> => {
    loading ??= (async () => {
      const r = await fetch(`${import.meta.env.BASE_URL}${file}`);
      if (!r.ok) throw new Error(`Не вдалося завантажити ${what} (HTTP ${r.status}).`);
      const d = read(await r.json());
      store.set(d);
      error.set(null);
      return d;
    })().catch((e: unknown) => {
      loading = null;
      error.set(e instanceof Error ? e.message : String(e));
      throw e;
    });
    return loading;
  };
  return { store, error, load };
}

/** About 300 KB compressed; loaded when the agents tab or a briefing needs it. */
export const agents = lazy<AgentData>('agents.json', readAgentData, 'довідник агентів');
export const missions = lazy<MissionData>('missions.json', readMissionData, 'базу місій');
export const combat = lazy<CombatData>('combat.json', readCombat, 'дані боєприпасів і дронів');

let hydrated: Promise<void> | null = null;
export const hydrateMissions = () => (hydrated ??= Promise.all([runsStore.hydrate(), importsStore.hydrate()]).then(() => undefined));

// ---------- LP store offers, per corporation, from public ESI

export interface OffersState { corporationId: number; offers: LpOffer[]; fetchedAt: number; expires: number }
export const offersStore = createStore<ReadonlyMap<number, OffersState>>(new Map());
export const offersError = createStore<string | null>(null);

export async function loadOffers(corporationId: number): Promise<OffersState> {
  const have = offersStore.get().get(corporationId);
  if (have && have.expires > Date.now()) return have;
  try {
    const r = await esi.get<unknown>(`/loyalty/stores/${corporationId}/offers`);
    const next: OffersState = { corporationId, offers: r.data === null && have ? have.offers : readOffers(r.data), fetchedAt: r.fetchedAt, expires: r.expires };
    offersStore.set((m) => new Map(m).set(corporationId, next));
    offersError.set(null);
    return next;
  } catch (e) {
    offersError.set(e instanceof Error ? e.message : String(e));
    throw e;
  }
}

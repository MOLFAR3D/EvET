// Static pilot data (skills, ships, fittable items) and the clone advisor settings the player enters.

import { readPlans, type PlanTarget } from '../core/clone';
import { readPilotData, type PilotData } from '../core/pilotData';
import { sde } from './app';
import { createStore, localStore } from './store';

export const pilotDataStore = createStore<PilotData | null>(null);
export const pilotDataError = createStore<string | null>(null);
let loading: Promise<PilotData> | null = null;

/** Loads public/capsuleer.json once. It is about 750 KB, so only the clone and fleet pages ask for it. */
export function loadPilotData(): Promise<PilotData> {
  if (!loading) {
    loading = (async () => {
      const r = await fetch(`${import.meta.env.BASE_URL}capsuleer.json`);
      if (!r.ok) throw new Error(`Не вдалося завантажити дані навичок і кораблів (HTTP ${r.status}).`);
      const d = readPilotData(await r.json());
      pilotDataStore.set(d);
      pilotDataError.set(null);
      return d;
    })().catch((e: unknown) => {
      loading = null;
      pilotDataError.set(e instanceof Error ? e.message : String(e));
      throw e;
    });
  }
  return loading;
}

/** Name of a ship, item or skill: the market list first, then the pilot data. */
export function pilotName(id: number): string {
  const d = pilotDataStore.get();
  return sde().types.get(id)?.name ?? d?.skills.get(id)?.name ?? d?.names.get(id) ?? `Type ${id}`;
}

export type CloneMode = 'capsuleer' | 'expert';
export interface SavedPlan { name: string; targets: PlanTarget[] }
export interface CloneSettings {
  /** End of Omega as the player entered it. ESI does not report it. */
  omegaUntil: number | null;
  mode: CloneMode;
  plans: SavedPlan[];
}

export const MAX_PLANS = 5;

export const cloneSettings = localStore<CloneSettings>('nexora.clone', (v) => {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const until = r.omegaUntil;
  return {
    omegaUntil: typeof until === 'number' && Number.isFinite(until) && until > 0 ? until : null,
    mode: r.mode === 'expert' ? 'expert' : 'capsuleer',
    plans: readPlans(r.plans),
  };
});

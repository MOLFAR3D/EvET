// Whether a character may take missions from an agent. Rules (CCP Support, "Standings"; "Alpha and
// Omega Clone"; read 2026-12-19):
// - Required standing by agent level: 1 none, 2 at least 1.00, 3 at least 3.00, 4 at least 5.00, 5 at least 7.00.
// - The standing used is the highest of the character's standings with the agent, its corporation and
//   its faction, as long as none of them is -2.00 or lower.
// - Alpha clones accept missions up to level 3.
// ESI reports standings without the skill bonuses (Connections, Diplomacy, Criminal Connections) applied,
// so the game may show a higher number; the check says so instead of guessing the bonus.

import type { CloneState } from '../capsuleer';
import type { AgentView } from './agents';

export const REQUIRED_STANDING: Record<number, number | null> = { 1: null, 2: 1, 3: 3, 4: 5, 5: 7 };
export const BLOCKING_STANDING = -2;
export const ALPHA_MAX_LEVEL = 3;
export const ACCESS_SOURCES = [
  { title: 'CCP Support: Standings', url: 'https://support.eveonline.com/hc/en-us/articles/203217152-Standings' },
  { title: 'CCP Support: Alpha and Omega Clone', url: 'https://support.eveonline.com/hc/en-us/articles/213020969-Alpha-and-Omega-Clone' },
] as const;

export type AccessStatus = 'open' | 'standing' | 'blocked' | 'clone' | 'unknown';
export const ACCESS_LABELS: Record<AccessStatus, string> = {
  open: 'Доступний',
  standing: 'Бракує репутації',
  blocked: 'Заблоковано репутацією',
  clone: 'Лише для Omega',
  unknown: 'Невідомо',
};

export interface Standing { fromId: number; fromType: string; standing: number }

export interface Access {
  status: AccessStatus;
  required: number | null;
  /** Highest of agent, corporation and faction standing; null when standings are unknown. */
  effective: number | null;
  from: 'agent' | 'corporation' | 'faction' | null;
  notes: string[];
}

/**
 * Access for one agent. `standings` null means the character did not share them (scope missing).
 * `clone` is what the player chose: ESI does not report the clone state.
 */
export function agentAccess(a: Pick<AgentView, 'id' | 'level' | 'corporationId' | 'factionId'>, standings: readonly Standing[] | null, clone: CloneState | null): Access {
  const required = REQUIRED_STANDING[a.level] ?? null;
  const notes: string[] = [];
  if (clone === 'alpha' && a.level > ALPHA_MAX_LEVEL) {
    return { status: 'clone', required, effective: null, from: null, notes: [`Alpha-клон бере місії лише до рівня ${ALPHA_MAX_LEVEL}. Стан клону ви вказали самі: ESI його не повідомляє.`] };
  }
  if (clone === null && a.level > ALPHA_MAX_LEVEL) notes.push('Стан клону не вказано: на Alpha цей рівень недоступний.');
  if (standings === null) {
    return { status: required === null ? 'open' : 'unknown', required, effective: null, from: null, notes: [...notes, 'Репутацію персонажа не отримано: увійдіть з дозволом «Репутація».'] };
  }
  const find = (id: number | null) => (id === null ? undefined : standings.find((s) => s.fromId === id));
  const parts = [
    ['agent', find(a.id)?.standing],
    ['corporation', find(a.corporationId)?.standing],
    ['faction', find(a.factionId)?.standing],
  ] as const;
  const known = parts.filter((p): p is readonly ['agent' | 'corporation' | 'faction', number] => typeof p[1] === 'number');
  const blocked = known.filter(([, v]) => v <= BLOCKING_STANDING);
  const best = known.length ? known.reduce((x, y) => (y[1] > x[1] ? y : x)) : null;
  const effective = best ? best[1] : 0;
  const from = best ? best[0] : null;
  notes.push('Репутація з ESI без бонусу навичок Connections і Diplomacy: у грі число може бути вищим.');
  if (blocked.length && required !== null) {
    const who = { agent: 'агентом', corporation: 'корпорацією', faction: 'фракцією' };
    return { status: 'blocked', required, effective, from, notes: [`Репутація з ${blocked.map(([k]) => who[k]).join(' і ')} −2 або нижче: цей агент не дасть місій.`, ...notes] };
  }
  if (required !== null && effective < required) return { status: 'standing', required, effective, from, notes };
  return { status: 'open', required, effective, from, notes };
}

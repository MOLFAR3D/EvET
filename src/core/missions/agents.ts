// The agent directory: who gives missions, where, at which level. Static facts come from CCP's SDE
// (public/agents.json, built by scripts/build-agents.mjs). Whether a character may use an agent is
// computed separately in access.ts, from the character's own standings.

import { words } from '../intel/common';

export interface AgentRow {
  id: number;
  name: string;
  corporationId: number;
  divisionId: number | null;
  level: number;
  typeId: number;
  locator: boolean;
  stationId: number | null;
  systemId: number | null;
}

export interface AgentData {
  build: string;
  builtAt: string;
  factions: ReadonlyMap<number, string>;
  corporations: ReadonlyMap<number, { name: string; factionId: number | null }>;
  divisions: ReadonlyMap<number, string>;
  agentTypes: ReadonlyMap<number, string>;
  regions: ReadonlyMap<number, string>;
  systems: ReadonlyMap<number, { name: string; security: number; regionId: number }>;
  stations: ReadonlyMap<number, { name: string; systemId: number }>;
  agents: AgentRow[];
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length < 200 ? v : null);
const pairs = <T>(v: unknown, f: (r: unknown[]) => [number, T] | null): Map<number, T> => {
  const m = new Map<number, T>();
  for (const r of arr(v)) {
    const p = Array.isArray(r) ? f(r) : null;
    if (p) m.set(p[0], p[1]);
  }
  return m;
};

/** Reads public/agents.json; a broken row is skipped, a broken file throws. */
export function readAgentData(v: unknown): AgentData {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (o.format !== 1) throw new Error('Невідомий формат довідника агентів');
  const src = (o.source ?? {}) as Record<string, unknown>;
  const named = (r: unknown[]): [number, string] | null => (int(r[0]) !== null && str(r[1]) ? [r[0] as number, r[1] as string] : null);
  const agents: AgentRow[] = [];
  for (const r of arr(o.agents)) {
    if (!Array.isArray(r)) continue;
    const [id, name, corp, div, level, type, loc, station, system] = r;
    if (int(id) === null || !str(name) || int(corp) === null || int(level) === null || int(type) === null) continue;
    agents.push({ id: id as number, name: name as string, corporationId: corp as number, divisionId: int(div), level: level as number, typeId: type as number, locator: loc === 1, stationId: int(station), systemId: int(system) });
  }
  return {
    build: str(src.build) ?? 'невідомо',
    builtAt: str(o.builtAt) ?? '',
    factions: pairs(o.factions, named),
    corporations: pairs(o.corporations, (r) => (int(r[0]) !== null && str(r[1]) ? [r[0] as number, { name: r[1] as string, factionId: int(r[2]) }] : null)),
    divisions: pairs(o.divisions, named),
    agentTypes: pairs(o.agentTypes, named),
    regions: pairs(o.regions, named),
    systems: pairs(o.systems, (r) => (int(r[0]) !== null && str(r[1]) && typeof r[2] === 'number' && int(r[3]) !== null ? [r[0] as number, { name: r[1] as string, security: r[2], regionId: r[3] as number }] : null)),
    stations: pairs(o.stations, (r) => (int(r[0]) !== null && str(r[1]) && int(r[2]) !== null ? [r[0] as number, { name: r[1] as string, systemId: r[2] as number }] : null)),
    agents,
  };
}

/**
 * Security as the game shows it: one decimal, and anything above 0.0 but below 0.05 shows as 0.1
 * (the game never shows 0.0 for a system that is not null security).
 */
export function displaySecurity(sec: number): number {
  if (sec > 0 && sec < 0.05) return 0.1;
  return Math.round(sec * 10) / 10;
}
export type SecBand = 'high' | 'low' | 'null';
export const secBand = (sec: number): SecBand => (displaySecurity(sec) >= 0.5 ? 'high' : displaySecurity(sec) > 0 ? 'low' : 'null');

/** Agent types players meet: the rest are internal ("NonAgent") or not mission givers. */
export const AGENT_TYPE_LABELS: Record<string, string> = {
  BasicAgent: 'Звичайний',
  ResearchAgent: 'Дослідження',
  StorylineMissionAgent: 'Сюжетний',
  GenericStorylineMissionAgent: 'Сюжетний',
  EventMissionAgent: 'Подія',
  FactionalWarfareAgent: 'Фракційна війна',
  EpicArcAgent: 'Епічна арка',
  CareerAgent: 'Кар\'єрний',
  CONCORDAgent: 'CONCORD',
  TutorialAgent: 'Навчальний',
  AuraAgent: 'Aura',
  HeraldryAgent: 'Геральдика',
  NonAgent: 'Не агент',
};
export const DIVISION_LABELS: Record<string, string> = {
  Security: 'Безпека',
  Distribution: 'Доставка',
  Mining: 'Видобуток',
  'R&D': 'Дослідження',
  Heraldry: 'Геральдика',
  'Industrialist - Entrepreneur': 'Кар\'єра: бізнес',
  Explorer: 'Кар\'єра: дослідження',
  'Industrialist - Producer': 'Кар\'єра: виробництво',
  Enforcer: 'Кар\'єра: військова',
  Soldier: 'Кар\'єра: військова (просунута)',
};

export interface AgentView extends AgentRow {
  corporation: string;
  factionId: number | null;
  faction: string | null;
  division: string | null;
  type: string;
  station: string | null;
  system: string | null;
  region: string | null;
  /** Unrounded, from the SDE. */
  security: number | null;
}

export function viewAgent(d: AgentData, a: AgentRow): AgentView {
  const corp = d.corporations.get(a.corporationId);
  const sys = a.systemId !== null ? d.systems.get(a.systemId) : undefined;
  const div = a.divisionId !== null ? d.divisions.get(a.divisionId) ?? null : null;
  const typeName = d.agentTypes.get(a.typeId) ?? '';
  return {
    ...a,
    corporation: corp?.name ?? `#${a.corporationId}`,
    factionId: corp?.factionId ?? null,
    faction: corp?.factionId ? d.factions.get(corp.factionId) ?? null : null,
    division: div ? DIVISION_LABELS[div] ?? div : null,
    type: AGENT_TYPE_LABELS[typeName] ?? typeName,
    station: a.stationId !== null ? d.stations.get(a.stationId)?.name ?? null : null,
    system: sys?.name ?? null,
    region: sys ? d.regions.get(sys.regionId) ?? null : null,
    security: sys?.security ?? null,
  };
}

export interface AgentFilter {
  query: string;
  level: number | null;
  /** Division name as in the SDE: 'Security', 'Distribution', 'Mining', 'R&D'. */
  division: string | null;
  factionId: number | null;
  sec: SecBand | null;
  /** Hide agents that do not give missions to players (internal, tutorial, CONCORD). */
  missionGiversOnly: boolean;
}
export const DEFAULT_AGENT_FILTER: AgentFilter = { query: '', level: null, division: null, factionId: null, sec: null, missionGiversOnly: true };
const NOT_GIVERS = new Set(['NonAgent', 'TutorialAgent', 'AuraAgent']);

/** Filters and sorts the directory: level, then security (higher first), then name. */
export function findAgents(d: AgentData, f: AgentFilter, limit = 200): { rows: AgentView[]; total: number } {
  const q = words(f.query);
  const out: AgentView[] = [];
  let total = 0;
  for (const a of d.agents) {
    if (f.level !== null && a.level !== f.level) continue;
    if (f.missionGiversOnly && NOT_GIVERS.has(d.agentTypes.get(a.typeId) ?? '')) continue;
    if (f.division !== null && (a.divisionId === null || d.divisions.get(a.divisionId) !== f.division)) continue;
    const v = viewAgent(d, a);
    if (f.factionId !== null && v.factionId !== f.factionId) continue;
    if (f.sec !== null && (v.security === null || secBand(v.security) !== f.sec)) continue;
    if (q.length) {
      const hay = ` ${words(`${v.name} ${v.corporation} ${v.faction ?? ''} ${v.system ?? ''} ${v.station ?? ''} ${v.region ?? ''}`).join(' ')}`;
      if (!q.every((w) => hay.includes(` ${w}`))) continue;
    }
    total++;
    out.push(v);
  }
  out.sort((x, y) => x.level - y.level || (y.security ?? -2) - (x.security ?? -2) || x.name.localeCompare(y.name));
  return { rows: out.slice(0, limit), total };
}

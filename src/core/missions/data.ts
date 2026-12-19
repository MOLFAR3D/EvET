// Reading the bundled mission database (public/missions.json) and searching it. The file is built by
// scripts/build-missions.mjs; every field is checked here again, nothing from the file is trusted.

import { words } from '../intel/common';
import {
  DAMAGE_TYPES, missionId, type DamageType, type Ewar, type Mission, type MissionCategory, type Pocket, type SourceRef, type Verification,
} from './model';

export interface MissionData {
  builtAt: string;
  /** Licence and attribution of every source, shown on the page and in exports. */
  sources: SourceRef[];
  missions: Mission[];
  byId: ReadonlyMap<string, Mission>;
}

const CATEGORIES = new Set<MissionCategory>(['security', 'distribution', 'mining', 'storyline', 'epic', 'cosmos', 'burner', 'career', 'other']);
const EWARS = new Set<Ewar>(['scram', 'disrupt', 'web', 'ecm', 'damp', 'paint', 'neut', 'tracking', 'guidance', 'other']);
const VERIFICATIONS = new Set<Verification>(['verified', 'sourced', 'conflict', 'unverified']);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max = 2000): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const strs = (v: unknown, max = 600): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter((x): x is string => x !== null).slice(0, 60) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e13 ? v : null);
const damage = (v: unknown): DamageType[] | null => {
  if (!Array.isArray(v)) return null;
  const d = v.filter((x): x is DamageType => DAMAGE_TYPES.includes(x as DamageType));
  return d.length ? [...new Set(d)] : null;
};

function readSource(v: unknown): SourceRef | null {
  const o = obj(v);
  const id = str(o.id, 80), title = str(o.title, 200), retrieved = str(o.retrieved, 30);
  if (!id || !title || !retrieved) return null;
  const kind = o.kind === 'canonical' || o.kind === 'community' || o.kind === 'corporation' || o.kind === 'player' ? o.kind : 'community';
  const url = str(o.url, 500);
  return { id, title, url: url && /^https:\/\//.test(url) ? url : null, retrieved, revision: str(o.revision, 60), license: str(o.license, 200), kind };
}

export function readMission(v: unknown): Mission | null {
  const o = obj(v);
  const name = str(o.name, 150);
  const category = CATEGORIES.has(o.category as MissionCategory) ? (o.category as MissionCategory) : null;
  const sources = Array.isArray(o.sources) ? o.sources.map(readSource).filter((s): s is SourceRef => s !== null) : [];
  if (!name || !category || !sources.length) return null;
  const level = typeof o.level === 'number' && Number.isInteger(o.level) && o.level >= 1 && o.level <= 5 ? o.level : null;
  const variant = str(o.variant, 80);
  const names: Record<string, string> = {};
  for (const [k, x] of Object.entries(obj(o.names))) if (/^[a-z]{2}$/.test(k) && str(x, 150)) names[k] = str(x, 150)!;
  const pockets = Array.isArray(o.pockets)
    ? o.pockets.map((p) => ({ title: str(obj(p).title, 150) ?? '', notes: strs(obj(p).notes) })).filter((p): p is Pocket => !!p.title || p.notes.length > 0)
    : null;
  const ref = obj(o.reference);
  return {
    id: str(o.id, 160) ?? missionId(name, level, variant), name, names, category, level, variant,
    type: str(o.type, 80),
    enemies: strs(o.enemies, 120),
    damageDealt: damage(o.damageDealt), damageToDeal: damage(o.damageToDeal),
    ewar: Array.isArray(o.ewar) ? [...new Set(o.ewar.filter((x): x is Ewar => EWARS.has(x as Ewar)))] : null,
    objective: str(o.objective), completion: str(o.completion),
    pockets: pockets?.length ? pockets : null,
    blitz: str(o.blitz), hazards: strs(o.hazards), restrictions: strs(o.restrictions), shipLimits: str(o.shipLimits, 400), shipSuggestion: str(o.shipSuggestion, 400),
    omegaOnly: typeof o.omegaOnly === 'boolean' ? o.omegaOnly : null,
    reference: { reward: num(ref.reward), bonus: num(ref.bonus), lp: num(ref.lp), bounties: num(ref.bounties) },
    sources,
    verification: VERIFICATIONS.has(o.verification as Verification) ? (o.verification as Verification) : 'unverified',
    limitations: strs(o.limitations),
    page: (() => {
      const p = obj(o.page);
      const title = str(p.title, 200), edited = str(p.edited, 40);
      return title && typeof p.revision === 'number' && edited ? { title, revision: p.revision, edited } : null;
    })(),
  };
}

/** Reads the database. Records with the same id keep the first; the rest are dropped, not merged. */
export function readMissionData(v: unknown): MissionData {
  const o = obj(v);
  if (o.format !== 1) throw new Error('Невідомий формат бази місій');
  const missions: Mission[] = [];
  const byId = new Map<string, Mission>();
  for (const x of Array.isArray(o.missions) ? o.missions : []) {
    const m = readMission(x);
    if (!m || byId.has(m.id)) continue;
    byId.set(m.id, m);
    missions.push(m);
  }
  return { builtAt: str(o.builtAt, 40) ?? '', sources: Array.isArray(o.sources) ? o.sources.map(readSource).filter((s): s is SourceRef => s !== null) : [], missions, byId };
}

// ---------- search

/** Edit distance with a cap, for typos in mission names. */
function distance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]!);
    }
    if (best > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** How well a query word fits a name word: 3 exact, 2 prefix, 1 typo, 0 none. */
function wordScore(q: string, w: string): number {
  if (q === w) return 3;
  if (w.startsWith(q)) return 2;
  if (q.length >= 4 && distance(q, w.slice(0, q.length + 1), q.length >= 7 ? 2 : 1) <= (q.length >= 7 ? 2 : 1)) return 1;
  return 0;
}

export interface MissionFilter {
  query: string;
  levels: number[];
  categories: MissionCategory[];
  /** Enemy faction words, e.g. "Angel", "Guristas". */
  enemy: string | null;
  /** 'alpha' keeps missions not known to be Omega-only. */
  clone: 'alpha' | 'omega' | null;
  ewar: 'warp' | null;
}
export const DEFAULT_MISSION_FILTER: MissionFilter = { query: '', levels: [], categories: [], enemy: null, clone: null, ewar: null };

/**
 * Search by English and localized names with prefix and typo tolerance. Every query word must match
 * some word of the name; better matches rank first, then level, then name.
 */
export function searchMissions(list: readonly Mission[], f: MissionFilter): Mission[] {
  const q = words(f.query);
  const scored: [Mission, number][] = [];
  for (const m of list) {
    if (f.levels.length && (m.level === null || !f.levels.includes(m.level))) continue;
    if (f.categories.length && !f.categories.includes(m.category)) continue;
    if (f.enemy && !m.enemies.some((e) => e.toLowerCase().includes(f.enemy!.toLowerCase()))) continue;
    if (f.clone === 'alpha' && m.omegaOnly === true) continue;
    if (f.ewar === 'warp' && !m.ewar?.some((e) => e === 'scram' || e === 'disrupt')) continue;
    let score = 0;
    if (q.length) {
      const names = [m.name, ...Object.values(m.names)].map((n) => words(n ?? ''));
      let best = 0;
      for (const nw of names) {
        let s = 0;
        for (const w of q) {
          const ws = Math.max(0, ...nw.map((x) => wordScore(w, x)));
          if (!ws) {
            s = 0;
            break;
          }
          s += ws;
        }
        best = Math.max(best, s);
      }
      if (!best) continue;
      score = best + (words(m.name).join(' ') === q.join(' ') ? 10 : 0);
    }
    scored.push([m, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || (a[0].level ?? 9) - (b[0].level ?? 9) || a[0].name.localeCompare(b[0].name) || (a[0].variant ?? '').localeCompare(b[0].variant ?? '')).map(([m]) => m);
}

/** Enemy factions present in the database, for the filter. */
export const enemyFactions = (list: readonly Mission[]): string[] => [...new Set(list.flatMap((m) => m.enemies))].sort();

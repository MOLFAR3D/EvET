// Clone Transition Advisor: what a character keeps, what goes inactive and what to train when an Omega
// clone lapses to Alpha. Alpha limits come from the SDE clone table (pilotData), never from the
// character's own active levels: those only serve as evidence of the state at the last sync.
// Skill points are never lost on the change; skills above the Alpha limit only stop working.

import type { CharAttributes, QueueRow, SkillRow } from './capsuleer';
import { plural } from './format';
import type { PilotData, Req, SkillInfo } from './pilotData';

export type SkillStatus = 'full' | 'partial' | 'omega' | 'unknown';

export const STATUS_LABELS: Record<SkillStatus, string> = {
  full: 'FULLY AVAILABLE',
  partial: 'PARTIALLY RESTRICTED',
  omega: 'OMEGA ONLY',
  unknown: 'UNKNOWN',
};
export const STATUS_HINTS: Record<SkillStatus, string> = {
  full: 'Діє повністю і на Alpha.',
  partial: 'На Alpha діє лише до межі Alpha, вищі рівні неактивні.',
  omega: 'На Alpha не діє зовсім.',
  unknown: 'Навички немає в статичних даних NEXORA.',
};

/** Skill points needed to reach a level: 250 × rank × √32^(level−1), rounded up as the game shows it. */
export function spForLevel(rank: number, level: number): number {
  if (level <= 0) return 0;
  return Math.ceil(250 * rank * Math.pow(32, (level - 1) / 2) - 1e-9);
}

/** Skill points per minute. Alpha clones train at half speed. */
export function spPerMinute(info: Pick<SkillInfo, 'primary' | 'secondary'>, a: CharAttributes, alpha: boolean): number | null {
  if (!info.primary || !info.secondary) return null;
  const rate = a[info.primary] + a[info.secondary] / 2;
  return alpha ? rate / 2 : rate;
}

export function skillStatus(trained: number, info: SkillInfo | undefined): SkillStatus {
  if (!info) return 'unknown';
  if (info.alphaMax === 0) return 'omega';
  return trained <= info.alphaMax ? 'full' : 'partial';
}

export interface SkillAnalysis {
  id: number;
  name: string;
  group: string;
  trained: number;
  /** Level that works now, as ESI reported at the last sync. */
  active: number;
  alphaMax: number | null;
  /** Level that would work on Alpha. Trained levels stay trained. */
  afterAlpha: number | null;
  lost: number | null;
  status: SkillStatus;
  sp: number;
  /** Skill points of this skill that still count on Alpha. */
  alphaSp: number | null;
  /** Owned ships and items that need a level above the Alpha limit of this skill. */
  affects: string[];
  /** Active level is below trained level: the character was on Alpha, or ESI lagged, at the last sync. */
  inactiveNow: boolean;
}

export interface CloneOverview {
  totalSp: number;
  unallocatedSp: number;
  alphaSp: number;
  inactiveOnAlphaSp: number;
  counts: Record<SkillStatus, number>;
  /** Skills whose active level was below trained level at the last sync. */
  inactiveNow: number;
  /** Every such skill sits exactly at its Alpha limit: the data looks like an Alpha clone. Evidence only. */
  looksAlpha: boolean;
  /** Alpha clones train for free only up to this many skill points (unallocated SP count too). */
  alphaFreeLimit: number;
}

export const ALPHA_FREE_TRAINING_SP = 5_000_000;

/** Owned things that need a skill above its Alpha limit, keyed by skill id. */
export type Dependents = Map<number, string[]>;

export function analyzeSkills(rows: readonly SkillRow[], d: PilotData, owned: Dependents = new Map()): SkillAnalysis[] {
  return rows.map((r): SkillAnalysis => {
    const info = d.skills.get(r.skillId);
    const status = skillStatus(r.level, info);
    const afterAlpha = info ? Math.min(r.level, info.alphaMax) : null;
    const alphaSp = info ? Math.min(r.sp, spForLevel(info.rank, info.alphaMax)) : null;
    return {
      id: r.skillId, name: info?.name ?? `Skill ${r.skillId}`, group: info?.group ?? '?', trained: r.level, active: r.active,
      alphaMax: info?.alphaMax ?? null, afterAlpha, lost: afterAlpha === null ? null : r.level - afterAlpha, status, sp: r.sp, alphaSp,
      affects: owned.get(r.skillId) ?? [], inactiveNow: r.active < r.level,
    };
  }).sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

export function cloneOverview(rows: readonly SkillAnalysis[], totalSp: number, unallocatedSp: number): CloneOverview {
  const counts: Record<SkillStatus, number> = { full: 0, partial: 0, omega: 0, unknown: 0 };
  let alphaSp = 0;
  for (const r of rows) {
    counts[r.status]++;
    alphaSp += r.alphaSp ?? 0;
  }
  const inactive = rows.filter((r) => r.inactiveNow);
  return {
    totalSp, unallocatedSp, alphaSp, inactiveOnAlphaSp: Math.max(0, totalSp - unallocatedSp - alphaSp), counts, inactiveNow: inactive.length,
    looksAlpha: inactive.length > 0 && inactive.every((r) => r.afterAlpha !== null && r.active === r.afterAlpha),
    alphaFreeLimit: ALPHA_FREE_TRAINING_SP,
  };
}

// ---------- skill queue

export type QueueVerdict = 'alpha' | 'above' | 'omega' | 'unknown';
export interface QueueAdvice {
  position: number;
  id: number;
  name: string;
  level: number;
  alphaMax: number | null;
  verdict: QueueVerdict;
  finish: number | null;
  /** Finishes after the Omega end date the player entered. */
  afterOmegaEnds: boolean;
}
export interface QueueReport {
  rows: QueueAdvice[];
  advice: string[];
  /** Alpha skills not yet at their Alpha limit, in the groups the queue trains. */
  alternatives: { id: number; name: string; group: string; trained: number; alphaMax: number }[];
}

export function analyzeQueue(queue: readonly QueueRow[], skills: readonly SkillRow[], d: PilotData, omegaUntil: number | null, now: number): QueueReport {
  const rows = queue.map((q): QueueAdvice => {
    const info = d.skills.get(q.skillId);
    const verdict: QueueVerdict = !info ? 'unknown' : info.alphaMax === 0 ? 'omega' : q.level <= info.alphaMax ? 'alpha' : 'above';
    return { position: q.position, id: q.skillId, name: info?.name ?? `Skill ${q.skillId}`, level: q.level, alphaMax: info?.alphaMax ?? null, verdict, finish: q.finish, afterOmegaEnds: omegaUntil !== null && q.finish !== null && q.finish > omegaUntil };
  });
  const advice: string[] = [];
  const omegaRows = rows.filter((r) => r.verdict === 'omega' || r.verdict === 'above');
  const alphaRows = rows.filter((r) => r.verdict === 'alpha');
  if (rows.length === 0) advice.push('Черга навчання порожня або не синхронізована.');
  if (omegaRows.length && omegaUntil === null) advice.push(`${omegaRows.length} з ${rows.length} ${plural(rows.length, 'рядка', 'рядків', 'рядків')} черги працюватимуть лише на Omega. Вкажіть дату кінця Omega, щоб побачити, що встигне довчитися.`);
  if (omegaUntil !== null) {
    const late = rows.filter((r) => r.afterOmegaEnds && r.verdict !== 'alpha');
    if (omegaUntil <= now) advice.push('Дата кінця Omega, яку ви вказали, уже минула. На Alpha черга стає на паузу, доки ви не зайдете в гру.');
    else if (late.length) advice.push(`${late.length} ${plural(late.length, 'Omega-рядок', 'Omega-рядки', 'Omega-рядків')} черги ${late.length === 1 ? 'закінчиться' : 'закінчаться'} вже після кінця Omega. На Alpha їх довчити не можна, а Alpha вчиться вдвічі повільніше.`);
    const firstAlpha = rows.findIndex((r) => r.verdict === 'alpha');
    const omegaBefore = rows.slice(0, Math.max(0, firstAlpha)).filter((r) => r.verdict !== 'alpha');
    if (firstAlpha > 0 && omegaBefore.length && rows.some((r) => r.afterOmegaEnds)) advice.push(`Перед першою Alpha-навичкою ${omegaBefore.length === 1 ? 'стоїть' : 'стоять'} ${omegaBefore.length} ${plural(omegaBefore.length, 'Omega-рядок', 'Omega-рядки', 'Omega-рядків')}. Якщо Omega не продовжите, вони не допоможуть після переходу, а Alpha-навички, поставлені раніше, лишаться корисними.`);
  }
  if (alphaRows.length && !omegaRows.length && rows.length) advice.push('Уся черга корисна й на Alpha.');
  const trained = new Map(skills.map((s) => [s.skillId, s.level]));
  const groups = new Set(omegaRows.map((r) => d.skills.get(r.id)?.group).filter((g): g is string => !!g));
  const alternatives = [...d.skills.values()]
    .filter((s) => groups.has(s.group) && s.alphaMax > 0 && (trained.get(s.id) ?? 0) < s.alphaMax)
    .map((s) => ({ id: s.id, name: s.name, group: s.group, trained: trained.get(s.id) ?? 0, alphaMax: s.alphaMax }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  return { rows, advice, alternatives };
}

// ---------- unallocated SP planner

export type PlanTarget = { kind: 'skill'; id: number; level: number } | { kind: 'type'; id: number };

export interface PlanStep {
  id: number;
  name: string;
  from: number;
  to: number;
  sp: number;
  alphaOk: boolean;
  /** Minutes at the character's attributes. Null without attributes. */
  minutesOmega: number | null;
  minutesAlpha: number | null;
}
export interface PlanResult {
  steps: PlanStep[];
  totalSp: number;
  remainingUnallocated: number;
  alphaOk: boolean;
  /** Targets that need an Omega-only skill or a level above the Alpha limit. */
  omegaOnly: string[];
  /** Targets NEXORA could not resolve. */
  unknown: string[];
  unlocks: string[];
  minutesOmega: number | null;
  minutesAlpha: number | null;
}

/** Required skill levels of a skill or a type, with prerequisites, prerequisites first. Cycles are cut. */
export function requiredLevels(targets: readonly PlanTarget[], d: PilotData): { levels: Map<number, number>; order: number[]; unknown: number[] } {
  const levels = new Map<number, number>();
  const order: number[] = [];
  const unknown: number[] = [];
  const visiting = new Set<number>();
  const need = (id: number, level: number, depth: number) => {
    const info = d.skills.get(id);
    if (!info) {
      unknown.push(id);
      return;
    }
    if (visiting.has(id) || depth > 30) return;
    visiting.add(id);
    for (const [r, l] of info.reqs) need(r, l, depth + 1);
    visiting.delete(id);
    if (!levels.has(id)) order.push(id);
    levels.set(id, Math.max(levels.get(id) ?? 0, level));
  };
  for (const t of targets) {
    if (t.kind === 'skill') need(t.id, t.level, 0);
    else {
      const reqs: Req[] | undefined = d.ships.get(t.id)?.reqs ?? d.items.get(t.id)?.reqs;
      if (!reqs) unknown.push(t.id);
      else for (const [r, l] of reqs) need(r, l, 0);
    }
  }
  return { levels, order, unknown };
}

export function planSp(targets: readonly PlanTarget[], skills: readonly SkillRow[], unallocated: number, d: PilotData, attrs: CharAttributes | null, nameOf: (id: number) => string): PlanResult {
  const have = new Map(skills.map((s) => [s.skillId, s]));
  const { levels, order, unknown } = requiredLevels(targets, d);
  const steps: PlanStep[] = [];
  for (const id of order) {
    const info = d.skills.get(id)!;
    const to = levels.get(id)!;
    const cur = have.get(id);
    const from = cur?.level ?? 0;
    if (from >= to) continue;
    const sp = Math.max(0, spForLevel(info.rank, to) - Math.max(cur?.sp ?? 0, spForLevel(info.rank, from)));
    const omegaRate = attrs ? spPerMinute(info, attrs, false) : null;
    const alphaRate = attrs ? spPerMinute(info, attrs, true) : null;
    const alphaOk = to <= info.alphaMax;
    steps.push({ id, name: info.name, from, to, sp, alphaOk, minutesOmega: omegaRate ? sp / omegaRate : null, minutesAlpha: alphaOk && alphaRate ? sp / alphaRate : null });
  }
  const totalSp = steps.reduce((a, s) => a + s.sp, 0);
  const label = (t: PlanTarget) => (t.kind === 'skill' ? `${d.skills.get(t.id)?.name ?? `Skill ${t.id}`} ${t.level}` : nameOf(t.id));
  const omegaOnly = targets.filter((t) => {
    const r = requiredLevels([t], d);
    return [...r.levels].some(([id, l]) => l > (d.skills.get(id)?.alphaMax ?? 0));
  }).map(label);
  const unlocks = targets.filter((t) => t.kind === 'type').map(label);
  const sum = (k: 'minutesOmega' | 'minutesAlpha') => (steps.every((s) => s[k] !== null) ? steps.reduce((a, s) => a + (s[k] ?? 0), 0) : null);
  return {
    steps, totalSp, remainingUnallocated: unallocated - totalSp, alphaOk: steps.every((s) => s.alphaOk) && omegaOnly.length === 0,
    omegaOnly, unknown: [...new Set(unknown)].map((id) => nameOf(id)), unlocks, minutesOmega: sum('minutesOmega'), minutesAlpha: steps.every((s) => s.alphaOk) ? sum('minutesAlpha') : null,
  };
}

/** Starting points for SP plans. These are NEXORA suggestions by English name, not game data: edit them freely. */
export const PLAN_PRESETS: Record<string, { label: string; skills: [string, number][]; types: string[] }> = {
  exploration: { label: 'Дослідження космосу', skills: [['Astrometrics', 3], ['Archaeology', 3], ['Hacking', 3]], types: ['Heron', 'Relic Analyzer I', 'Data Analyzer I', 'Core Probe Launcher I'] },
  combat: { label: 'Бій', skills: [['Gunnery', 4], ['Motion Prediction', 3], ['Rapid Firing', 3], ['Sharpshooter', 3], ['Missile Launcher Operation', 3]], types: [] },
  drones: { label: 'Дрони', skills: [['Drones', 4], ['Light Drone Operation', 4], ['Drone Interfacing', 3], ['Drone Avionics', 3]], types: ['Hobgoblin I'] },
  mining: { label: 'Видобуток руди', skills: [['Mining', 4], ['Astrogeology', 3], ['Mining Frigate', 3]], types: ['Venture', 'Miner I'] },
  gas: { label: 'Видобуток газу', skills: [['Gas Cloud Harvesting', 3], ['Mining Frigate', 3]], types: ['Venture', 'Gas Cloud Scoop I'] },
  trading: { label: 'Торгівля', skills: [['Trade', 4], ['Retail', 3], ['Accounting', 4], ['Broker Relations', 4], ['Marketing', 3]], types: [] },
  manufacturing: { label: 'Виробництво', skills: [['Industry', 5], ['Mass Production', 3], ['Science', 3]], types: [] },
  survivability: { label: 'Живучість корабля', skills: [['Mechanics', 4], ['Hull Upgrades', 4], ['Shield Management', 3], ['Shield Operation', 3]], types: [] },
  navigation: { label: 'Навігація', skills: [['Navigation', 4], ['Evasive Maneuvering', 3], ['Warp Drive Operation', 4], ['Afterburner', 3], ['Acceleration Control', 3]], types: [] },
};

/** Turns a preset into targets. Names NEXORA cannot find are returned, never guessed. */
export function presetTargets(key: string, d: PilotData, findType: (name: string) => number | null): { targets: PlanTarget[]; missing: string[] } {
  const p = PLAN_PRESETS[key];
  if (!p) return { targets: [], missing: [] };
  const byName = new Map([...d.skills.values()].map((s) => [s.name.toLowerCase(), s.id]));
  const targets: PlanTarget[] = [];
  const missing: string[] = [];
  for (const [n, level] of p.skills) {
    const id = byName.get(n.toLowerCase());
    if (id) targets.push({ kind: 'skill', id, level });
    else missing.push(n);
  }
  for (const n of p.types) {
    const id = findType(n);
    if (id && (d.ships.has(id) || d.items.has(id))) targets.push({ kind: 'type', id });
    else missing.push(n);
  }
  return { targets, missing };
}

/** Reads saved plans. */
export function readPlans(v: unknown): { name: string; targets: PlanTarget[] }[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 5).flatMap((p) => {
    if (!p || typeof p !== 'object') return [];
    const r = p as Record<string, unknown>;
    const targets = (Array.isArray(r.targets) ? r.targets : []).flatMap((t): PlanTarget[] => {
      if (!t || typeof t !== 'object') return [];
      const x = t as Record<string, unknown>;
      if (!Number.isSafeInteger(x.id) || (x.id as number) <= 0) return [];
      if (x.kind === 'skill' && Number.isInteger(x.level) && (x.level as number) >= 1 && (x.level as number) <= 5) return [{ kind: 'skill', id: x.id as number, level: x.level as number }];
      if (x.kind === 'type') return [{ kind: 'type', id: x.id as number }];
      return [];
    }).slice(0, 60);
    return [{ name: typeof r.name === 'string' && r.name ? r.name.slice(0, 60) : 'План', targets }];
  });
}

// Static data for the clone advisor and the fleet: skills with ranks, attributes, prerequisites and
// Alpha limits, and the fitting data of ships and fittable items. Built from the SDE by
// scripts/build-capsuleer.mjs; nothing here is typed by hand.

export type Attribute = 'charisma' | 'intelligence' | 'memory' | 'perception' | 'willpower';
export type Slot = 'hi' | 'med' | 'lo' | 'rig' | 'sub';
export type Req = [skillId: number, level: number];

export interface SkillInfo {
  id: number;
  name: string;
  ru: string | null;
  group: string;
  rank: number;
  primary: Attribute | null;
  secondary: Attribute | null;
  /** Highest level an Alpha clone may use. 0 means Omega only. */
  alphaMax: number;
  reqs: Req[];
}

export interface ShipInfo {
  id: number;
  group: number;
  hi: number;
  med: number;
  lo: number;
  rig: number;
  turrets: number;
  launchers: number;
  cpu: number;
  power: number;
  calibration: number;
  rigSize: number;
  droneBay: number;
  droneBandwidth: number;
  subsystems: number;
  reqs: Req[];
}

/** SDE category ids used below. */
export const CAT = { ship: 6, module: 7, charge: 8, skill: 16, drone: 18, implant: 20, subsystem: 32, fighter: 87 } as const;

export interface ItemInfo {
  id: number;
  category: number;
  group: number;
  slot: Slot | null;
  hardpoint: 'turret' | 'launcher' | null;
  cpu: number;
  power: number;
  calibration: number;
  rigSize: number;
  metaGroup: number;
  metaLevel: number;
  maxGroupFitted: number;
  canFitGroups: number[];
  canFitTypes: number[];
  bandwidth: number;
  reqs: Req[];
}

/** A dogma modifier that changes CPU, powergrid or calibration. See scripts/build-capsuleer.mjs. */
export interface FitMod {
  /** 'ship' changes the ship's output, 'module' the cost of fitted modules that match the filter. */
  target: 'ship' | 'module';
  filter: 'none' | 'skill' | 'group';
  filterId: number;
  attr: 'cpu' | 'power' | 'cpuOutput' | 'powerOutput' | 'calibration';
  /** Dogma operation: 2 add, 4 multiply, 6 percent. */
  op: 2 | 4 | 6;
  value: number;
  /** Skills: the value counts once per trained level. */
  perLevel: boolean;
}

export interface PilotData {
  builtAt: string;
  source: string;
  sdeBuild: string;
  alphaSource: string;
  skills: Map<number, SkillInfo>;
  ships: Map<number, ShipInfo>;
  items: Map<number, ItemInfo>;
  /** Fitting modifiers of skills, implants, fittable items and hull role bonuses. */
  fitMods: Map<number, FitMod[]>;
  /** Hulls with fitting bonuses that scale with a ship skill; NEXORA does not count those. */
  hullPerLevel: Set<number>;
  /** Names of fittable types the market list does not carry. */
  names: Map<number, string>;
  groups: Map<number, { name: string; category: number }>;
  categories: Map<number, string>;
  typeGroup: Map<number, number>;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const reqList = (v: unknown): Req[] => (Array.isArray(v) ? v.filter((x): x is Req => Array.isArray(x) && isId(x[0]) && isNum(x[1]) && x[1] >= 0 && x[1] <= 5) : []);
const ATTRS: readonly string[] = ['charisma', 'intelligence', 'memory', 'perception', 'willpower'];
const attr = (v: unknown) => (typeof v === 'string' && ATTRS.includes(v) ? (v as Attribute) : null);
const SLOTS: readonly string[] = ['hi', 'med', 'lo', 'rig', 'sub'];

/** Reads public/capsuleer.json. Broken rows are dropped; a file without skills is refused. */
export function readPilotData(raw: unknown): PilotData {
  if (!raw || typeof raw !== 'object') throw new Error('Дані пілота пошкоджені.');
  const r = raw as Record<string, unknown>;
  const rows = (k: string) => (Array.isArray(r[k]) ? (r[k] as unknown[]).filter(Array.isArray) as unknown[][] : []);
  const skills = new Map<number, SkillInfo>();
  for (const s of rows('skills')) {
    const [id, name, ru, group, rank, primary, secondary, alphaMax, reqs] = s;
    if (!isId(id) || typeof name !== 'string' || !isNum(rank) || rank <= 0 || !isNum(alphaMax)) continue;
    skills.set(id, { id, name, ru: typeof ru === 'string' ? ru : null, group: typeof group === 'string' ? group : '', rank, primary: attr(primary), secondary: attr(secondary), alphaMax: Math.max(0, Math.min(5, alphaMax)), reqs: reqList(reqs) });
  }
  if (skills.size < 100) throw new Error('У даних пілота немає навичок.');
  const ships = new Map<number, ShipInfo>();
  for (const s of rows('ships')) {
    const [id, group, hi, med, lo, rig, turrets, launchers, cpu, power, calibration, rigSize, droneBay, droneBandwidth, subsystems, reqs] = s;
    if (!isId(id) || !isId(group)) continue;
    const n = (v: unknown) => (isNum(v) ? v : 0);
    ships.set(id, { id, group, hi: n(hi), med: n(med), lo: n(lo), rig: n(rig), turrets: n(turrets), launchers: n(launchers), cpu: n(cpu), power: n(power), calibration: n(calibration), rigSize: n(rigSize), droneBay: n(droneBay), droneBandwidth: n(droneBandwidth), subsystems: n(subsystems), reqs: reqList(reqs) });
  }
  const items = new Map<number, ItemInfo>();
  for (const s of rows('items')) {
    const [id, category, group, slot, hard, cpu, power, calibration, rigSize, metaGroup, metaLevel, maxGroupFitted, canGroup, canType, bandwidth, reqs] = s;
    if (!isId(id) || !isId(category) || !isId(group)) continue;
    const n = (v: unknown) => (isNum(v) ? v : 0);
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter(isId) : []);
    items.set(id, {
      id, category, group, slot: typeof slot === 'string' && SLOTS.includes(slot) ? (slot as Slot) : null, hardpoint: hard === 't' ? 'turret' : hard === 'l' ? 'launcher' : null,
      cpu: n(cpu), power: n(power), calibration: n(calibration), rigSize: n(rigSize), metaGroup: n(metaGroup), metaLevel: n(metaLevel), maxGroupFitted: n(maxGroupFitted),
      canFitGroups: ids(canGroup), canFitTypes: ids(canType), bandwidth: n(bandwidth), reqs: reqList(reqs),
    });
  }
  const fitMods = new Map<number, FitMod[]>();
  const ATTR_OK: readonly string[] = ['cpu', 'power', 'cpuOutput', 'powerOutput', 'calibration'];
  for (const [id, list] of rows('fitMods')) {
    if (!isId(id) || !Array.isArray(list)) continue;
    const mods = list.flatMap((m): FitMod[] => {
      if (!Array.isArray(m)) return [];
      const [target, filter, filterId, attr, op, value, perLevel] = m;
      if ((target !== 'ship' && target !== 'module') || (filter !== 'none' && filter !== 'skill' && filter !== 'group') || typeof attr !== 'string' || !ATTR_OK.includes(attr)) return [];
      if ((op !== 2 && op !== 4 && op !== 6) || !isNum(value) || !isNum(filterId)) return [];
      return [{ target, filter, filterId, attr: attr as FitMod['attr'], op, value, perLevel: perLevel === 1 }];
    });
    if (mods.length) fitMods.set(id, mods);
  }
  const hullPerLevel = new Set(Array.isArray(r.hullPerLevel) ? r.hullPerLevel.filter(isId) : []);
  const names = new Map<number, string>();
  for (const [id, name] of rows('names')) if (isId(id) && typeof name === 'string') names.set(id, name);
  const groups = new Map<number, { name: string; category: number }>();
  for (const [id, name, category] of rows('groups')) if (isId(id) && typeof name === 'string' && isNum(category)) groups.set(id, { name, category });
  const categories = new Map<number, string>();
  for (const [id, name] of rows('categories')) if (isNum(id) && typeof name === 'string') categories.set(id, name);
  const typeGroup = new Map<number, number>();
  const flat = Array.isArray(r.typeGroups) ? r.typeGroups : [];
  for (let i = 0; i + 1 < flat.length; i += 2) if (isId(flat[i]) && isId(flat[i + 1])) typeGroup.set(flat[i] as number, flat[i + 1] as number);
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).slice(0, 200) : '?');
  return { builtAt: str('builtAt'), source: str('source'), sdeBuild: str('sdeBuild'), alphaSource: str('alphaSource'), skills, ships, items, fitMods, hullPerLevel, names, groups, categories, typeGroup };
}

/** Category id of a type, if the static data knows it. */
export function categoryOf(d: PilotData, typeId: number): number | null {
  const g = d.typeGroup.get(typeId);
  return g === undefined ? null : d.groups.get(g)?.category ?? null;
}

/** Inventory category and group of an item (for the financial engine), null when unknown or without data. */
export const itemClassOf = (d: PilotData | null) => (typeId: number): { group: string; category: string } | null => {
  if (!d) return null;
  const g = d.typeGroup.get(typeId);
  const group = g === undefined ? undefined : d.groups.get(g);
  return group ? { group: group.name, category: d.categories.get(group.category) ?? '' } : null;
};

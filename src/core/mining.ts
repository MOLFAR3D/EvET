import gen from './intel/sde.gen.json';

// Everything here comes from CCP's static data export (scripts/build-intel.mjs). Where an ore can be
// met is not in the SDE and is not stated here.

export type OreKind = 'classic' | 'mercoxit' | 'pochven' | 'border' | 'equinox' | 'special' | 'ice' | 'moon4' | 'moon8' | 'moon16' | 'moon32' | 'moon64';
export type GasKind = 'mykoserocin' | 'cytoserocin' | 'fullerite';

export interface Resource<K extends string> {
  id: number;
  name: string;
  /** m³ of one unit. */
  volume: number;
  /** Compressed form, if CCP publishes one. Compression keeps the number of units. */
  compressedId: number | null;
  compressedVolume: number | null;
  kind: K;
  family: string;
}

type Row = [number, string, number, number | null, number | null, string, string?];
const resource = <K extends string>(r: Row, family?: string): Resource<K> => ({
  id: r[0], name: r[1], volume: r[2], compressedId: r[3], compressedVolume: r[4], kind: r[5] as K, family: r[6] ?? family ?? r[1],
});

export const ORES: Resource<OreKind>[] = (gen.ores as Row[]).map((r) => resource<OreKind>(r));
export const GASES: Resource<GasKind>[] = (gen.gases as Row[]).map((r) => resource<GasKind>(r, r[5][0]!.toUpperCase() + r[5].slice(1)));

export const ORE_KIND_LABELS: Record<OreKind, string> = {
  classic: 'Звичайна руда', mercoxit: 'Mercoxit', pochven: 'Bezdnacine, Rakovene, Talassonite', border: 'Mordunium, Ytirium, Eifyrium, Ducinium',
  equinox: 'Kylixium, Griemeer, Nocxite, Hezorime, Ueganite', special: 'Рідкісна: Mutanite, Prismaticite та інші', ice: 'Лід',
  moon4: 'Місячна R4', moon8: 'Місячна R8', moon16: 'Місячна R16', moon32: 'Місячна R32', moon64: 'Місячна R64',
};
export const ORE_KINDS = Object.keys(ORE_KIND_LABELS) as OreKind[];
export const GAS_KIND_LABELS: Record<GasKind, string> = { mykoserocin: 'Mykoserocin', cytoserocin: 'Cytoserocin', fullerite: 'Fullerite' };
export const GAS_KINDS = Object.keys(GAS_KIND_LABELS) as GasKind[];

/** Every type the price loader needs for a list: the resource and its compressed form. */
export const priceIds = (list: readonly Resource<string>[]): number[] => [...new Set(list.flatMap((r) => (r.compressedId ? [r.id, r.compressedId] : [r.id])))];

// ---------- yield

export interface MiningShip {
  id: number;
  name: string;
  /** Ore hold, m³, before skills. */
  hold: number;
  turrets: number;
  highSlots: number;
  /** Percent, role bonus to ore yield. */
  oreRole: number;
  /** Percent per skill level. */
  oreSkills: [skill: string, percent: number][];
  holdSkills: [skill: string, percent: number][];
  required: [skill: string, level: number][];
}

export interface MiningModule {
  id: number;
  name: string;
  /** m³ per cycle. */
  amount: number;
  /** Seconds. */
  cycle: number;
  /** Percent chance that a cycle also destroys extra ore in the asteroid. It does not lower the player's own yield. */
  residueChance: number;
  residueMultiplier: number;
  critChance: number;
  critBonus: number;
  required: [skill: string, level: number][];
}

export interface MiningUpgrade {
  id: number;
  name: string;
  /** Percent to mining laser yield. */
  bonus: number;
}

export const MINING_SHIPS = gen.ships as unknown as MiningShip[];
export const ORE_MODULES = [...gen.modules.laser, ...gen.modules.strip] as unknown as MiningModule[];
export const MINING_UPGRADES = gen.upgrades as MiningUpgrade[];
/** Highest level an Alpha clone can train, lowest over the four races. */
export const ALPHA_LIMITS = gen.alpha as Record<string, number>;

/** Skills with a flat 5% ore yield per level for every ship. */
export const YIELD_SKILLS = ['Mining', 'Astrogeology'] as const;
const SKILL_PERCENT = 5;

export interface YieldInput {
  ship: MiningShip;
  module: MiningModule;
  count: number;
  /** Ids of fitted mining laser upgrades. */
  upgrades: number[];
  /** Trained level of each skill, 0 when untrained. */
  skills: Record<string, number>;
}

export interface YieldResult {
  /** m³ of one module in one cycle, with ship, skills and upgrades. */
  perCycle: number;
  /** m³ per hour of all modules, with the average gain of critical cycles. */
  perHour: number;
  /** Minutes to fill the ore hold before hold skills. Null when nothing is mined. */
  fillMinutes: number | null;
  hold: number;
  /** Skills the ship and module need that are below the required level. */
  missing: [skill: string, level: number][];
}

const level = (skills: Record<string, number>, name: string) => Math.max(0, Math.min(5, Math.trunc(skills[name] ?? 0)));

/**
 * Bonuses multiply, as in the game's attribute system. Mining laser upgrades are counted without a stacking
 * penalty. Not included: implants, boosters, fleet boosts, Mining Precision and duration bonuses of barges.
 */
export function oreYield(x: YieldInput): YieldResult {
  const lv = (n: string) => level(x.skills, n);
  let factor = 1 + x.ship.oreRole / 100;
  for (const s of YIELD_SKILLS) factor *= 1 + (SKILL_PERCENT * lv(s)) / 100;
  for (const [s, p] of x.ship.oreSkills) factor *= 1 + (p * lv(s)) / 100;
  for (const id of x.upgrades) factor *= 1 + (MINING_UPGRADES.find((u) => u.id === id)?.bonus ?? 0) / 100;
  const perCycle = x.module.amount * factor;
  const count = Math.max(0, Math.trunc(x.count));
  const crit = 1 + (x.module.critChance / 100) * (x.module.critBonus / 100);
  const perHour = x.module.cycle > 0 ? (count * perCycle * crit * 3600) / x.module.cycle : 0;
  let hold = x.ship.hold;
  for (const [s, p] of x.ship.holdSkills) hold *= 1 + (p * lv(s)) / 100;
  const missing = [...x.ship.required, ...x.module.required].filter(([s, l]) => lv(s) < l);
  return { perCycle, perHour, fillMinutes: perHour > 0 ? (hold / perHour) * 60 : null, hold, missing: [...new Map(missing.map((m) => [m[0], m])).values()] };
}

/** Alpha limits as starting levels, so that a new player sees what they can reach without Omega. */
export const alphaSkills = (): Record<string, number> => ({ ...ALPHA_LIMITS });

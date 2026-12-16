import { sumIsk, valueOfVolume } from './finance';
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
  /** Percent, role bonus to gas yield per cycle. */
  gasYieldRole: number;
  /** Percent, role reduction of the gas harvesting cycle. */
  gasTimeRole: number;
  /** Percent of cycle reduction per skill level. */
  gasTimeSkills: [skill: string, percent: number][];
  /** Percent, cycle reduction of strip miners: role bonus and per skill level. */
  oreTimeRole: number;
  oreTimeSkills: [skill: string, percent: number][];
  /** Percent, cycle reduction of ice harvesters and ice mining lasers. */
  iceTimeRole: number;
  iceTimeSkills: [skill: string, percent: number][];
  rigSlots: number;
  /** 1 small, 2 medium, 3 large. */
  rigSize: number;
  /** Calibration points for rigs. */
  calibration: number;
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
  /** Crystal groups the module loads: 482 mining crystals, 663 Mercoxit crystals. Empty: no crystals. */
  charges: number[];
}

export interface MiningUpgrade {
  id: number;
  name: string;
  /** Percent: mining laser yield, or for ice upgrades the cycle reduction. */
  bonus: number;
}

export type FitKind = 'ore' | 'ice' | 'gas';

/** Implant from the SDE. Ore: percent yield of modules that need Mining. Ice and gas: percent shorter cycle. */
export interface MiningImplant {
  id: number;
  name: string;
  kind: FitKind;
  bonus: number;
  /** Implant slot; one implant per slot. */
  slot: number;
}

export interface MiningRig {
  id: number;
  name: string;
  kind: FitKind;
  bonus: number;
  size: number;
  calibration: number;
  /** Changes only modules that need Deep Core Mining (Medium Deep Core Mining Optimization). */
  deepOnly?: boolean;
}

/** Crystal grade: type and tech, as 'A2' for Type A II. */
export type CrystalGrade = `${'A' | 'B' | 'C'}${1 | 2}`;
export const CRYSTAL_GRADES: readonly CrystalGrade[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const crystalGradeLabel = (g: CrystalGrade) => `Type ${g[0]} ${g[1] === '2' ? 'II' : 'I'}`;

/** Mining crystal from the SDE. It changes the module only when mining one of its ores. */
export interface MiningCrystal {
  id: number;
  name: string;
  family: string;
  grade: 'A' | 'B' | 'C';
  tech: 1 | 2;
  /** Charge group: 482 or 663 (Mercoxit). */
  group: number;
  /** Multiplier of the module's mining amount. */
  yield: number;
  /** Multiplier of the cycle time. */
  cycle: number;
  /** Percent added to the residue chance. */
  residueBonus: number;
  /** Chance per cycle that the crystal takes damage, and the damage, as fractions. */
  volatility: number;
  damage: number;
  required: [skill: string, level: number][];
  /** Ore type ids the crystal works on. */
  ores: number[];
}

export const CRYSTALS = gen.crystals as MiningCrystal[];

/** The crystal of the chosen grade a player loads into this module for this ore, or null when there is none. */
export function crystalFor(module: MiningModule, oreId: number, grade: CrystalGrade | null): MiningCrystal | null {
  if (!grade || !module.charges.length) return null;
  return CRYSTALS.find((c) => `${c.grade}${c.tech}` === grade && module.charges.includes(c.group) && c.ores.includes(oreId)) ?? null;
}

/** Average cycles a crystal lasts: it breaks at full damage, taking `damage` with chance `volatility` each cycle. */
export const crystalCycles = (c: MiningCrystal) => (c.volatility > 0 && c.damage > 0 ? 1 / (c.volatility * c.damage) : Infinity);

export const MINING_IMPLANTS = gen.implants as MiningImplant[];
export const MINING_RIGS = gen.rigs as MiningRig[];

export interface Extras {
  implants: MiningImplant[];
  rigs: MiningRig[];
  /** Names that were asked for but cannot be used: another kind, a taken slot, wrong rig size or no calibration left. */
  dropped: string[];
}

/**
 * Keeps the implants and rigs that apply to this kind of work on this ship: one implant per slot, rigs of the
 * ship's size within its rig slots and calibration.
 */
export function fitExtras(ship: MiningShip, kind: FitKind, implantIds: readonly number[] = [], rigIds: readonly number[] = []): Extras {
  const implants: MiningImplant[] = [];
  const rigs: MiningRig[] = [];
  const dropped: string[] = [];
  for (const id of implantIds) {
    const x = MINING_IMPLANTS.find((i) => i.id === id);
    if (!x) continue;
    if (x.kind !== kind || implants.some((i) => i.slot === x.slot)) dropped.push(x.name);
    else implants.push(x);
  }
  let calibration = 0;
  for (const id of rigIds) {
    const x = MINING_RIGS.find((r) => r.id === id);
    if (!x) continue;
    if (x.kind !== kind || x.size !== ship.rigSize || rigs.length >= ship.rigSlots || calibration + x.calibration > ship.calibration) dropped.push(x.name);
    else {
      rigs.push(x);
      calibration += x.calibration;
    }
  }
  return { implants, rigs, dropped };
}

/** Product of (1 + bonus) or (1 - bonus) over implants and rigs. */
const extrasFactor = (e: Extras, sign: 1 | -1) => [...e.implants, ...e.rigs].reduce((f, x) => f * (1 + (sign * x.bonus) / 100), 1);

export const MINING_SHIPS = gen.ships as unknown as MiningShip[];
export const LASERS = gen.modules.laser as unknown as MiningModule[];
export const STRIP_MINERS = gen.modules.strip as unknown as MiningModule[];
/** Deep core modules mine every ore; only they mine Mercoxit. */
export const DEEP_LASERS = gen.modules.deepLaser as unknown as MiningModule[];
export const DEEP_STRIP_MINERS = gen.modules.deepStrip as unknown as MiningModule[];
export const DEEP_MODULES = [...DEEP_LASERS, ...DEEP_STRIP_MINERS];
export const isDeepCore = (m: MiningModule) => DEEP_MODULES.some((x) => x.id === m.id);
export const ORE_MODULES = [...LASERS, ...STRIP_MINERS, ...DEEP_MODULES];
export const ICE_HARVESTERS = gen.modules.iceHarvester as unknown as MiningModule[];
export const ICE_LASERS = gen.modules.iceLaser as unknown as MiningModule[];
export const ICE_MODULES = [...ICE_HARVESTERS, ...ICE_LASERS];
export const ICE_UPGRADES = gen.ice.upgrades as MiningUpgrade[];
/** Percent of ice cycle per level of Ice Harvesting. */
export const ICE_SKILL_PERCENT = gen.ice.skillPercent;
export const ICE_SKILL = 'Ice Harvesting';
export const MINING_UPGRADES = gen.upgrades as MiningUpgrade[];
/** Highest level an Alpha clone can train, lowest over the four races. */
export const ALPHA_LIMITS = gen.alpha as Record<string, number>;

/** Mining barges and exhumers: strip miners and ice harvesters in high slots, no turrets. */
export const isBarge = (ship: MiningShip) => ship.required.some(([s]) => s === 'Mining Barge' || s === 'Exhumers');
/** Ore modules the ship can fit: strip miners on barges, mining lasers on turret hardpoints. */
export const oreModulesFor = (ship: MiningShip): MiningModule[] => (isBarge(ship) ? [...STRIP_MINERS, ...DEEP_STRIP_MINERS] : ship.turrets > 0 ? [...LASERS, ...DEEP_LASERS] : []);
/** Whether the module can mine this kind of ore at all. */
export const minesKind = (m: MiningModule, kind: OreKind) => kind !== 'mercoxit' || isDeepCore(m);
export const iceModulesFor = (ship: MiningShip): MiningModule[] => (isBarge(ship) ? ICE_HARVESTERS : ship.turrets > 0 ? ICE_LASERS : []);
/** Modules of one kind the ship carries at most. */
export const moduleSlots = (ship: MiningShip) => (isBarge(ship) ? ship.highSlots : ship.turrets);

/** Skills with a flat 5% ore yield per level for every ship. */
export const YIELD_SKILLS = ['Mining', 'Astrogeology'] as const;
const SKILL_PERCENT = 5;

// ---------- fleet boosts

export interface BurstShip {
  id: number;
  name: string;
  /** Skill that raises the ship's burst bonus. */
  skill: string;
  /** Percent of burst strength per level of that skill. */
  perLevel: number;
  /** Percent of burst strength of its industrial core, tech I and tech II. */
  core: [number, number];
}
export const BURSTS = gen.bursts as { cycle: number; crit: number; director: number; directorSkill: string; t1: number; t2: number; mindlink: number; ships: BurstShip[] };

export interface BoostInput {
  /** Id of a booster from BURSTS.ships, or 0 for any other ship that fits the burst without a hull bonus. */
  shipId: number;
  shipLevel: number;
  directorLevel: number;
  t2: boolean;
  mindlink: boolean;
  /** 0 no industrial core, 1 tech I, 2 tech II. */
  core: 0 | 1 | 2;
  /** Mining Laser Optimization charge: shorter cycle. */
  optimization: boolean;
  /** Mining Laser Efficiency charge: higher critical chance. */
  efficiency: boolean;
  /** Percent of cycle reduction typed by the player; replaces the computed one. */
  manualCycle: number | null;
}

export interface Boost {
  /** Multiplier of every bonus of the charges. */
  strength: number;
  /** Percent shorter cycle of mining, ice and gas modules. */
  cycle: number;
  /** Percent higher critical chance of ore and ice modules (relative, not points). */
  crit: number;
  manual: boolean;
}

const lv5 = (n: number) => Math.max(0, Math.min(5, Math.trunc(n)));

/**
 * Mining Foreman Burst (EVE University wiki, Command Bursts; values from the SDE). Strength is the product of
 * Mining Director, tech II module, hull bonus, mindlink and industrial core; each charge bonus is multiplied by it.
 * The industrial core counts only on the hull it is made for. Several boosters do not add up: the strongest wins.
 */
export function burstEffect(x: BoostInput): Boost {
  const ship = BURSTS.ships.find((s) => s.id === x.shipId);
  let strength = (1 + (BURSTS.director * lv5(x.directorLevel)) / 100) * (x.t2 ? BURSTS.t2 : BURSTS.t1);
  if (ship) strength *= 1 + (ship.perLevel * lv5(x.shipLevel)) / 100;
  if (x.mindlink) strength *= 1 + BURSTS.mindlink / 100;
  if (ship && x.core > 0) strength *= 1 + (ship.core[x.core - 1] ?? 0) / 100;
  const manual = x.manualCycle !== null && Number.isFinite(x.manualCycle);
  const cycle = manual ? Math.max(0, Math.min(90, x.manualCycle!)) : x.optimization ? -BURSTS.cycle * strength : 0;
  return { strength, cycle, crit: x.efficiency ? BURSTS.crit * strength : 0, manual };
}

export interface YieldInput {
  ship: MiningShip;
  module: MiningModule;
  count: number;
  /** Ids of fitted mining laser upgrades. */
  upgrades: number[];
  /** Trained level of each skill, 0 when untrained. */
  skills: Record<string, number>;
  implants?: number[];
  rigs?: number[];
  boost?: Boost | null;
  /** Loaded crystal; it must suit the module and the ore (crystalFor). */
  crystal?: MiningCrystal | null;
}

export interface YieldResult {
  /** m³ of one module in one cycle, with ship, skills and upgrades. */
  perCycle: number;
  /** Seconds, with the cycle bonuses of the ship. */
  cycle: number;
  /** m³ per hour of all modules, with the average gain of critical cycles. */
  perHour: number;
  /** Percent chance of a critical cycle, with boosts. */
  critChance: number;
  /** Minutes to fill the ore hold before hold skills. Null when nothing is mined. */
  fillMinutes: number | null;
  hold: number;
  /** Skills the ship and module need that are below the required level. */
  missing: [skill: string, level: number][];
  extras: Extras;
}

const level = (skills: Record<string, number>, name: string) => Math.max(0, Math.min(5, Math.trunc(skills[name] ?? 0)));

/**
 * Bonuses multiply, as in the game's attribute system. miningAmount and duration are stackable attributes in the
 * SDE, so upgrades, implants and rigs have no stacking penalty. Strip miner cycle bonuses of barges and exhumers
 * are counted, and the fleet boost when given. Not included: drugs (boosters).
 */
export function oreYield(x: YieldInput): YieldResult {
  const lv = (n: string) => level(x.skills, n);
  let factor = 1 + x.ship.oreRole / 100;
  for (const s of YIELD_SKILLS) factor *= 1 + (SKILL_PERCENT * lv(s)) / 100;
  for (const [s, p] of x.ship.oreSkills) factor *= 1 + (p * lv(s)) / 100;
  for (const id of x.upgrades) factor *= 1 + (MINING_UPGRADES.find((u) => u.id === id)?.bonus ?? 0) / 100;
  const extras = fitExtras(x.ship, 'ore', x.implants, x.rigs);
  // The Deep Core rig changes only modules that need Deep Core Mining.
  factor *= extrasFactor({ ...extras, rigs: extras.rigs.filter((r) => !r.deepOnly || isDeepCore(x.module)) }, 1);
  const crystal = x.crystal && x.module.charges.includes(x.crystal.group) ? x.crystal : null;
  const perCycle = x.module.amount * (crystal?.yield ?? 1) * factor;
  const count = Math.max(0, Math.trunc(x.count));
  const critChance = Math.min(100, x.module.critChance * (1 + (x.boost?.crit ?? 0) / 100));
  const crit = 1 + (critChance / 100) * (x.module.critBonus / 100);
  const strip = isBarge(x.ship);
  let cycle = x.module.cycle * (strip ? 1 - x.ship.oreTimeRole / 100 : 1);
  if (strip) for (const [s, p] of x.ship.oreTimeSkills) cycle *= 1 - (p * lv(s)) / 100;
  cycle *= 1 - (x.boost?.cycle ?? 0) / 100;
  cycle *= crystal?.cycle ?? 1;
  const perHour = cycle > 0 ? (count * perCycle * crit * 3600) / cycle : 0;
  let hold = x.ship.hold;
  for (const [s, p] of x.ship.holdSkills) hold *= 1 + (p * lv(s)) / 100;
  const missing = [...x.ship.required, ...x.module.required, ...(crystal?.required ?? [])].filter(([s, l]) => lv(s) < l);
  return { perCycle, cycle, perHour, critChance, fillMinutes: perHour > 0 ? (hold / perHour) * 60 : null, hold, missing: [...new Map(missing.map((m) => [m[0], m])).values()], extras };
}

// ---------- ice

export interface IceYieldInput {
  ship: MiningShip;
  module: MiningModule;
  count: number;
  /** Ids of fitted ice harvester upgrades. */
  upgrades: number[];
  skills: Record<string, number>;
  implants?: number[];
  rigs?: number[];
  boost?: Boost | null;
}

export interface IceYieldResult {
  /** Seconds of one cycle with ship, skill and upgrades. */
  cycle: number;
  count: number;
  /** Blocks of ice per hour, and their m³. */
  blocksPerHour: number;
  perHour: number;
  fillMinutes: number | null;
  hold: number;
  fits: boolean;
  missing: [skill: string, level: number][];
  extras: Extras;
}

/**
 * Every cycle gives one block of ice (EVE University wiki), so only the cycle counts. Reductions multiply without
 * a stacking penalty (duration is stackable in the SDE). The fleet boost shortens the cycle. Not included: drugs.
 */
export function iceYield(x: IceYieldInput): IceYieldResult {
  const lv = (n: string) => level(x.skills, n);
  const fits = iceModulesFor(x.ship).some((m) => m.id === x.module.id);
  const count = fits ? Math.max(0, Math.min(Math.trunc(x.count), moduleSlots(x.ship))) : 0;
  let cycle = x.module.cycle * (1 - x.ship.iceTimeRole / 100) * (1 - (ICE_SKILL_PERCENT * lv(ICE_SKILL)) / 100);
  for (const [s, p] of x.ship.iceTimeSkills) cycle *= 1 - (p * lv(s)) / 100;
  for (const id of x.upgrades) cycle *= 1 - (ICE_UPGRADES.find((u) => u.id === id)?.bonus ?? 0) / 100;
  const extras = fitExtras(x.ship, 'ice', x.implants, x.rigs);
  cycle *= extrasFactor(extras, -1);
  cycle *= 1 - (x.boost?.cycle ?? 0) / 100;
  const blocksPerHour = cycle > 0 ? (count * 3600) / cycle : 0;
  const perHour = blocksPerHour * x.module.amount;
  let hold = x.ship.hold;
  for (const [s, p] of x.ship.holdSkills) hold *= 1 + (p * lv(s)) / 100;
  const missing = [...x.ship.required, ...x.module.required].filter(([s, l]) => lv(s) < l);
  return { cycle, count, blocksPerHour, perHour, fillMinutes: perHour > 0 ? (hold / perHour) * 60 : null, hold, fits, missing: [...new Map(missing.map((m) => [m[0], m])).values()], extras };
}

// ---------- gas

/** Scoops take turret hardpoints, harvesters are for mining barges only (EVE University wiki). */
export const GAS_SCOOPS = gen.modules.scoop as unknown as MiningModule[];
export const GAS_HARVESTERS = gen.modules.harvester as unknown as MiningModule[];
export const GAS_MODULES = [...GAS_SCOOPS, ...GAS_HARVESTERS];
export const GAS_SKILL = 'Gas Cloud Harvesting';

/** Modules the ship can fit at all. */
export const gasModulesFor = (ship: MiningShip): MiningModule[] => (isBarge(ship) ? GAS_HARVESTERS : ship.turrets > 0 ? GAS_SCOOPS : []);

export interface GasYieldInput {
  ship: MiningShip;
  module: MiningModule;
  count: number;
  skills: Record<string, number>;
  implants?: number[];
  rigs?: number[];
  boost?: Boost | null;
}

export interface GasYieldResult {
  /** Modules counted: one per level of Gas Cloud Harvesting, no more than the ship has slots for. */
  count: number;
  limit: number;
  /** m³ of one module in one cycle. */
  perCycle: number;
  /** Seconds. */
  cycle: number;
  /** m³ per hour that reach the hold. */
  perHour: number;
  /** m³ per hour that leave the cloud: the yield plus the average residue. */
  drainPerHour: number;
  /** Share of the cloud that reaches the hold, 1 without residue. */
  share: number;
  fillMinutes: number | null;
  hold: number;
  fits: boolean;
  missing: [skill: string, level: number][];
  extras: Extras;
}

/**
 * Gas has no critical cycles and no yield upgrades. Residue is counted as a share of the cycle's own yield;
 * it lowers what the site gives, not what one cycle brings. Gas implants and the fleet boost shorten the cycle.
 */
export function gasYield(x: GasYieldInput): GasYieldResult {
  const lv = (n: string) => level(x.skills, n);
  const fits = gasModulesFor(x.ship).some((m) => m.id === x.module.id);
  const limit = Math.min(lv(GAS_SKILL), isBarge(x.ship) ? x.ship.highSlots : x.ship.turrets);
  const count = fits ? Math.max(0, Math.min(Math.trunc(x.count), limit)) : 0;
  const perCycle = x.module.amount * (1 + x.ship.gasYieldRole / 100);
  let cycle = x.module.cycle * (1 - x.ship.gasTimeRole / 100);
  for (const [s, p] of x.ship.gasTimeSkills) cycle *= 1 - (p * lv(s)) / 100;
  const extras = fitExtras(x.ship, 'gas', x.implants, x.rigs);
  cycle *= extrasFactor(extras, -1);
  cycle *= 1 - (x.boost?.cycle ?? 0) / 100;
  const perHour = cycle > 0 ? (count * perCycle * 3600) / cycle : 0;
  const residue = (x.module.residueChance / 100) * x.module.residueMultiplier;
  let hold = x.ship.hold;
  for (const [s, p] of x.ship.holdSkills) hold *= 1 + (p * lv(s)) / 100;
  const missing = [...x.ship.required, ...x.module.required].filter(([s, l]) => lv(s) < l);
  return {
    count, limit, perCycle, cycle, perHour, drainPerHour: perHour * (1 + residue), share: 1 / (1 + residue),
    fillMinutes: perHour > 0 ? (hold / perHour) * 60 : null, hold, fits, missing: [...new Map(missing.map((m) => [m[0], m])).values()], extras,
  };
}

export interface SiteCloud {
  typeId: number;
  /** m³ of gas in the cloud. */
  m3: number;
  /** ISK per m³ of the raw gas, null without a price. */
  iskPerM3: number | null;
}

export interface SitePlan {
  /** Minutes to empty the site alone. Null when nothing is harvested. */
  minutes: number | null;
  /** m³ that reach the hold from the whole site. */
  m3: number;
  /** m³ within the time limit, the most valuable clouds first. */
  m3InTime: number;
  /** ISK of the priced part. Clouds without a price add nothing and are counted in `unpriced`. */
  value: number;
  valueInTime: number;
  unpriced: number;
}

/** Harvests the clouds of one site, best price per m³ first, alone and without travel. */
export function planSite(clouds: SiteCloud[], y: Pick<GasYieldResult, 'perHour' | 'drainPerHour' | 'share'>, minutesLimit: number | null): SitePlan {
  const order = [...clouds].sort((a, b) => (b.iskPerM3 ?? -1) - (a.iskPerM3 ?? -1));
  let time = 0;
  let m3 = 0;
  let m3InTime = 0;
  const priced: number[] = [];
  const pricedInTime: number[] = [];
  for (const c of order) {
    const got = c.m3 * y.share;
    const minutes = y.drainPerHour > 0 ? (c.m3 / y.drainPerHour) * 60 : Infinity;
    const left = minutesLimit === null ? Infinity : Math.max(0, minutesLimit - time);
    const inTime = Number.isFinite(minutes) ? got * Math.min(1, left / minutes) : 0;
    m3 += got;
    m3InTime += inTime;
    if (c.iskPerM3 !== null) {
      priced.push(valueOfVolume(got, c.iskPerM3) ?? 0);
      pricedInTime.push(valueOfVolume(inTime, c.iskPerM3) ?? 0);
    }
    time += minutes;
  }
  return { minutes: Number.isFinite(time) ? time : null, m3, m3InTime, value: sumIsk(priced), valueInTime: sumIsk(pricedInTime), unpriced: order.filter((c) => c.iskPerM3 === null).length };
}

/** Alpha limits as starting levels, so that a new player sees what they can reach without Omega. */
export const alphaSkills = (): Record<string, number> => ({ ...ALPHA_LIMITS });

// Industry data from public/industry.json and the manufacturing arithmetic that uses it.
// Formulas: EVE University wiki (Manufacturing, Research), checked 2026-12-15. Everything here is pure:
// prices, adjusted prices and cost indices come in as arguments.
import { breakEvenUnitPrice, diffIsk, lineValue, perUnit, prorate, ratioIsk, saleProceeds, scaleIsk, sumIsk, valueOfVolume, type Fees, type Mode } from './finance';

export type Pair = [typeId: number, qty: number];

export interface Blueprint {
  id: number;
  product: number;
  /** Units of the product per run. */
  perRun: number;
  /** Seconds per run before any bonus. */
  time: number;
  maxRuns: number;
  materials: Pair[];
  skills: Pair[];
  copyTime: number;
  /** Seconds of the first ME and TE research level, rank included. */
  meTime: number;
  teTime: number;
  category: number;
}

export interface Reaction {
  id: number;
  product: number;
  perRun: number;
  time: number;
  materials: Pair[];
  skills: Pair[];
}

export interface InventionRow {
  /** Blueprint the job starts from. */
  from: number;
  time: number;
  materials: Pair[];
  skills: Pair[];
  products: { blueprint: number; chance: number; runs: number }[];
}

export interface Decryptor {
  id: number;
  /** Multiplies the chance. */
  chance: number;
  me: number;
  te: number;
  runs: number;
}

export interface Reprocess {
  typeId: number;
  portion: number;
  /** Skill that raises the yield of this item (ore and ice), 0 when there is none. */
  skill: number;
  materials: Pair[];
  category: number;
}

export interface PiSchematic {
  id: number;
  cycle: number;
  inputs: Pair[];
  output: number;
  qty: number;
}

export type PlanetType = 'Barren' | 'Gas' | 'Ice' | 'Lava' | 'Oceanic' | 'Plasma' | 'Storm' | 'Temperate';

export const SKILL_NAMES = ['Industry', 'Advanced Industry', 'Reactions', 'Science', 'Research', 'Metallurgy', 'Reprocessing', 'Reprocessing Efficiency',
  'Scrapmetal Processing', 'Command Center Upgrades', 'Interplanetary Consolidation', 'Planetology', 'Advanced Planetology', 'Customs Code Expertise'] as const;
export type SkillName = (typeof SKILL_NAMES)[number];

export interface Industry {
  builtAt: string;
  blueprints: Map<number, Blueprint>;
  byProduct: Map<number, Blueprint>;
  reactions: Map<number, Reaction>;
  reactionByProduct: Map<number, Reaction>;
  invention: Map<number, InventionRow>;
  /** T2 blueprint → the T1 blueprint it is invented from. */
  inventedFrom: Map<number, number>;
  decryptors: Decryptor[];
  reprocessing: Map<number, Reprocess>;
  /** Lowest level of a skill any Alpha clone may train. */
  alpha: Map<number, number>;
  skills: Record<SkillName, number>;
  pi: {
    tier: Map<number, number>;
    schematics: PiSchematic[];
    byOutput: Map<number, PiSchematic>;
    planets: Map<number, PlanetType[]>;
  };
  /** Names of types the market list does not carry: blueprints, skills, raw PI resources. */
  names: Map<number, string>;
  systems: Map<number, SolarSystem>;
}

export interface SolarSystem {
  id: number;
  name: string;
  /** True security status, not the rounded figure the game shows. */
  security: number;
  regionId: number;
}

// ---------- reading, every field checked

const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function arr(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`Промислові дані пошкоджені: ${what}`);
  return v;
}
function pairs(v: unknown, what: string): Pair[] {
  return arr(v, what).map((p) => {
    const [id, q] = arr(p, what);
    if (!isId(id) || !isNum(q) || q < 0) throw new Error(`Промислові дані пошкоджені: ${what}`);
    return [id, q];
  });
}
const PLANETS: PlanetType[] = ['Barren', 'Gas', 'Ice', 'Lava', 'Oceanic', 'Plasma', 'Storm', 'Temperate'];

export function readIndustry(raw: unknown): Industry {
  if (!raw || typeof raw !== 'object') throw new Error('Промислові дані пошкоджені');
  const r = raw as Record<string, unknown>;
  const blueprints = new Map<number, Blueprint>();
  for (const row of arr(r.manufacturing, 'manufacturing')) {
    const [id, product, perRun, time, maxRuns, materials, skills, copyTime, meTime, teTime, category] = arr(row, 'manufacturing');
    if (!isId(id) || !isId(product) || !isNum(perRun) || !isNum(time) || !isNum(maxRuns) || !isNum(copyTime) || !isNum(meTime) || !isNum(teTime) || !isNum(category)) {
      throw new Error('Промислові дані пошкоджені: manufacturing');
    }
    blueprints.set(id, { id, product, perRun, time, maxRuns, materials: pairs(materials, 'materials'), skills: pairs(skills, 'skills'), copyTime, meTime, teTime, category });
  }
  const reactions = new Map<number, Reaction>();
  for (const row of arr(r.reactions, 'reactions')) {
    const [id, product, perRun, time, materials, skills] = arr(row, 'reactions');
    if (!isId(id) || !isId(product) || !isNum(perRun) || !isNum(time)) throw new Error('Промислові дані пошкоджені: reactions');
    reactions.set(id, { id, product, perRun, time, materials: pairs(materials, 'reaction materials'), skills: pairs(skills, 'reaction skills') });
  }
  const invention = new Map<number, InventionRow>();
  const inventedFrom = new Map<number, number>();
  for (const row of arr(r.invention, 'invention')) {
    const [from, time, materials, skills, products] = arr(row, 'invention');
    if (!isId(from) || !isNum(time)) throw new Error('Промислові дані пошкоджені: invention');
    const list = arr(products, 'invention products').map((p) => {
      const [blueprint, chance, runs] = arr(p, 'invention products');
      if (!isId(blueprint) || !isNum(chance) || chance <= 0 || chance > 1 || !isNum(runs)) throw new Error('Промислові дані пошкоджені: invention products');
      return { blueprint, chance, runs };
    });
    invention.set(from, { from, time, materials: pairs(materials, 'invention materials'), skills: pairs(skills, 'invention skills'), products: list });
    for (const p of list) inventedFrom.set(p.blueprint, from);
  }
  const decryptors = arr(r.decryptors, 'decryptors').map((row) => {
    const [id, chance, me, te, runs] = arr(row, 'decryptors');
    if (!isId(id) || !isNum(chance) || !isNum(me) || !isNum(te) || !isNum(runs)) throw new Error('Промислові дані пошкоджені: decryptors');
    return { id, chance, me, te, runs };
  });
  const reprocessing = new Map<number, Reprocess>();
  for (const row of arr(r.reprocessing, 'reprocessing')) {
    const [typeId, portion, skill, materials, category] = arr(row, 'reprocessing');
    if (!isId(typeId) || !isId(portion) || !isNum(skill) || !isNum(category)) throw new Error('Промислові дані пошкоджені: reprocessing');
    reprocessing.set(typeId, { typeId, portion, skill, materials: pairs(materials, 'reprocessing materials'), category });
  }
  const alpha = new Map(pairs(r.alpha, 'alpha'));
  const skillRows = pairs(arr(r.skills, 'skills').map((x) => arr(x, 'skills')).map(([n, id]) => [SKILL_NAMES.indexOf(n as SkillName) + 1, id]), 'skills');
  const skills = {} as Record<SkillName, number>;
  for (const [i, id] of skillRows) skills[SKILL_NAMES[i - 1]!] = id;
  for (const n of SKILL_NAMES) if (!skills[n]) throw new Error(`Промислові дані пошкоджені: немає навички ${n}`);
  const pi = (r.pi && typeof r.pi === 'object' ? r.pi : {}) as Record<string, unknown>;
  const tier = new Map(pairs(pi.tiers, 'PI tiers'));
  const schematics = arr(pi.schematics, 'PI schematics').map((row) => {
    const [id, cycle, inputs, output, qty] = arr(row, 'PI schematics');
    if (!isId(id) || !isNum(cycle) || !isId(output) || !isNum(qty)) throw new Error('Промислові дані пошкоджені: PI schematics');
    return { id, cycle, inputs: pairs(inputs, 'PI inputs'), output, qty };
  });
  const planets = new Map<number, PlanetType[]>(arr(pi.planets, 'PI planets').map((row) => {
    const [id, list] = arr(row, 'PI planets');
    const names = arr(list, 'PI planets');
    if (!isId(id) || !names.every((n) => PLANETS.includes(n as PlanetType))) throw new Error('Промислові дані пошкоджені: PI planets');
    return [id, names as PlanetType[]];
  }));
  const names = new Map<number, string>(arr(r.names, 'names').map((row) => {
    const [id, name] = arr(row, 'names');
    if (!isId(id) || typeof name !== 'string') throw new Error('Промислові дані пошкоджені: names');
    return [id, name];
  }));
  const systems = new Map<number, SolarSystem>(arr(r.systems, 'systems').map((row) => {
    const [id, name, security, regionId] = arr(row, 'systems');
    if (!isId(id) || typeof name !== 'string' || !isNum(security) || !isId(regionId)) throw new Error('Промислові дані пошкоджені: systems');
    return [id, { id, name, security, regionId }];
  }));
  return {
    systems,
    builtAt: typeof r.builtAt === 'string' ? r.builtAt : '',
    blueprints, byProduct: new Map([...blueprints.values()].map((b) => [b.product, b])),
    reactions, reactionByProduct: new Map([...reactions.values()].map((b) => [b.product, b])),
    invention, inventedFrom, decryptors, reprocessing, alpha, skills,
    pi: { tier, schematics, byOutput: new Map(schematics.map((s) => [s.output, s])), planets },
    names,
  };
}

// ---------- prices

export type PriceSource = 'market' | 'own' | 'none';
export interface Quote {
  unit: number | null;
  source: PriceSource;
}
/** Unit price of a material: the market price, or what the player paid (their own materials are not free). */
export type PriceOf = (typeId: number) => Quote;

// ---------- facility and job settings

export interface Facility {
  /** Structure role bonus, percent: materials, time and job cost. */
  structureMe: number;
  structureTe: number;
  structureCost: number;
  /** Rig bonus, percent, already scaled for the security of the system. */
  rigMe: number;
  rigTe: number;
  /** System cost index as ESI gives it: 0.0523 means 5.23 %. Null when unknown. */
  costIndex: number | null;
  /** Percent of the estimated item value. */
  facilityTax: number;
  scc: number;
  /** Extra tax on Alpha clones, percent; 0 for Omega. */
  alphaTax: number;
}

export const NPC_STATION: Facility = { structureMe: 0, structureTe: 0, structureCost: 0, rigMe: 0, rigTe: 0, costIndex: null, facilityTax: 0.25, scc: 4, alphaTax: 0 };

export const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Units of one material a job uses. The bonuses multiply the whole job, then the result is rounded up,
 * and never drops below one unit per run.
 */
export function jobMaterial(base: number, runs: number, me: number, f: Pick<Facility, 'structureMe' | 'rigMe'>): number {
  if (base === 0) return 0;
  const x = base * runs * (1 - me / 100) * (1 - f.structureMe / 100) * (1 - f.rigMe / 100);
  return Math.max(runs, Math.ceil(round2(x)));
}

export const jobMaterials = (materials: Pair[], runs: number, me: number, f: Pick<Facility, 'structureMe' | 'rigMe'>): Pair[] =>
  materials.map(([id, q]) => [id, jobMaterial(q, runs, me, f)]);

/** Seconds of a manufacturing job. Industry 4 % and Advanced Industry 3 % per level. */
export function manufacturingSeconds(bp: Pick<Blueprint, 'time'>, runs: number, te: number, f: Pick<Facility, 'structureTe' | 'rigTe'>, industry: number, advanced: number): number {
  return bp.time * runs * (1 - te / 100) * (1 - 0.04 * industry) * (1 - 0.03 * advanced) * (1 - f.structureTe / 100) * (1 - f.rigTe / 100);
}

/** Seconds of a reaction job: Reactions skill 4 % per level. */
export const reactionSeconds = (r: Pick<Reaction, 'time'>, runs: number, f: Pick<Facility, 'structureTe' | 'rigTe'>, reactions: number) =>
  r.time * runs * (1 - 0.04 * reactions) * (1 - f.structureTe / 100) * (1 - f.rigTe / 100);

/** Estimated item value: base quantities (ME 0, no bonuses) at the CCP adjusted prices. */
export function estimatedItemValue(materials: Pair[], runs: number, adjusted: (id: number) => number | null): { value: number; missing: number[] } {
  const missing: number[] = [];
  const value = sumIsk(materials.map(([id, q]) => {
    const a = adjusted(id);
    if (a === null) {
      missing.push(id);
      return null;
    }
    return lineValue(a, q * runs);
  }));
  return { value, missing };
}

/** Job installation cost: EIV × (cost index × structure bonus + facility tax + SCC surcharge + Alpha tax). */
export function jobCost(eiv: number, f: Facility, share = 1): number | null {
  if (f.costIndex === null) return null;
  const factor = f.costIndex * share * (1 - f.structureCost / 100) + (f.facilityTax + f.scc + f.alphaTax) / 100 * share;
  return scaleIsk(eiv, factor);
}

/** ISK per hour of an amount earned over `hours`; the sign of the amount is kept. */
export function perHour(amount: number, hours: number): number {
  const v = scaleIsk(Math.abs(amount), 1 / hours);
  return amount < 0 ? -v : v;
}

// ---------- one manufacturing or reaction job

export interface MaterialLine {
  typeId: number;
  qty: number;
  unit: number | null;
  total: number | null;
  source: PriceSource;
}

export interface JobResult {
  runs: number;
  units: number;
  materials: MaterialLine[];
  /** Null when some material has no price: nothing is guessed. */
  materialCost: number | null;
  missingPrices: number[];
  eiv: number;
  eivMissing: number[];
  jobCost: number | null;
  totalCost: number | null;
  unitCost: number | null;
  /** Sale of the whole output after tax (and broker fee for an order). */
  productPrice: number | null;
  netRevenue: number | null;
  profit: number | null;
  /** Percent of the total cost. */
  roi: number | null;
  seconds: number;
  profitPerHour: number | null;
  /** Lowest product price that covers the costs, on the tick grid. */
  breakEven: number | null;
}

export interface JobOptions {
  runs: number;
  me: number;
  te: number;
  facility: Facility;
  /** Skill levels by type id. */
  skills: (id: number) => number;
  priceOf: PriceOf;
  adjusted: (id: number) => number | null;
  /** Product unit price and how it is sold. */
  productPrice: number | null;
  sellMode: Mode;
  fees: Fees;
  /** Extra ISK the player counts per job: hauling, a blueprint copy. */
  extra?: number;
}

export interface Producible {
  product: number;
  perRun: number;
  materials: Pair[];
}

function costJob(item: Producible, o: JobOptions, seconds: number, me: number): JobResult {
  const used = jobMaterials(item.materials, o.runs, me, o.facility);
  const missingPrices: number[] = [];
  const materials = used.map(([typeId, qty]) => {
    const q = o.priceOf(typeId);
    const total = q.unit === null ? null : lineValue(q.unit, qty);
    if (total === null) missingPrices.push(typeId);
    return { typeId, qty, unit: q.unit, total, source: q.source };
  });
  const materialCost = missingPrices.length ? null : sumIsk(materials.map((m) => m.total));
  const { value: eiv, missing: eivMissing } = estimatedItemValue(item.materials, o.runs, o.adjusted);
  const fee = eivMissing.length ? null : jobCost(eiv, o.facility);
  const totalCost = materialCost === null || fee === null ? null : sumIsk([materialCost, fee, o.extra ?? 0]);
  const units = item.perRun * o.runs;
  const gross = o.productPrice === null ? null : lineValue(o.productPrice, units);
  const netRevenue = saleProceeds(gross, o.fees, o.sellMode);
  const profit = totalCost === null || netRevenue === null ? null : diffIsk(netRevenue, totalCost);
  const roiRatio = profit === null || totalCost === null ? null : ratioIsk(profit, totalCost);
  const hours = seconds / 3600;
  return {
    runs: o.runs, units, materials, materialCost, missingPrices, eiv, eivMissing, jobCost: fee, totalCost,
    unitCost: totalCost === null ? null : perUnit(totalCost, units),
    productPrice: o.productPrice, netRevenue, profit, roi: roiRatio === null ? null : roiRatio * 100, seconds,
    profitPerHour: profit === null || !(hours > 0) ? null : perHour(profit, hours),
    breakEven: totalCost === null ? null : breakEvenUnitPrice(totalCost, units, o.fees, o.sellMode),
  };
}

/**
 * Share of the blueprint's price that one job carries: the price spread evenly over the runs the player expects
 * from it. A job never carries more than the whole price.
 */
export function blueprintShare(price: number, runs: number, over: number): number {
  if (!(price > 0) || !(over >= 1)) return 0;
  return prorate(price, Math.min(Math.max(0, Math.round(runs)), Math.round(over)), Math.round(over));
}

export function manufacture(bp: Blueprint, o: JobOptions, s: Industry['skills']): JobResult {
  const seconds = manufacturingSeconds(bp, o.runs, o.te, o.facility, o.skills(s.Industry), o.skills(s['Advanced Industry']));
  return costJob(bp, o, seconds, o.me);
}

export function react(r: Reaction, o: JobOptions, s: Industry['skills']): JobResult {
  return costJob(r, o, reactionSeconds(r, o.runs, o.facility, o.skills(s.Reactions)), 0);
}

/** Skills a job needs that the character lacks, and those an Alpha clone cannot train. */
export function skillGaps(required: Pair[], level: ((id: number) => number) | null, alpha: Map<number, number>): { missing: Pair[]; omegaOnly: Pair[] } {
  return {
    missing: level ? required.filter(([id, l]) => level(id) < l) : [],
    omegaOnly: required.filter(([id, l]) => (alpha.get(id) ?? 0) < l),
  };
}

// ---------- production chains and buy versus build

export interface ChainNode {
  typeId: number;
  qty: number;
  kind: 'manufacturing' | 'reaction' | 'raw';
  blueprintId: number | null;
  runs: number;
  /** Units made beyond the need because runs are whole. */
  surplus: number;
  buyCost: number | null;
  /** Materials of the chosen children plus the job cost. Null when any part has no price. */
  buildCost: number | null;
  jobCost: number | null;
  seconds: number;
  choice: 'buy' | 'build' | 'unknown';
  /** The cheaper option where both are known; build when only it is known. Cash only: ISK that is spent. */
  cost: number | null;
  /** Value of the slot hours of this job and of the jobs below it that are built (ChainOptions.slotHourIsk). 0 when not built. */
  slotCost: number;
  /** Value of the player's own minutes for this job and the built jobs below it (ChainOptions.playerHourIsk). 0 when not built. */
  activeCost: number;
  children: ChainNode[];
  /** The item appears in its own chain: not expanded further. */
  loop: boolean;
}

export interface ChainOptions {
  facility: Facility;
  reactionFacility: Facility;
  /** ME and TE assumed for component blueprints the player builds. */
  componentMe: number;
  componentTe: number;
  skills: (id: number) => number;
  priceOf: PriceOf;
  adjusted: (id: number) => number | null;
  maxDepth: number;
  /** Items always bought, never expanded. */
  alwaysBuy?: ReadonlySet<number>;
  /** ISK one hour of a manufacturing or reaction slot is worth to the player; it weighs building against buying. */
  slotHourIsk?: number;
  /** ISK one hour of the player's own time is worth; with activeMinutesPerJob it weighs building against buying. */
  playerHourIsk?: number;
  /** Minutes of the player's own work per job: starting it, hauling, delivering. The job's run time is not player time. */
  activeMinutesPerJob?: number;
}

/**
 * The tree of everything that goes into `qty` units of an item. Each node knows the price of buying it
 * and of building it from its children, so the cheaper path can be picked at every level.
 */
export function productionChain(ind: Industry, typeId: number, qty: number, o: ChainOptions, top: { me: number; te: number } | null = null): ChainNode {
  return node(ind, typeId, qty, o, top, [], 0);
}

function node(ind: Industry, typeId: number, qty: number, o: ChainOptions, top: { me: number; te: number } | null, path: number[], depth: number): ChainNode {
  const q = o.priceOf(typeId);
  const buyCost = q.unit === null ? null : lineValue(q.unit, qty);
  const bp = ind.byProduct.get(typeId);
  const rx = bp ? undefined : ind.reactionByProduct.get(typeId);
  const loop = path.includes(typeId);
  const base: ChainNode = {
    typeId, qty, kind: 'raw', blueprintId: null, runs: 0, surplus: 0, buyCost, buildCost: null, jobCost: null, seconds: 0,
    choice: buyCost === null ? 'unknown' : 'buy', cost: buyCost, slotCost: 0, activeCost: 0, children: [], loop,
  };
  const maker = bp ?? rx;
  if (!maker || loop || depth >= o.maxDepth || (depth > 0 && o.alwaysBuy?.has(typeId))) return base;
  const isReaction = !bp;
  const facility = isReaction ? o.reactionFacility : o.facility;
  const runs = Math.ceil(qty / maker.perRun);
  const me = isReaction ? 0 : (top?.me ?? o.componentMe);
  const te = isReaction ? 0 : (top?.te ?? o.componentTe);
  const children = jobMaterials(maker.materials, runs, me, facility).map(([id, n]) => node(ind, id, n, o, null, [...path, typeId], depth + 1));
  const eiv = estimatedItemValue(maker.materials, runs, o.adjusted);
  const fee = eiv.missing.length ? null : jobCost(eiv.value, facility);
  const parts = children.map((c) => c.cost);
  const buildCost = fee === null || parts.some((c) => c === null) ? null : sumIsk([...parts, fee]);
  const seconds = isReaction
    ? reactionSeconds(maker, runs, facility, o.skills(ind.skills.Reactions))
    : manufacturingSeconds(maker as Blueprint, runs, te, facility, o.skills(ind.skills.Industry), o.skills(ind.skills['Advanced Industry']));
  // Slot time is weighed only for the decision: the money spent stays the cash cost.
  const rate = o.slotHourIsk && o.slotHourIsk > 0 ? o.slotHourIsk : 0;
  const slotCost = sumIsk([valueOfVolume(seconds / 3600, rate), ...children.map((c) => (c.choice === 'build' ? c.slotCost : 0))]);
  const hour = o.playerHourIsk && o.playerHourIsk > 0 ? o.playerHourIsk : 0;
  const minutes = o.activeMinutesPerJob && o.activeMinutesPerJob > 0 ? o.activeMinutesPerJob : 0;
  const activeCost = sumIsk([valueOfVolume(minutes / 60, hour), ...children.map((c) => (c.choice === 'build' ? c.activeCost : 0))]);
  const weighed = buildCost === null ? null : sumIsk([buildCost, slotCost, activeCost]);
  // The top item is the one being planned, so it is built; its buy price stays for comparison.
  const choice = weighed === null ? base.choice : depth === 0 || buyCost === null || weighed < buyCost ? 'build' : 'buy';
  return {
    ...base, kind: isReaction ? 'reaction' : 'manufacturing', blueprintId: maker.id, runs, surplus: runs * maker.perRun - qty,
    buildCost, jobCost: fee, seconds, choice, cost: choice === 'build' ? buildCost : choice === 'buy' ? buyCost : null, slotCost: choice === 'build' ? slotCost : 0, activeCost: choice === 'build' ? activeCost : 0, children,
  };
}

/** Raw materials of the chosen path, summed over the tree. */
export function chainShopping(n: ChainNode, into = new Map<number, number>()): Map<number, number> {
  if (n.choice === 'build' && n.children.length) for (const c of n.children) chainShopping(c, into);
  else into.set(n.typeId, (into.get(n.typeId) ?? 0) + n.qty);
  return into;
}

/** Number of jobs on the chosen path: each needs the player to start and deliver it. */
export const chainJobs = (n: ChainNode): number =>
  n.choice === 'build' && n.kind !== 'raw' ? 1 + n.children.reduce((s, c) => s + chainJobs(c), 0) : 0;

/** Seconds of all jobs on the chosen path, run one after another. */
export const chainSeconds = (n: ChainNode): number =>
  n.choice === 'build' ? n.seconds + n.children.reduce((s, c) => s + chainSeconds(c), 0) : 0;

// ---------- opportunity scanner

export interface ScanRow {
  blueprintId: number;
  product: number;
  perRun: number;
  materialCost: number;
  jobCost: number;
  totalCost: number;
  netRevenue: number;
  profit: number;
  roi: number;
  seconds: number;
  profitPerHour: number;
  /** Distinct materials; more means more trading to do. */
  complexity: number;
  /** Made from an invented T2 copy. */
  t2: boolean;
  missingSkills: number;
  omegaOnly: boolean;
  /** Where a blueprint comes from: NPC market (an original), invention, or only events and loot. */
  origin: 'market' | 'invention' | 'other';
  /** A margin this high usually means a thin or odd market, not a find. */
  abnormal: boolean;
}

/** ROI above this many percent is shown only on request. */
export const ABNORMAL_ROI = 300;

export interface ScanOptions {
  categories: ReadonlySet<number>;
  me: number;
  te: number;
  runs: number;
  facility: Facility;
  skills: ((id: number) => number) | null;
  priceOf: PriceOf;
  productPrice: (typeId: number) => number | null;
  adjusted: (id: number) => number | null;
  sellMode: Mode;
  fees: Fees;
  /** Skip blueprints whose product has no regular trade: set from order counts of the book. */
  tradable: (typeId: number) => boolean;
  /** The blueprint itself is sold on the market. */
  onMarket: (blueprintId: number) => boolean;
}

/** Ranks every blueprint with known prices. Order book only; demand is checked afterwards from history. */
export function scanManufacturing(ind: Industry, o: ScanOptions): { rows: ScanRow[]; skipped: { noPrice: number; noTrade: number; category: number } } {
  const rows: ScanRow[] = [];
  const skipped = { noPrice: 0, noTrade: 0, category: 0 };
  const lvl = o.skills ?? (() => 5);
  for (const bp of ind.blueprints.values()) {
    if (!o.categories.has(bp.category)) {
      skipped.category++;
      continue;
    }
    if (!o.tradable(bp.product)) {
      skipped.noTrade++;
      continue;
    }
    const t2 = ind.inventedFrom.has(bp.id);
    const r = manufacture(bp, {
      runs: o.runs, me: t2 ? Math.min(o.me, 2) : o.me, te: t2 ? Math.min(o.te, 4) : o.te, facility: o.facility, skills: lvl,
      priceOf: o.priceOf, adjusted: o.adjusted, productPrice: o.productPrice(bp.product), sellMode: o.sellMode, fees: o.fees,
    }, ind.skills);
    if (r.profit === null || r.totalCost === null || r.netRevenue === null || r.materialCost === null || r.jobCost === null || r.roi === null || r.profitPerHour === null) {
      skipped.noPrice++;
      continue;
    }
    const gaps = skillGaps(bp.skills, o.skills, ind.alpha);
    rows.push({
      blueprintId: bp.id, product: bp.product, perRun: bp.perRun, materialCost: r.materialCost, jobCost: r.jobCost, totalCost: r.totalCost,
      netRevenue: r.netRevenue, profit: r.profit, roi: r.roi, seconds: r.seconds, profitPerHour: r.profitPerHour,
      complexity: bp.materials.length, t2, missingSkills: gaps.missing.length, omegaOnly: gaps.omegaOnly.length > 0,
      origin: t2 ? 'invention' : o.onMarket(bp.id) ? 'market' : 'other', abnormal: r.roi > ABNORMAL_ROI,
    });
  }
  return { rows, skipped };
}

export type ScanSort = 'profit' | 'roi' | 'hour' | 'capital' | 'liquidity' | 'complexity';
export const SCAN_SORT_LABELS: Record<ScanSort, string> = {
  profit: 'Прибуток', roi: 'ROI', hour: 'За годину', capital: 'Віддача капіталу', liquidity: 'Попит', complexity: 'Простота',
};

/**
 * Demand check: how many days of the region's sales one job's output equals. A product whose output
 * takes more than `maxDays` of the whole market to sell is marked, however good its margin looks.
 */
export function demandDays(units: number, avgDailyVolume: number | null): number | null {
  if (avgDailyVolume === null) return null;
  if (avgDailyVolume <= 0) return Infinity;
  return units / avgDailyVolume;
}

/** Profit per million ISK of capital: how hard the money works. */
export const capitalEfficiency = (profit: number, capital: number): number | null => {
  const r = ratioIsk(profit, capital);
  return r === null ? null : r * 1_000_000;
};

export const CATEGORY_LABELS: Record<number, string> = {
  4: 'Матеріали', 6: 'Кораблі', 7: 'Модулі', 8: 'Боєприпаси', 17: 'Товари', 18: 'Дрони', 22: 'Розгортання', 23: 'Структури POS',
  32: 'Підсистеми', 34: 'Реверс-інженерія', 35: 'Декриптори', 39: 'Інфраструктура', 40: 'Суверенітет', 41: 'PI споруди', 43: 'PI товари',
  46: 'Орбітальні', 65: 'Структури', 66: 'Модулі структур', 87: 'Винищувачі', 91: 'Скіни', 2: 'Небесні тіла', 20: 'Імпланти', 24: 'Реакції',
};

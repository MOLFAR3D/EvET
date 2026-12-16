// Fleet Intelligence: ships rebuilt from the ESI asset tree, their readiness for the character as it is,
// as an Alpha clone and as an Omega clone, Alpha-compatible replacements and exports (text, Markdown,
// JSON, EFT). Everything follows the asset hierarchy and location flags ESI reports; a packaged ship
// is a hull in a hangar, never a fitted ship.

import type { Asset, SkillRow } from './capsuleer';
import { CAT, categoryOf, type FitMod, type ItemInfo, type PilotData, type Req, type ShipInfo, type Slot } from './pilotData';

export type Scenario = 'current' | 'alpha' | 'omega';
export const SCENARIO_LABELS: Record<Scenario, string> = { current: 'Зараз', alpha: 'Як Alpha', omega: 'Як Omega' };

export type Readiness = 'ready' | 'limited' | 'refit' | 'unavailable' | 'hull' | 'nodata';
export const READINESS_LABELS: Record<Readiness, string> = {
  ready: 'READY',
  limited: 'READY WITH LIMITATIONS',
  refit: 'REFIT REQUIRED',
  unavailable: 'UNAVAILABLE',
  hull: 'HULL AVAILABLE',
  nodata: 'INSUFFICIENT DATA',
};
export const READINESS_HINTS: Record<Readiness, string> = {
  ready: 'Корпус і все встановлене працюють.',
  limited: 'Корабель літає, але дрони, заряди чи ресурси фіту мають обмеження.',
  refit: 'Корпус доступний, але частину модулів треба замінити.',
  unavailable: 'Корпусом керувати не можна: бракує навичок.',
  hull: 'Корпус запакований: літати на ньому можна, але фіту немає, тож до вильоту він не готовий.',
  nodata: 'Бракує даних, щоб оцінити корабель.',
};

export type ReasonKind = 'hull' | 'skill' | 'level' | 'module' | 'drone' | 'charge' | 'fitting' | 'data';
export const REASON_LABELS: Record<ReasonKind, string> = {
  hull: 'Корпус', skill: 'Бракує навички', level: 'Рівень обмежено Alpha', module: 'Модуль', drone: 'Дрон', charge: 'Заряд', fitting: 'Ресурси фіту', data: 'Дані',
};

export interface Reason { kind: ReasonKind; text: string; typeId?: number }

export interface FitItem {
  itemId: number;
  typeId: number;
  name: string;
  qty: number;
  flag: string;
  /** Charge loaded in this module, if ESI lists one in the same slot. */
  charge?: { typeId: number; name: string; qty: number };
}

export interface ShipFit {
  itemId: number;
  typeId: number;
  hull: string;
  /** Name the player gave the ship, if ESI returned it. */
  name: string | null;
  assembled: boolean;
  qty: number;
  /** Station or structure id of the top container; 0 when hidden or unknown. */
  locationId: number;
  /** Where the ship sits: hangar, or inside another ship or container. */
  inside: string;
  slots: Record<Slot, FitItem[]>;
  drones: FitItem[];
  cargo: FitItem[];
  bays: Record<string, FitItem[]>;
  /** Items in this ship NEXORA could not identify. */
  unknown: number[];
}

const SLOT_OF: [RegExp, Slot][] = [[/^HiSlot\d$/, 'hi'], [/^MedSlot\d$/, 'med'], [/^LoSlot\d$/, 'lo'], [/^RigSlot\d$/, 'rig'], [/^SubSystemSlot\d$/, 'sub']];
const slotOf = (flag: string) => SLOT_OF.find(([r]) => r.test(flag))?.[1] ?? null;
const slotIndex = (flag: string) => Number(/\d$/.exec(flag)?.[0] ?? 0);

/** Rebuilds every ship from the asset list. Nested containers are followed; cycles are cut. */
export function reconstructFleet(assets: readonly Asset[], d: PilotData, nameOf: (id: number) => string, names: Record<string, string> = {}): ShipFit[] {
  const byId = new Map(assets.map((a) => [a.itemId, a]));
  const children = new Map<number, Asset[]>();
  for (const a of assets) if (a.locationType === 'item' || byId.has(a.locationId)) children.set(a.locationId, [...(children.get(a.locationId) ?? []), a]);
  const top = (a: Asset): { locationId: number; inside: string } => {
    let cur = a;
    let inside = 'ангар';
    for (let i = 0; i < 20; i++) {
      const parent = byId.get(cur.locationId);
      if (!parent) return { locationId: cur.locationType === 'item' ? 0 : cur.locationId, inside };
      inside = `${nameOf(parent.typeId)}${names[parent.itemId] ? ` «${names[parent.itemId]}»` : ''}`;
      cur = parent;
    }
    return { locationId: 0, inside };
  };
  const item = (a: Asset): FitItem => ({ itemId: a.itemId, typeId: a.typeId, name: nameOf(a.typeId), qty: a.qty, flag: a.locationFlag });
  const nestedCount = (id: number, seen = new Set<number>()): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    return (children.get(id) ?? []).reduce((n, c) => n + 1 + nestedCount(c.itemId, seen), 0);
  };
  return assets.filter((a) => categoryOf(d, a.typeId) === CAT.ship).map((a): ShipFit => {
    const fit: ShipFit = {
      itemId: a.itemId, typeId: a.typeId, hull: nameOf(a.typeId), name: names[a.itemId] ?? null, assembled: a.isSingleton, qty: a.qty, ...top(a),
      slots: { hi: [], med: [], lo: [], rig: [], sub: [] }, drones: [], cargo: [], bays: {}, unknown: [],
    };
    if (!a.isSingleton) return fit;
    const inSlot = new Map<string, Asset[]>();
    for (const c of children.get(a.itemId) ?? []) {
      const cat = categoryOf(d, c.typeId);
      if (cat === null) fit.unknown.push(c.typeId);
      const slot = slotOf(c.locationFlag);
      if (slot) inSlot.set(c.locationFlag, [...(inSlot.get(c.locationFlag) ?? []), c]);
      else if (c.locationFlag === 'DroneBay' || c.locationFlag === 'FighterBay') fit.drones.push(item(c));
      else if (c.locationFlag === 'Cargo') {
        const n = nestedCount(c.itemId);
        fit.cargo.push(n ? { ...item(c), name: `${nameOf(c.typeId)} (усередині ${n})` } : item(c));
      } else (fit.bays[c.locationFlag] ??= []).push(item(c));
    }
    for (const [flag, list] of [...inSlot].sort((x, y) => slotIndex(x[0]) - slotIndex(y[0]))) {
      const slot = slotOf(flag)!;
      const mod = list.find((c) => categoryOf(d, c.typeId) !== CAT.charge) ?? null;
      const charge = list.find((c) => categoryOf(d, c.typeId) === CAT.charge);
      if (mod) fit.slots[slot].push({ ...item(mod), ...(charge ? { charge: { typeId: charge.typeId, name: nameOf(charge.typeId), qty: charge.qty } } : {}) });
      else if (charge) fit.unknown.push(charge.typeId);
    }
    return fit;
  }).sort((x, y) => x.hull.localeCompare(y.hull) || (x.name ?? '').localeCompare(y.name ?? ''));
}

// ---------- skills per scenario

export type LevelOf = (skillId: number) => number;

export function levelsFor(skills: readonly SkillRow[], d: PilotData, scenario: Scenario): LevelOf {
  const m = new Map<number, number>();
  for (const s of skills) {
    const alphaMax = d.skills.get(s.skillId)?.alphaMax ?? 0;
    m.set(s.skillId, scenario === 'current' ? s.active : scenario === 'omega' ? s.level : Math.min(s.level, alphaMax));
  }
  return (id) => m.get(id) ?? 0;
}

/** Why requirements fail under a scenario. Distinguishes a skill never trained from a level Alpha switches off. */
export function unmet(reqs: readonly Req[], lv: LevelOf, trained: LevelOf, d: PilotData, scenario: Scenario): Reason[] {
  return reqs.filter(([id, level]) => lv(id) < level).map(([id, level]): Reason => {
    const info = d.skills.get(id);
    const name = info?.name ?? `Skill ${id}`;
    if (scenario === 'alpha' && trained(id) >= level) {
      return { kind: 'level', typeId: id, text: info?.alphaMax ? `${name} ${level}: вивчено, але Alpha дає лише ${info.alphaMax}` : `${name} ${level}: навичка лише для Omega` };
    }
    if (scenario === 'alpha' && info && level > info.alphaMax) return { kind: 'level', typeId: id, text: `${name} ${level}: Alpha не може мати вище ${info.alphaMax}` };
    return { kind: 'skill', typeId: id, text: `${name} ${level}: зараз ${lv(id)}` };
  });
}

// ---------- fitting resources

export interface FitResources {
  cpu: { used: number; output: number };
  power: { used: number; output: number };
  calibration: { used: number; output: number };
  turrets: { used: number; output: number };
  launchers: { used: number; output: number };
  /** True when every fitted item is known, so the sums above are complete. */
  complete: boolean;
  /** Bonuses NEXORA counted, for the player to check. */
  applied: string[];
  /** Bonuses that exist but are not counted. Empty means the model is complete for this fit. */
  uncounted: string[];
}

/**
 * CPU, powergrid and calibration of a fit, from the dogma modifiers in the SDE: skills (CPU Management,
 * Power Grid Management, Weapon Upgrades, Advanced Weapon Upgrades and every other skill that changes
 * fitting), implants, fitted modules (Co-Processor, Reactor Control Unit, subsystems) and fixed hull role
 * bonuses. Output = (base + additions) × multipliers × (1 + percent/100). Hull bonuses that scale with a
 * ship skill are not counted and are listed in `uncounted`. Online or offline state is not known from ESI.
 */
export function fitResources(ship: ShipInfo, items: readonly (ItemInfo | undefined)[], lv: LevelOf, d: PilotData, implants: readonly number[] = []): FitResources {
  const known = items.filter((i): i is ItemInfo => !!i);
  type Src = { id: number; level: number };
  const sources: Src[] = [];
  for (const id of d.fitMods.keys()) {
    if (d.skills.has(id)) {
      const level = lv(id);
      if (level > 0) sources.push({ id, level });
    }
  }
  for (const id of implants) if (d.fitMods.has(id)) sources.push({ id, level: 1 });
  for (const i of known) if (d.fitMods.has(i.id)) sources.push({ id: i.id, level: 1 });
  if (d.fitMods.has(ship.id)) sources.push({ id: ship.id, level: 1 });
  const applied = new Set<string>();
  const label = (s: Src) => (d.skills.has(s.id) ? `${d.skills.get(s.id)!.name} ${s.level}` : `#${s.id}`);
  const apply = (base: number, attr: FitMod['attr'], match: (m: FitMod) => boolean) => {
    let add = 0;
    let mul = 1;
    let pct = 1;
    for (const s of sources) {
      for (const m of d.fitMods.get(s.id) ?? []) {
        if (m.attr !== attr || !match(m)) continue;
        const v = m.perLevel ? m.value * s.level : m.value;
        if (m.op === 2) add += v;
        else if (m.op === 4) mul *= v;
        else pct *= 1 + v / 100;
        applied.add(`${label(s)}: ${attr} ${m.op === 2 ? `+${v}` : m.op === 4 ? `×${v}` : `${v > 0 ? '+' : ''}${round1(v)}%`}`);
      }
    }
    return (base + add) * mul * pct;
  };
  const shipAttr = (base: number, attr: 'cpuOutput' | 'powerOutput' | 'calibration') => apply(base, attr, (m) => m.target === 'ship');
  const moduleCost = (i: ItemInfo, attr: 'cpu' | 'power' | 'calibration') =>
    apply(i[attr], attr, (m) => m.target === 'module' && (m.filter === 'skill' ? i.reqs.some(([r]) => r === m.filterId) : m.filter === 'group' ? i.group === m.filterId : true));
  const sum = (k: 'cpu' | 'power' | 'calibration') => known.reduce((a, i) => a + (i[k] ? moduleCost(i, k) : 0), 0);
  const out = {
    cpu: { used: sum('cpu'), output: shipAttr(ship.cpu, 'cpuOutput') },
    power: { used: sum('power'), output: shipAttr(ship.power, 'powerOutput') },
    calibration: { used: sum('calibration'), output: shipAttr(ship.calibration, 'calibration') },
    turrets: { used: known.filter((i) => i.hardpoint === 'turret').length, output: ship.turrets },
    launchers: { used: known.filter((i) => i.hardpoint === 'launcher').length, output: ship.launchers },
    complete: known.length === items.length,
  };
  const uncounted: string[] = [];
  if (d.hullPerLevel.has(ship.id)) uncounted.push('бонуси корпусу до фіту, що ростуть із навичкою корабля');
  if (!out.complete) uncounted.push('модулі, яких немає в статичних даних');
  return { ...out, applied: [...applied], uncounted };
}

const overBy = (r: { used: number; output: number }) => r.used > r.output + 1e-6;

// ---------- readiness

export interface ModuleCheck { item: FitItem; slot: Slot | 'drone' | 'charge'; ok: boolean; reasons: Reason[] }
export interface ShipReadiness {
  scenario: Scenario;
  readiness: Readiness;
  reasons: Reason[];
  modules: ModuleCheck[];
  resources: FitResources | null;
  /** Context the player should know: temporary skill levels, what the fitting check leaves out. */
  notes: string[];
}

/** Skills whose active level is above the trained one. ESI says this comes from active Expert Systems. */
export function boostedSkills(skills: readonly SkillRow[], d: PilotData): string[] {
  return skills.filter((s) => s.active > s.level).map((s) => `${d.skills.get(s.skillId)?.name ?? `Skill ${s.skillId}`}: активний ${s.active}, вивчено ${s.level}`);
}

/** Merges reasons with the same text, keeping a count: ten identical drones give one line. */
export function aggregateReasons(list: readonly Reason[]): Reason[] {
  const out = new Map<string, Reason & { n: number }>();
  for (const r of list) {
    const key = `${r.kind}|${r.text}`;
    const cur = out.get(key);
    if (cur) cur.n++;
    else out.set(key, { ...r, n: 1 });
  }
  return [...out.values()].map(({ n, ...r }) => (n > 1 ? { ...r, text: `${r.text} (×${n})` } : r));
}

/** Identical items in one list, merged with summed quantity, for display. The fit keeps every stack. */
export function aggregateItems(list: readonly FitItem[]): FitItem[] {
  const out = new Map<string, FitItem>();
  for (const m of list) {
    const key = `${m.typeId}|${m.charge?.typeId ?? 0}`;
    const cur = out.get(key);
    if (cur) out.set(key, { ...cur, qty: cur.qty + m.qty, ...(cur.charge && m.charge ? { charge: { ...cur.charge, qty: cur.charge.qty + m.charge.qty } } : {}) });
    else out.set(key, { ...m });
  }
  return [...out.values()];
}

export function shipReadiness(fit: ShipFit, skills: readonly SkillRow[], d: PilotData, scenario: Scenario, implants: readonly number[] = []): ShipReadiness {
  const lv = levelsFor(skills, d, scenario);
  const trained = levelsFor(skills, d, 'omega');
  const ship = d.ships.get(fit.typeId);
  if (!ship) return { scenario, readiness: 'nodata', reasons: [{ kind: 'data', text: `Корпусу ${fit.hull} немає в статичних даних NEXORA.` }], modules: [], resources: null, notes: [] };
  if (skills.length === 0) return { scenario, readiness: 'nodata', reasons: [{ kind: 'data', text: 'Навички персонажа не синхронізовано.' }], modules: [], resources: null, notes: [] };
  const notes: string[] = [];
  const boosted = boostedSkills(skills, d);
  if (boosted.length) {
    notes.push(scenario === 'current'
      ? `Зараз діють рівні, вищі за вивчені (${boosted.join('; ')}). ESI пояснює це активними Expert Systems; вони тимчасові.`
      : `Прогноз рахує вивчені рівні без тимчасових (${boosted.join('; ')}).`);
  }
  const hull = unmet(ship.reqs, lv, trained, d, scenario).map((r): Reason => ({ ...r, kind: r.kind === 'level' ? 'level' : 'hull', text: `Корпус: ${r.text}` }));
  const modules: ModuleCheck[] = [];
  const check = (item: FitItem, slot: ModuleCheck['slot']) => {
    const info = d.items.get(item.typeId);
    if (!info) {
      modules.push({ item, slot, ok: false, reasons: [{ kind: 'data', typeId: item.typeId, text: `${item.name}: немає в статичних даних` }] });
      return;
    }
    const kind: ReasonKind = slot === 'drone' ? 'drone' : slot === 'charge' ? 'charge' : 'module';
    const reasons = unmet(info.reqs, lv, trained, d, scenario).map((r) => ({ ...r, kind: r.kind === 'level' ? ('level' as const) : kind, text: `${item.name}: ${r.text}` }));
    modules.push({ item, slot, ok: reasons.length === 0, reasons });
  };
  for (const slot of ['hi', 'med', 'lo', 'rig', 'sub'] as const) {
    for (const m of fit.slots[slot]) {
      check(m, slot);
      if (m.charge) check({ itemId: 0, typeId: m.charge.typeId, name: m.charge.name, qty: m.charge.qty, flag: m.flag }, 'charge');
    }
  }
  for (const dr of fit.drones) check(dr, 'drone');
  const fitted = (['hi', 'med', 'lo', 'rig', 'sub'] as const).flatMap((s) => fit.slots[s]);
  const resources = fit.assembled ? fitResources(ship, fitted.map((m) => d.items.get(m.typeId)), lv, d, implants) : null;
  if (resources?.uncounted.length) notes.push(`Ресурси фіту без: ${resources.uncounted.join(', ')}.`);
  const reasons: Reason[] = [...hull];
  const bad = modules.filter((m) => !m.ok);
  for (const m of bad) reasons.push(...m.reasons);
  if (resources && resources.complete) {
    for (const [k, label] of [['cpu', 'CPU'], ['power', 'Powergrid'], ['calibration', 'Калібрування']] as const) {
      if (overBy(resources[k])) {
        const exact = resources.uncounted.length === 0;
        reasons.push({ kind: 'fitting', text: `${label}: потрібно ${round1(resources[k].used)}, корабель дає ${round1(resources[k].output)}. ${exact ? 'Частину модулів довелося б вимкнути (offline).' : 'Не всі бонуси враховано, перевірте фіт у грі.'}` });
      }
    }
  }
  const exactOver = !!resources && resources.complete && resources.uncounted.length === 0 && (['cpu', 'power', 'calibration'] as const).some((k) => overBy(resources[k]));
  let readiness: Readiness;
  if (hull.length) readiness = 'unavailable';
  else if (!fit.assembled) readiness = 'hull';
  else if (fit.unknown.length || modules.some((m) => m.reasons.some((r) => r.kind === 'data'))) readiness = 'nodata';
  else if (bad.some((m) => m.slot !== 'drone' && m.slot !== 'charge') || (exactOver && scenario !== 'current')) readiness = 'refit';
  else if (bad.length || reasons.some((r) => r.kind === 'fitting')) readiness = 'limited';
  else readiness = 'ready';
  if (fit.unknown.length) reasons.push({ kind: 'data', text: `${fit.unknown.length} предметів у кораблі NEXORA не впізнала.` });
  if (!fit.assembled) reasons.push({ kind: 'data', text: 'Корабель запакований: оцінено лише корпус, фіту немає.' });
  return { scenario, readiness, reasons: aggregateReasons(reasons), modules, resources, notes };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

// ---------- refit

export interface RefitCandidate {
  typeId: number;
  name: string;
  metaLevel: number;
  /** Every check passed: slot, hardpoint, rig size, ship restrictions, skills, CPU, powergrid, calibration. */
  validated: boolean;
  notes: string[];
  price: number | null;
}
export interface RefitSuggestion { replace: FitItem; slot: ModuleCheck['slot']; candidates: RefitCandidate[] }

/** Alpha-usable replacements for each module, drone and charge that does not work as Alpha. */
export function refitSuggestions(fit: ShipFit, skills: readonly SkillRow[], d: PilotData, nameOf: (id: number) => string, priceOf: (id: number) => number | null = () => null, limit = 5, implants: readonly number[] = []): RefitSuggestion[] {
  const r = shipReadiness(fit, skills, d, 'alpha', implants);
  const ship = d.ships.get(fit.typeId);
  if (!ship || r.readiness === 'unavailable') return [];
  const lv = levelsFor(skills, d, 'alpha');
  const fitted = (['hi', 'med', 'lo', 'rig', 'sub'] as const).flatMap((s) => fit.slots[s]);
  const out: RefitSuggestion[] = [];
  for (const m of r.modules.filter((x) => !x.ok)) {
    const cur = d.items.get(m.item.typeId);
    if (!cur) continue;
    // A group can mix modules that do different jobs (relic and data analyzers share one), so a
    // replacement must also need the main skill of the module it replaces.
    const mainSkill = cur.reqs[0]?.[0];
    const pool = [...d.items.values()].filter((i) =>
      i.id !== cur.id && i.group === cur.group && (mainSkill === undefined || i.reqs.some(([s]) => s === mainSkill)) && i.slot === cur.slot && i.hardpoint === cur.hardpoint && (cur.slot !== 'rig' || i.rigSize === cur.rigSize) &&
      i.reqs.every(([s, l]) => lv(s) >= l) && (!i.canFitGroups.length && !i.canFitTypes.length || i.canFitGroups.includes(ship.group) || i.canFitTypes.includes(ship.id)));
    const candidates = pool.map((i): RefitCandidate => {
      const notes: string[] = [];
      let validated = false;
      if (m.slot === 'drone' || m.slot === 'charge') {
        notes.push(m.slot === 'drone' ? 'Перевірено навички; пропускна здатність дронів не змінюється, якщо дрон того ж розміру.' : 'Перевірено навички. Сумісність заряду з модулем перевірте в грі.');
      } else {
        const swapped = fitted.map((f) => d.items.get(f.itemId === m.item.itemId ? i.id : f.typeId));
        const res = fitResources(ship, swapped, lv, d, implants);
        const over = (['cpu', 'power', 'calibration'] as const).filter((k) => overBy(res[k]));
        if (!res.complete) notes.push('Не всі модулі фіту відомі: ресурси не перевірено.');
        else if (over.length) notes.push(`Не вміщується за ${over.map((k) => (k === 'cpu' ? 'CPU' : k === 'power' ? 'Powergrid' : 'калібруванням')).join(', ')} без бонусів корпусу.`);
        else validated = true;
        if (cur.maxGroupFitted) notes.push(`Не більше ${cur.maxGroupFitted} модулів цієї групи.`);
      }
      return { typeId: i.id, name: nameOf(i.id), metaLevel: i.metaLevel, validated, notes, price: priceOf(i.id) };
    }).sort((a, b) => Number(b.validated) - Number(a.validated) || (a.price ?? Infinity) - (b.price ?? Infinity) || b.metaLevel - a.metaLevel).slice(0, limit);
    out.push({ replace: m.item, slot: m.slot, candidates });
  }
  return out;
}

// ---------- dependents for the clone advisor

/** Owned ships and fitted items that need a skill above its Alpha limit, by skill id. */
export function ownedDependents(fleet: readonly ShipFit[], d: PilotData): Map<number, string[]> {
  const out = new Map<number, Set<string>>();
  const add = (reqs: readonly Req[], label: string) => {
    for (const [id, level] of reqs) {
      if (level <= (d.skills.get(id)?.alphaMax ?? 0)) continue;
      (out.get(id) ?? out.set(id, new Set()).get(id)!).add(label);
    }
  };
  for (const f of fleet) {
    const label = f.name ? `${f.hull} «${f.name}»` : f.hull;
    add(d.ships.get(f.typeId)?.reqs ?? [], label);
    for (const m of [...Object.values(f.slots).flat(), ...f.drones]) add(d.items.get(m.typeId)?.reqs ?? [], `${m.name} (${label})`);
  }
  return new Map([...out].map(([k, v]) => [k, [...v].slice(0, 12)]));
}

// ---------- exports

const SLOT_TITLES: Record<Slot, string> = { hi: 'HIGH SLOTS', med: 'MEDIUM SLOTS', lo: 'LOW SLOTS', rig: 'RIGS', sub: 'SUBSYSTEMS' };
const shipTitle = (f: ShipFit) => (f.name ? `${f.name}` : f.hull);

/** EFT fitting text. Only for assembled ships whose every item is known; otherwise null. */
export function toEft(f: ShipFit, d: PilotData): string | null {
  if (!f.assembled || f.unknown.length) return null;
  const ship = d.ships.get(f.typeId);
  if (!ship) return null;
  const block = (slot: Slot, count: number, empty: string) => {
    const list = f.slots[slot].map((m) => (m.charge ? `${m.name}, ${m.charge.name}` : m.name));
    for (let i = list.length; i < count; i++) list.push(`[Empty ${empty} slot]`);
    return list;
  };
  const parts = [
    [`[${f.hull}, ${f.name ?? f.hull}]`],
    block('lo', ship.lo, 'Low'), block('med', ship.med, 'Med'), block('hi', ship.hi, 'High'), block('rig', ship.rig, 'Rig'),
    f.slots.sub.map((m) => m.name),
    f.drones.map((m) => `${m.name} x${m.qty}`),
    f.cargo.map((m) => `${m.name.replace(/ \(усередині \d+\)$/, '')} x${m.qty}`),
  ];
  return parts.filter((p, i) => i === 0 || p.length).map((p) => p.join('\n')).join('\n\n');
}

export function toText(f: ShipFit, r: ShipReadiness | null, cloneLabel: string): string {
  const lines = [`SHIP: ${shipTitle(f)}`, `Hull: ${f.hull}`, `Clone compatibility: ${cloneLabel}`];
  if (r) lines.push(`Readiness: ${READINESS_LABELS[r.readiness]}`);
  if (!f.assembled) lines.push(`Packaged hull${f.qty > 1 ? ` x${f.qty}` : ''}: no fitting`);
  for (const slot of ['hi', 'med', 'lo', 'rig', 'sub'] as const) {
    if (!f.slots[slot].length) continue;
    lines.push('', SLOT_TITLES[slot], ...f.slots[slot].map((m) => `* ${m.name}${m.charge ? ` (${m.charge.name} x${m.charge.qty})` : ''}`));
  }
  if (f.drones.length) lines.push('', 'DRONES', ...f.drones.map((m) => `* ${m.name} × ${m.qty}`));
  if (f.cargo.length) lines.push('', 'CARGO', ...f.cargo.map((m) => `* ${m.name} × ${m.qty}`));
  for (const [bay, list] of Object.entries(f.bays)) lines.push('', bay.toUpperCase(), ...list.map((m) => `* ${m.name} × ${m.qty}`));
  if (r?.reasons.length) lines.push('', 'RESTRICTIONS', ...r.reasons.map((x) => `* ${REASON_LABELS[x.kind]}: ${x.text}`));
  return lines.join('\n');
}

export function toMarkdown(f: ShipFit, rs: readonly ShipReadiness[], refits: readonly RefitSuggestion[]): string {
  const out = [`## ${shipTitle(f)} (${f.hull})`, ''];
  out.push(`- Стан: ${f.assembled ? 'зібраний' : `запакований${f.qty > 1 ? `, ${f.qty} шт.` : ''}`}`, `- Де: ${f.inside}`);
  for (const r of rs) out.push(`- ${SCENARIO_LABELS[r.scenario]}: **${READINESS_LABELS[r.readiness]}**`);
  for (const slot of ['hi', 'med', 'lo', 'rig', 'sub'] as const) {
    if (!f.slots[slot].length) continue;
    out.push('', `### ${SLOT_TITLES[slot]}`, ...f.slots[slot].map((m) => `- ${m.name}${m.charge ? ` (${m.charge.name} × ${m.charge.qty})` : ''}`));
  }
  if (f.drones.length) out.push('', '### DRONES', ...f.drones.map((m) => `- ${m.name} × ${m.qty}`));
  if (f.cargo.length) out.push('', '### CARGO', ...f.cargo.map((m) => `- ${m.name} × ${m.qty}`));
  for (const r of rs) if (r.reasons.length) out.push('', `### Обмеження: ${SCENARIO_LABELS[r.scenario]}`, ...r.reasons.map((x) => `- ${REASON_LABELS[x.kind]}: ${x.text}`));
  if (refits.length) {
    out.push('', '### Заміни для Alpha');
    for (const s of refits) {
      out.push(`- ${s.replace.name} → ${s.candidates.length ? s.candidates.map((c) => `${c.name} (${c.validated ? 'перевірено' : 'попередньо'})`).join('; ') : 'відповідника не знайдено'}`);
    }
  }
  return out.join('\n');
}

/** Structured fleet record for JSON exports and the snapshot. */
export function fleetJson(f: ShipFit, rs: readonly ShipReadiness[], refits: readonly RefitSuggestion[], hidePlaces: boolean) {
  const it = (m: FitItem) => ({ typeId: m.typeId, name: m.name, qty: m.qty, flag: m.flag, ...(m.charge ? { charge: m.charge } : {}) });
  return {
    itemId: f.itemId, typeId: f.typeId, hull: f.hull, name: f.name, assembled: f.assembled, qty: f.qty,
    ...(hidePlaces ? {} : { locationId: f.locationId, inside: f.inside }),
    slots: Object.fromEntries(Object.entries(f.slots).map(([k, v]) => [k, v.map(it)])),
    drones: f.drones.map(it), cargo: f.cargo.map(it), bays: Object.fromEntries(Object.entries(f.bays).map(([k, v]) => [k, v.map(it)])),
    completeness: { assembled: f.assembled, unknownItems: f.unknown.length },
    readiness: Object.fromEntries(rs.map((r) => [r.scenario, { status: r.readiness, label: READINESS_LABELS[r.readiness], reasons: r.reasons }])),
    refits: refits.map((s) => ({ replace: { typeId: s.replace.typeId, name: s.replace.name }, candidates: s.candidates })),
  };
}

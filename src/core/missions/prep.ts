// Mission preparation: what to resist, what to shoot, which of the player's charges and drones fit
// the mission, and what in a ship's fitting matters for it. Damage numbers come from the SDE
// (public/combat.json). Nothing here says a ship can safely do a mission: the advice is about damage
// types and known EWAR, the fit check about skills, CPU, powergrid and slots is done by core/fleet.ts.

import type { ShipFit } from '../fleet';
import { DAMAGE_LABELS, DAMAGE_TYPES, WARP_EWAR, type DamageType, type Ewar, type Mission } from './model';

export type Damage = Record<DamageType, number>;

export interface CombatData {
  build: string;
  groups: ReadonlyMap<number, string>;
  charges: ReadonlyMap<number, { id: number; name: string; group: number; size: number | null; damage: Damage }>;
  drones: ReadonlyMap<number, { id: number; name: string; group: number; damage: Damage }>;
  weapons: ReadonlyMap<number, { id: number; name: string; chargeGroups: number[]; size: number | null }>;
}

const dmg = (r: unknown[], at: number): Damage | null => {
  const v = r.slice(at, at + 4);
  return v.length === 4 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0)
    ? { em: v[0] as number, thermal: v[1] as number, kinetic: v[2] as number, explosive: v[3] as number }
    : null;
};
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

export function readCombat(v: unknown): CombatData {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (o.format !== 1) throw new Error('Невідомий формат даних боєприпасів');
  const rows = (k: string) => (Array.isArray(o[k]) ? (o[k] as unknown[]).filter(Array.isArray) as unknown[][] : []);
  const charges = new Map<number, { id: number; name: string; group: number; size: number | null; damage: Damage }>();
  for (const r of rows('charges')) {
    const d = dmg(r, 4);
    if (isInt(r[0]) && typeof r[1] === 'string' && isInt(r[2]) && d) charges.set(r[0], { id: r[0], name: r[1], group: r[2], size: isInt(r[3]) ? r[3] : null, damage: d });
  }
  const drones = new Map<number, { id: number; name: string; group: number; damage: Damage }>();
  for (const r of rows('drones')) {
    const d = dmg(r, 3);
    if (isInt(r[0]) && typeof r[1] === 'string' && isInt(r[2]) && d) drones.set(r[0], { id: r[0], name: r[1], group: r[2], damage: d });
  }
  const weapons = new Map<number, { id: number; name: string; chargeGroups: number[]; size: number | null }>();
  for (const r of rows('weapons')) {
    if (isInt(r[0]) && typeof r[1] === 'string' && Array.isArray(r[2])) weapons.set(r[0], { id: r[0], name: r[1], chargeGroups: r[2].filter(isInt), size: isInt(r[3]) ? r[3] : null });
  }
  const groups = new Map<number, string>();
  for (const r of rows('groups')) if (isInt(r[0]) && typeof r[1] === 'string') groups.set(r[0], r[1]);
  const src = (o.source ?? {}) as Record<string, unknown>;
  return { build: typeof src.build === 'string' ? src.build : 'невідомо', groups, charges, drones, weapons };
}

/** Share of the wanted damage types in a damage profile, 0…1. The first wanted type counts double. */
export function fitness(d: Damage, wanted: readonly DamageType[]): number {
  const total = DAMAGE_TYPES.reduce((a, k) => a + d[k], 0);
  if (!total || !wanted.length) return 0;
  const weight = (k: DamageType) => (k === wanted[0] ? 2 : wanted.includes(k) ? 1 : 0);
  const max = 2;
  return DAMAGE_TYPES.reduce((a, k) => a + (d[k] / total) * weight(k), 0) / max;
}
export const mainDamage = (d: Damage): DamageType => DAMAGE_TYPES.reduce((best, k) => (d[k] > d[best] ? k : best), 'em' as DamageType);
export const damageText = (d: Damage): string => {
  const total = DAMAGE_TYPES.reduce((a, k) => a + d[k], 0);
  return total ? DAMAGE_TYPES.filter((k) => d[k] > 0).map((k) => `${DAMAGE_LABELS[k]} ${Math.round((d[k] / total) * 100)}%`).join(', ') : '—';
};

export interface ChargePick { id: number; name: string; group: string; fitness: number; damage: Damage; owned: number }

/** Charges a weapon takes, best for the wanted damage first. `owned` counts the player's units. */
export function chargesFor(weaponId: number, wanted: readonly DamageType[], c: CombatData, owned: ReadonlyMap<number, number> = new Map(), limit = 6): ChargePick[] {
  const w = c.weapons.get(weaponId);
  if (!w) return [];
  const out: ChargePick[] = [];
  for (const ch of c.charges.values()) {
    if (!w.chargeGroups.includes(ch.group)) continue;
    if (w.size !== null && ch.size !== null && ch.size !== w.size) continue;
    out.push({ id: ch.id, name: ch.name, group: c.groups.get(ch.group) ?? '', fitness: fitness(ch.damage, wanted), damage: ch.damage, owned: owned.get(ch.id) ?? 0 });
  }
  return out.sort((a, b) => b.fitness - a.fitness || b.owned - a.owned || a.name.localeCompare(b.name)).slice(0, limit);
}

export interface DronePick { id: number; name: string; damage: Damage; fitness: number; owned: number }
export function dronesFor(wanted: readonly DamageType[], c: CombatData, owned: ReadonlyMap<number, number> = new Map(), limit = 8): DronePick[] {
  return [...c.drones.values()]
    .map((d) => ({ id: d.id, name: d.name, damage: d.damage, fitness: fitness(d.damage, wanted), owned: owned.get(d.id) ?? 0 }))
    .filter((d) => d.fitness >= 0.5)
    .sort((a, b) => b.owned - a.owned || b.fitness - a.fitness || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export interface Advice { title: string; text: string; tone?: 'warn' | 'info' }

/** General preparation advice from what the database knows of the mission. */
export function missionAdvice(m: Mission): Advice[] {
  const out: Advice[] = [];
  if (m.damageDealt?.length) out.push({ title: 'Опір', text: `Підніміть опір до ${m.damageDealt.map((d) => DAMAGE_LABELS[d]).join(' і ')}: такої шкоди завдають NPC.` });
  else out.push({ title: 'Опір', text: 'Тип шкоди NPC невідомий: беріть рівномірний опір.', tone: 'warn' });
  if (m.damageToDeal?.length) out.push({ title: 'Шкода', text: `Найкраще бити ${m.damageToDeal.map((d) => DAMAGE_LABELS[d]).join(', потім ')}.` });
  const ew = new Set<Ewar>(m.ewar ?? []);
  if ([...ew].some((e) => WARP_EWAR.has(e))) out.push({ title: 'Варп', text: 'Є NPC, що блокують варп: спершу знищуйте їх, якщо треба буде відступити. Ці NPC указані в кишенях.', tone: 'warn' });
  if (ew.has('web')) out.push({ title: 'Швидкість', text: 'Є вебери: швидкість упаде поруч з ними. Тримайте дистанцію або знищуйте їх першими.' });
  if (ew.has('neut')) out.push({ title: 'Капаситор', text: 'Є нейтралізатори: модулі, що залежать від капаситора, можуть вимкнутися. Пасивний танк або запас капаситора допоможуть.', tone: 'warn' });
  if (ew.has('ecm')) out.push({ title: 'ECM', text: 'Є глушіння цілей: дрони й ECCM (Sensor Booster зі скриптом або Signal Amplifier) зменшують ризик втратити ціль.' });
  if (ew.has('damp')) out.push({ title: 'Дальність', text: 'Є sensor dampener: дальність захоплення цілей зменшиться, Sensor Booster компенсує.' });
  if (ew.has('tracking')) out.push({ title: 'Турелі', text: 'Є tracking disruptor: турелі влучатимуть гірше, ракети й дрони цього не відчувають.' });
  if (ew.has('guidance')) out.push({ title: 'Ракети', text: 'Є guidance disruptor: ракети втрачають дальність і точність.' });
  if (ew.has('paint')) out.push({ title: 'Сигнатура', text: 'Є target painter: по вас влучатимуть краще, особливо великі NPC по малих кораблях.' });
  if (m.ewar === null) out.push({ title: 'EWAR', text: 'Невідомо, чи є EWAR: база не має цих даних.', tone: 'warn' });
  if (m.shipLimits) out.push({ title: 'Обмеження', text: m.shipLimits, tone: 'warn' });
  return out;
}

/** Units of each type the player has in this ship and the hangar list, for "owned". */
export function ownedCounts(fits: readonly ShipFit[], extra: readonly { typeId: number; qty: number }[] = []): Map<number, number> {
  const m = new Map<number, number>();
  const add = (id: number, q: number) => m.set(id, (m.get(id) ?? 0) + q);
  for (const f of fits) {
    for (const list of [...Object.values(f.slots), f.drones, f.cargo, ...Object.values(f.bays)]) {
      for (const i of list) {
        add(i.typeId, i.qty);
        if (i.charge) add(i.charge.typeId, i.charge.qty);
      }
    }
  }
  for (const e of extra) add(e.typeId, e.qty);
  return m;
}

export interface ShipPrep {
  weapons: { id: number; name: string; count: number; loaded: { name: string; fitness: number } | null; best: ChargePick[] }[];
  drones: { name: string; qty: number; fitness: number }[];
  notes: Advice[];
}

/** What in this ship's current fitting fits the mission, from damage types alone. */
export function shipPrep(fit: ShipFit, m: Mission, c: CombatData, owned: ReadonlyMap<number, number>): ShipPrep {
  const wanted = m.damageToDeal ?? [];
  const byType = new Map<number, { count: number; loaded: { typeId: number } | null }>();
  for (const i of fit.slots.hi) {
    if (!c.weapons.has(i.typeId)) continue;
    const e = byType.get(i.typeId) ?? { count: 0, loaded: null };
    e.count++;
    if (i.charge) e.loaded = { typeId: i.charge.typeId };
    byType.set(i.typeId, e);
  }
  const weapons = [...byType].map(([id, e]) => {
    const ch = e.loaded ? c.charges.get(e.loaded.typeId) : undefined;
    return {
      id, name: c.weapons.get(id)!.name, count: e.count,
      loaded: ch ? { name: ch.name, fitness: fitness(ch.damage, wanted) } : null,
      best: wanted.length ? chargesFor(id, wanted, c, owned, 4) : [],
    };
  });
  const drones = fit.drones.map((d) => ({ d, info: c.drones.get(d.typeId) })).filter((x) => x.info)
    .map(({ d, info }) => ({ name: d.name, qty: d.qty, fitness: fitness(info!.damage, wanted) }));
  const notes: Advice[] = [];
  if (!weapons.length && !drones.length) notes.push({ title: 'Зброя', text: 'У цьому фіті немає зброї, що бере заряди, і немає бойових дронів.', tone: 'warn' });
  for (const w of weapons) {
    if (w.loaded && wanted.length && w.loaded.fitness < 0.3 && w.best[0] && w.best[0].fitness > w.loaded.fitness) {
      notes.push({ title: w.name, text: `Заряджено ${w.loaded.name}, що погано підходить. Краще ${w.best[0].name}.`, tone: 'warn' });
    }
  }
  if (!wanted.length) notes.push({ title: 'Шкода', text: 'Невідомо, яку шкоду завдавати: заряди не відсортовано.', tone: 'warn' });
  notes.push({ title: 'Межі поради', text: 'Порада враховує лише типи шкоди. Чи витримає корабель місію, залежить від танку, навичок і пілотування: цього програма не гарантує.', tone: 'info' });
  return { weapons, drones, notes };
}

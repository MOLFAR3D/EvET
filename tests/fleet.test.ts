// The assets and skills below are made up for the tests and never shipped. Ship, item and skill data
// come from the real public/capsuleer.json.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Asset, SkillRow } from '../src/core/capsuleer';
import { spForLevel } from '../src/core/clone';
import { aggregateItems, aggregateReasons, fitResources, fleetJson, levelsFor, ownedDependents, reconstructFleet, refitSuggestions, shipReadiness, toEft, toMarkdown, toText, unmet } from '../src/core/fleet';
import { readPilotData } from '../src/core/pilotData';

const d = readPilotData(JSON.parse(readFileSync('public/capsuleer.json', 'utf8')));

// Skill ids from the SDE.
const SCIENCE = 3402, ARCHAEOLOGY = 13278, HACKING = 21718, ASTROMETRICS = 3412, CALDARI_FRIGATE = 3330, SPACESHIP = 3327;
const DRONES = 3436, LIGHT_DRONES = 24241, MINING = 3386, ASTROGEOLOGY = 3410, MINING_BARGE = 17940, MINING_FRIGATE = 32918, CPU_MANAGEMENT = 3426;
// Type ids from the SDE.
const WEAPON_UPGRADES = 3318, MISSILE_OPS = 3319;
const HERON = 605, VENTURE = 32880, RETRIEVER = 17478;
const PROBE_LAUNCHER = 17938, CORE_PROBE = 30013, RELIC_I = 22177, RELIC_II = 30832, DATA_I = 22175;
const HOBGOBLIN_I = 2454, HOBGOBLIN_II = 2456, MINER_I = 483, MINER_II = 482, STRIP_MINER = 17482;
const NAMES: Record<number, string> = {
  [HERON]: 'Heron', [VENTURE]: 'Venture', [RETRIEVER]: 'Retriever', [PROBE_LAUNCHER]: 'Core Probe Launcher I', [CORE_PROBE]: 'Core Scanner Probe I',
  [RELIC_I]: 'Relic Analyzer I', [RELIC_II]: 'Relic Analyzer II', [DATA_I]: 'Data Analyzer I', [HOBGOBLIN_I]: 'Hobgoblin I', [HOBGOBLIN_II]: 'Hobgoblin II',
  [MINER_I]: 'Miner I', [MINER_II]: 'Miner II', [STRIP_MINER]: 'Strip Miner I',
};
const nameOf = (id: number) => NAMES[id] ?? `Type ${id}`;

const STATION = 60003760;
const at = (itemId: number, typeId: number, locationId: number, flag: string, qty = 1, singleton = true): Asset => ({
  itemId, typeId, qty, locationId, locationType: locationId === STATION ? 'station' : 'item', locationFlag: flag, isSingleton: singleton, isBpc: false,
});
const ASSETS: Asset[] = [
  at(1, HERON, STATION, 'Hangar'),
  at(11, PROBE_LAUNCHER, 1, 'HiSlot0'),
  at(12, CORE_PROBE, 1, 'HiSlot0', 8, false),
  at(13, DATA_I, 1, 'MedSlot1'),
  at(14, RELIC_II, 1, 'MedSlot0'),
  at(15, HOBGOBLIN_II, 1, 'DroneBay', 2, false),
  at(16, RELIC_I, 1, 'Cargo', 1, false),
  at(2, VENTURE, STATION, 'Hangar', 2, false),
  at(3, RETRIEVER, STATION, 'Hangar'),
  at(31, STRIP_MINER, 3, 'HiSlot0'),
];
const SHIP_NAMES = { 1: 'Shovel' };

const row = (skillId: number, level: number, active = level): SkillRow => ({ skillId, level, active, sp: spForLevel(d.skills.get(skillId)!.rank, level) });
/** An Omega explorer who also trained a barge: every requirement of the fixture fleet is met. */
const OMEGA: SkillRow[] = [
  row(SPACESHIP, 4), row(CALDARI_FRIGATE, 3), row(SCIENCE, 4), row(ASTROMETRICS, 3), row(ARCHAEOLOGY, 5), row(HACKING, 3),
  row(DRONES, 5), row(LIGHT_DRONES, 5), ...d.items.get(HOBGOBLIN_II)!.reqs.filter(([id]) => id !== DRONES && id !== LIGHT_DRONES).map(([id, l]) => row(id, l)),
  row(MINING, 4), row(ASTROGEOLOGY, 3), row(MINING_BARGE, 1), row(MINING_FRIGATE, 1),
];

const fleet = reconstructFleet(ASSETS, d, nameOf, SHIP_NAMES);
const heron = fleet.find((f) => f.typeId === HERON)!;
const venture = fleet.find((f) => f.typeId === VENTURE)!;
const retriever = fleet.find((f) => f.typeId === RETRIEVER)!;

describe('fleet from assets', () => {
  it('finds every ship, sorted by hull, with its place', () => {
    expect(fleet.map((f) => f.hull)).toEqual(['Heron', 'Retriever', 'Venture']);
    expect(heron).toMatchObject({ itemId: 1, name: 'Shovel', assembled: true, locationId: STATION, inside: 'ангар', unknown: [] });
    expect(venture).toMatchObject({ assembled: false, qty: 2, name: null });
    expect(Object.values(venture.slots).flat()).toEqual([]);
  });

  it('puts modules in slot order with the loaded charge, drones and cargo apart', () => {
    expect(heron.slots.hi).toEqual([expect.objectContaining({ typeId: PROBE_LAUNCHER, charge: { typeId: CORE_PROBE, name: 'Core Scanner Probe I', qty: 8 } })]);
    expect(heron.slots.med.map((m) => m.typeId)).toEqual([RELIC_II, DATA_I]);
    expect(heron.drones).toEqual([expect.objectContaining({ typeId: HOBGOBLIN_II, qty: 2 })]);
    expect(heron.cargo).toEqual([expect.objectContaining({ typeId: RELIC_I, name: 'Relic Analyzer I' })]);
  });

  it('follows a ship inside another ship and marks items it cannot identify', () => {
    const nested = reconstructFleet([...ASSETS, at(4, VENTURE, 3, 'Cargo'), at(41, 999_999_999, 4, 'Cargo')], d, nameOf, SHIP_NAMES);
    const inner = nested.find((f) => f.itemId === 4)!;
    expect(inner).toMatchObject({ inside: 'Retriever', locationId: STATION, unknown: [999_999_999] });
    expect(nested.find((f) => f.itemId === 3)!.cargo).toEqual([expect.objectContaining({ typeId: VENTURE, name: 'Venture (усередині 1)' })]);
    expect(shipReadiness(inner, OMEGA, d, 'omega').readiness).toBe('nodata');
  });

  it('survives a cycle in broken asset data', () => {
    const loop = [at(5, VENTURE, 6, 'Cargo'), at(6, VENTURE, 5, 'Cargo')];
    expect(reconstructFleet(loop, d, nameOf)).toHaveLength(2);
  });
});

describe('skills per scenario', () => {
  it('uses active levels now, trained on Omega and Alpha-capped on Alpha', () => {
    const skills = [row(ARCHAEOLOGY, 5, 3), row(MINING_BARGE, 1, 0)];
    expect(levelsFor(skills, d, 'current')(ARCHAEOLOGY)).toBe(3);
    expect(levelsFor(skills, d, 'omega')(ARCHAEOLOGY)).toBe(5);
    expect(levelsFor(skills, d, 'alpha')(ARCHAEOLOGY)).toBe(3);
    expect(levelsFor(skills, d, 'alpha')(MINING_BARGE)).toBe(0);
    expect(levelsFor(skills, d, 'alpha')(HACKING)).toBe(0);
  });

  it('tells a missing skill from a level Alpha switches off', () => {
    const skills = [row(ARCHAEOLOGY, 5)];
    const alpha = levelsFor(skills, d, 'alpha');
    const trained = levelsFor(skills, d, 'omega');
    const [lvl = null, missing] = unmet([[ARCHAEOLOGY, 5], [HACKING, 1]], alpha, trained, d, 'alpha');
    expect(lvl).toMatchObject({ kind: 'level', typeId: ARCHAEOLOGY });
    expect(lvl?.text).toContain('Alpha дає лише 3');
    expect(missing).toMatchObject({ kind: 'skill', typeId: HACKING });
    const [barge] = unmet([[MINING_BARGE, 1]], levelsFor([row(MINING_BARGE, 1)], d, 'alpha'), levelsFor([row(MINING_BARGE, 1)], d, 'omega'), d, 'alpha');
    expect(barge?.text).toContain('лише для Omega');
  });
});

describe('readiness', () => {
  it('is ready on Omega when every requirement is met', () => {
    const r = shipReadiness(heron, OMEGA, d, 'omega');
    expect(r.readiness).toBe('ready');
    expect(r.reasons).toEqual([]);
    expect(r.modules.map((m) => m.slot)).toEqual(['hi', 'charge', 'med', 'med', 'drone']);
    expect(r.resources).toMatchObject({ complete: true, turrets: { used: 0, output: 2 } });
  });

  it('needs a refit on Alpha when a module needs a level above the Alpha limit', () => {
    const r = shipReadiness(heron, OMEGA, d, 'alpha');
    expect(r.readiness).toBe('refit');
    const bad = r.modules.filter((m) => !m.ok).map((m) => m.item.typeId);
    expect(bad).toContain(RELIC_II);
    expect(bad).not.toContain(DATA_I);
    expect(r.reasons.find((x) => x.typeId === ARCHAEOLOGY)?.kind).toBe('level');
  });

  it('is limited when only drones or charges fail', () => {
    const noDrones = OMEGA.map((s) => (s.skillId === LIGHT_DRONES ? row(LIGHT_DRONES, 1) : s));
    const r = shipReadiness(heron, noDrones, d, 'omega');
    expect(r.readiness).toBe('limited');
    expect(r.reasons.every((x) => x.kind === 'drone')).toBe(true);
  });

  it('is unavailable when the hull needs an Omega skill', () => {
    const r = shipReadiness(retriever, OMEGA, d, 'alpha');
    expect(r.readiness).toBe('unavailable');
    expect(r.reasons[0]?.text).toMatch(/^Корпус: Mining Barge 1/);
    expect(shipReadiness(retriever, OMEGA, d, 'omega').readiness).toBe('ready');
  });

  it('uses the current active levels for the current clone', () => {
    const lapsed = OMEGA.map((s) => (s.skillId === ARCHAEOLOGY ? { ...s, active: 3 } : s));
    expect(shipReadiness(heron, lapsed, d, 'current').readiness).toBe('refit');
    expect(shipReadiness(heron, lapsed, d, 'omega').readiness).toBe('ready');
  });

  it('says when data is missing instead of guessing', () => {
    expect(shipReadiness(heron, [], d, 'omega')).toMatchObject({ readiness: 'nodata', resources: null });
    expect(shipReadiness({ ...heron, typeId: 999_999_999 }, OMEGA, d, 'omega').readiness).toBe('nodata');
    const packaged = shipReadiness(venture, OMEGA, d, 'alpha');
    // A packaged hull can be flown but has no fit: never "ready" for deployment.
    expect(packaged).toMatchObject({ readiness: 'hull', resources: null, modules: [] });
    expect(packaged.reasons.map((x) => x.text)).toEqual(['Корабель запакований: оцінено лише корпус, фіту немає.']);
  });
});

describe('fitting resources', () => {
  it('adds CPU Management to the output and flags an overfit', () => {
    const ship = d.ships.get(VENTURE)!;
    const miners = [MINER_II, MINER_II, MINER_II, MINER_II].map((id) => d.items.get(id));
    const none = fitResources(ship, miners, () => 0, d);
    expect(none.cpu).toEqual({ used: 320, output: 240 });
    expect(none.turrets).toEqual({ used: 4, output: 2 });
    const skilled = fitResources(ship, miners, (id) => (id === CPU_MANAGEMENT ? 5 : 0), d);
    expect(skilled.cpu.output).toBeCloseTo(300);
    expect(fitResources(ship, [...miners, undefined], () => 0, d).complete).toBe(false);
  });

  it('reports an overfit: a limitation now, a refit in a projection the model covers fully', () => {
    const over = { ...venture, assembled: true, qty: 1, slots: { ...venture.slots, hi: [1, 2, 3, 4].map((i) => ({ itemId: 100 + i, typeId: MINER_II, name: 'Miner II', qty: 1, flag: `HiSlot${i}` })) } };
    const now = shipReadiness(over, OMEGA, d, 'current');
    expect(now.readiness).toBe('limited');
    expect(now.reasons.find((x) => x.kind === 'fitting')?.text).toMatch(/^CPU: потрібно 320, корабель дає 240/);
    expect(shipReadiness(over, OMEGA, d, 'omega').readiness).toBe('refit');
  });

  it('counts module cost reductions from skills, as Weapon Upgrades does for launchers', () => {
    const ship = d.ships.get(VENTURE)!;
    const launcher = [...d.items.values()].find((i) => i.hardpoint === 'launcher' && i.cpu > 0 && i.reqs.some(([r]) => r === MISSILE_OPS))!;
    const plain = fitResources(ship, [launcher], () => 0, d);
    expect(plain.cpu.used).toBeCloseTo(launcher.cpu);
    const wu = fitResources(ship, [launcher], (id) => (id === WEAPON_UPGRADES ? 5 : 0), d);
    // Weapon Upgrades: −5% CPU per level for modules that require Missile Launcher Operation (SDE dogma).
    expect(wu.cpu.used).toBeCloseTo(launcher.cpu * 0.75);
    expect(wu.applied.some((a) => a.startsWith('Weapon Upgrades 5'))).toBe(true);
  });

  it('counts modules that raise output, as a Co-Processor does', () => {
    const ship = d.ships.get(VENTURE)!;
    const cop = [...d.items.values()].find((i) => (d.fitMods.get(i.id) ?? []).some((m) => m.target === 'ship' && m.attr === 'cpuOutput' && m.op === 4))!;
    const mul = d.fitMods.get(cop.id)!.find((m) => m.attr === 'cpuOutput')!.value;
    expect(fitResources(ship, [cop], () => 0, d).cpu.output).toBeCloseTo(240 * mul);
  });

  it('projects trained levels and explains temporary ones from Expert Systems', () => {
    const boosted = OMEGA.map((s) => s);
    boosted.push({ skillId: CPU_MANAGEMENT, level: 4, active: 5, sp: 0 });
    const now = fitResources(d.ships.get(VENTURE)!, [], levelsFor(boosted, d, 'current'), d);
    const omega = fitResources(d.ships.get(VENTURE)!, [], levelsFor(boosted, d, 'omega'), d);
    expect(now.cpu.output).toBeCloseTo(240 * 1.25);
    expect(omega.cpu.output).toBeCloseTo(240 * 1.2);
    const r = shipReadiness({ ...venture, assembled: true, qty: 1 }, boosted, d, 'omega');
    expect(r.notes.join(' ')).toMatch(/CPU Management: активний 5, вивчено 4/);
  });

  it('merges identical warnings and drone stacks', () => {
    expect(aggregateReasons([{ kind: 'drone', text: 'A' }, { kind: 'drone', text: 'A' }, { kind: 'drone', text: 'B' }]).map((x) => x.text)).toEqual(['A (×2)', 'B']);
    const items = aggregateItems([{ itemId: 1, typeId: 5, name: 'X', qty: 2, flag: 'DroneBay' }, { itemId: 2, typeId: 5, name: 'X', qty: 3, flag: 'DroneBay' }]);
    expect(items).toHaveLength(1);
    expect(items[0]!.qty).toBe(5);
  });
});

describe('Alpha replacements', () => {
  it('offers usable modules and drones of the same group, checked items first', () => {
    const price = (id: number) => (id === RELIC_I ? 12_345 : null);
    const s = refitSuggestions(heron, OMEGA, d, nameOf, price);
    const relic = s.find((x) => x.replace.typeId === RELIC_II)!;
    expect(relic.slot).toBe('med');
    // Same group, different job: a data analyzer never replaces a relic analyzer.
    expect(relic.candidates.map((c) => c.typeId)).not.toContain(DATA_I);
    expect(relic.candidates.length).toBeGreaterThan(0);
    expect(relic.candidates.length).toBeLessThanOrEqual(5);
    const one = relic.candidates.find((c) => c.typeId === RELIC_I)!;
    expect(one).toMatchObject({ validated: true, price: 12_345 });
    for (const c of relic.candidates) for (const [id, l] of d.items.get(c.typeId)!.reqs) expect(levelsFor(OMEGA, d, 'alpha')(id)).toBeGreaterThanOrEqual(l);
    const drone = s.find((x) => x.replace.typeId === HOBGOBLIN_II);
    if (drone) expect(drone.candidates.map((c) => c.typeId)).toContain(HOBGOBLIN_I);
  });

  it('offers nothing for a hull Alpha cannot fly', () => {
    expect(refitSuggestions(retriever, OMEGA, d, nameOf)).toEqual([]);
  });
});

describe('owned dependents', () => {
  it('lists owned ships and modules that need a skill above its Alpha limit', () => {
    const dep = ownedDependents(fleet, d);
    expect(dep.get(MINING_BARGE)).toEqual(['Retriever']);
    expect(dep.get(ARCHAEOLOGY)).toEqual(['Relic Analyzer II (Heron «Shovel»)']);
    expect(dep.has(HACKING)).toBe(false);
  });
});

describe('exports', () => {
  it('writes EFT only for an assembled, fully known ship', () => {
    const eft = toEft(heron, d)!;
    const ship = d.ships.get(HERON)!;
    const blocks = eft.split('\n\n');
    expect(blocks[0]).toBe('[Heron, Shovel]');
    expect(blocks[1]!.split('\n')).toEqual(Array(ship.lo).fill('[Empty Low slot]'));
    expect(blocks[2]!.split('\n').slice(0, 2)).toEqual(['Relic Analyzer II', 'Data Analyzer I']);
    expect(blocks[2]!.split('\n')).toHaveLength(ship.med);
    expect(blocks[3]!.split('\n')[0]).toBe('Core Probe Launcher I, Core Scanner Probe I');
    expect(eft).toContain('Hobgoblin II x2');
    expect(eft).toContain('Relic Analyzer I x1');
    expect(toEft(venture, d)).toBeNull();
    expect(toEft({ ...heron, unknown: [1] }, d)).toBeNull();
  });

  it('writes text and Markdown with readiness and restrictions', () => {
    const alpha = shipReadiness(heron, OMEGA, d, 'alpha');
    const text = toText(heron, alpha, 'Alpha');
    expect(text.split('\n').slice(0, 4)).toEqual(['SHIP: Shovel', 'Hull: Heron', 'Clone compatibility: Alpha', 'Readiness: REFIT REQUIRED']);
    expect(text).toContain('RESTRICTIONS');
    expect(toText(venture, null, 'Omega')).toContain('Packaged hull x2: no fitting');
    const md = toMarkdown(heron, [shipReadiness(heron, OMEGA, d, 'omega'), alpha], refitSuggestions(heron, OMEGA, d, nameOf));
    expect(md).toContain('## Shovel (Heron)');
    expect(md).toContain('- Як Omega: **READY**');
    expect(md).toContain('- Як Alpha: **REFIT REQUIRED**');
    expect(md).toMatch(/- Relic Analyzer II → .*Relic Analyzer I \(перевірено\)/);
  });

  it('hides places in JSON on request', () => {
    const rs = [shipReadiness(heron, OMEGA, d, 'alpha')];
    const open = fleetJson(heron, rs, [], false);
    expect(open).toMatchObject({ locationId: STATION, inside: 'ангар', completeness: { assembled: true, unknownItems: 0 } });
    expect(open.readiness.alpha?.status).toBe('refit');
    const hidden = fleetJson(heron, rs, [], true);
    expect(hidden).not.toHaveProperty('locationId');
    expect(hidden).not.toHaveProperty('inside');
    expect(JSON.parse(JSON.stringify(hidden)).slots.hi[0].charge.typeId).toBe(CORE_PROBE);
  });
});

describe('fleet export', () => {
  it('builds a report and leaves places out on request', async () => {
    const { fleetReport } = await import('../src/ui/reports/fleet');
    const { buildReport, reportJson } = await import('../src/core/report');
    const rows = fleet.map((fit) => ({ fit, place: 'Jita IV - Moon 4', rs: { current: shipReadiness(fit, OMEGA, d, 'current'), alpha: shipReadiness(fit, OMEGA, d, 'alpha'), omega: shipReadiness(fit, OMEGA, d, 'omega') } }));
    const sel = { row: rows[0]!, refits: refitSuggestions(heron, OMEGA, d, nameOf) };
    const hidden = buildReport({ ...fleetReport(rows, sel, 1, 1, 'Jita', true, d.builtAt), character: null }, { now: 1, timezone: 'UTC', anonymize: false });
    expect(reportJson(hidden)).not.toContain('Jita IV');
    const ships = hidden.sections.find((s) => s.title === 'Кораблі')!.tables![0]!;
    expect(ships.rows.map((r) => r[0])).toEqual(['Heron', 'Retriever', 'Venture']);
    expect(ships.rows[1]).toEqual(['Retriever', null, 'зібраний', 'READY', 'UNAVAILABLE', 'READY']);
    const shown = buildReport({ ...fleetReport(rows, null, 1, null, 'Jita', false, d.builtAt), character: null }, { now: 1, timezone: 'UTC', anonymize: false });
    expect(reportJson(shown)).toContain('Jita IV');
  });
});

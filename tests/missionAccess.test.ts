// Standings and the fitted ship below are made up; agents, charges and drones come from the SDE builds.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentAccess } from '../src/core/missions/access';
import { chargesFor, dronesFor, fitness, missionAdvice, readCombat, shipPrep } from '../src/core/missions/prep';
import { readMissionData } from '../src/core/missions/data';
import type { ShipFit } from '../src/core/fleet';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'));
const combat = readCombat(json('combat.json'));
const missions = readMissionData(json('missions.json'));
const agent = { id: 1, level: 4, corporationId: 10, factionId: 100 };

describe('agent access', () => {
  it('needs 5.00 for level 4 and takes the best of agent, corporation and faction', () => {
    expect(agentAccess(agent, [{ fromId: 10, fromType: 'npc_corp', standing: 5.1 }], 'omega')).toMatchObject({ status: 'open', effective: 5.1, from: 'corporation', required: 5 });
    expect(agentAccess(agent, [{ fromId: 100, fromType: 'faction', standing: 4.99 }, { fromId: 1, fromType: 'agent', standing: 2 }], 'omega')).toMatchObject({ status: 'standing', effective: 4.99, from: 'faction' });
  });
  it('is blocked when any of the three is -2.00 or lower', () => {
    expect(agentAccess(agent, [{ fromId: 10, fromType: 'npc_corp', standing: 8 }, { fromId: 100, fromType: 'faction', standing: -2 }], 'omega').status).toBe('blocked');
    expect(agentAccess({ ...agent, level: 1 }, [{ fromId: 100, fromType: 'faction', standing: -5 }], 'alpha').status).toBe('open');
  });
  it('keeps Alpha clones to level 3 and says the clone state is the player\'s own', () => {
    const a = agentAccess(agent, [{ fromId: 10, fromType: 'npc_corp', standing: 9 }], 'alpha');
    expect(a.status).toBe('clone');
    expect(a.notes[0]).toContain('ESI');
    expect(agentAccess({ ...agent, level: 3 }, [{ fromId: 10, fromType: 'npc_corp', standing: 3 }], 'alpha').status).toBe('open');
  });
  it('is unknown without standings, except level 1', () => {
    expect(agentAccess(agent, null, 'omega').status).toBe('unknown');
    expect(agentAccess({ ...agent, level: 1 }, null, 'omega').status).toBe('open');
    expect(agentAccess({ ...agent, level: 2 }, [], 'omega')).toMatchObject({ status: 'standing', effective: 0 });
  });
});

describe('preparation', () => {
  const kinetic = ['kinetic', 'thermal'] as const;
  it('rates damage profiles by the wanted types', () => {
    expect(fitness({ em: 0, thermal: 0, kinetic: 10, explosive: 0 }, kinetic)).toBe(1);
    expect(fitness({ em: 0, thermal: 10, kinetic: 0, explosive: 0 }, kinetic)).toBe(0.5);
    expect(fitness({ em: 10, thermal: 0, kinetic: 0, explosive: 0 }, kinetic)).toBe(0);
  });
  it('suggests charges the weapon takes, best damage first', () => {
    const hml = [...combat.weapons.values()].find((w) => w.name === 'Heavy Missile Launcher II')!;
    const picks = chargesFor(hml.id, kinetic, combat);
    expect(picks[0]!.name).toMatch(/Scourge/);
    expect(picks.every((p) => /Heavy Missile/.test(p.name))).toBe(true);
    expect(chargesFor(-1, kinetic, combat)).toEqual([]);
  });
  it('suggests drones of the right damage type and owned ones first', () => {
    const hornet = [...combat.drones.values()].find((d) => d.name === 'Hornet I')!;
    const list = dronesFor(['kinetic'], combat, new Map([[hornet.id, 5]]));
    expect(list[0]!.name).toBe('Hornet I');
    expect(list.every((d) => d.fitness >= 0.5)).toBe(true);
  });
  it('turns the known EWAR of a real mission into advice', () => {
    const blockade = missions.byId.get('the-blockade-l4-angel-cartel')!;
    const advice = missionAdvice(blockade).map((a) => a.title);
    expect(advice).toEqual(expect.arrayContaining(['Опір', 'Шкода', 'Варп', 'Швидкість', 'Сигнатура']));
  });
  it('checks the loaded charge of a fitted ship against the mission', () => {
    const hml = [...combat.weapons.values()].find((w) => w.name === 'Heavy Missile Launcher II')!;
    const inferno = [...combat.charges.values()].find((c) => c.name === 'Inferno Heavy Missile')!;
    const fit = {
      itemId: 1, typeId: 24698, hull: 'Drake', name: null, assembled: true, qty: 1, locationId: 0, inside: '', unknown: [], cargo: [], bays: {}, drones: [],
      slots: { hi: [1, 2].map((n) => ({ itemId: n, typeId: hml.id, name: hml.name, qty: 1, flag: `HiSlot${n}`, charge: { typeId: inferno.id, name: inferno.name, qty: 30 } })), med: [], lo: [], rig: [], sub: [] },
    } as ShipFit;
    const p = shipPrep(fit, { ...missions.missions[0]!, damageToDeal: ['kinetic'] }, combat, new Map());
    expect(p.weapons).toHaveLength(1);
    expect(p.weapons[0]).toMatchObject({ count: 2, loaded: { name: 'Inferno Heavy Missile' } });
    expect(p.notes.some((n) => n.text.includes('Scourge'))).toBe(true);
    expect(p.notes.at(-1)!.text).toContain('не гарантує');
  });
});

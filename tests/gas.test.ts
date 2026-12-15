import { describe, expect, it } from 'vitest';
import { SOURCES } from '../src/core/intel/common';
import { findGasSites, GAS_SITES } from '../src/core/intel/gas';
import { searchReference } from '../src/core/intel/search';
import { GAS_HARVESTERS, GAS_SCOOPS, GASES, gasModulesFor, gasYield, MINING_SHIPS, planSite } from '../src/core/mining';

const ship = (name: string) => MINING_SHIPS.find((s) => s.name === name)!;
const scoop = (name: string) => GAS_SCOOPS.find((m) => m.name === name)!;

describe('gas sites', () => {
  it('have unique ids, known gases and a source', () => {
    expect(new Set(GAS_SITES.map((s) => s.id)).size).toBe(GAS_SITES.length);
    for (const s of GAS_SITES) {
      expect(SOURCES[s.source], s.name).toBeDefined();
      for (const c of s.clouds) expect(GASES.some((g) => g.id === c.typeId), s.name).toBe(true);
    }
    expect(GAS_SITES.filter((s) => s.kind === 'fullerite')).toHaveLength(9);
  });
  it('take the smaller size where the source contradicts itself', () => {
    const glistening = GAS_SITES.find((s) => s.name === 'Glistening Nebula')!;
    expect(glistening.units).toBe(3000);
    expect(glistening.conflict).not.toBeNull();
    expect(GAS_SITES.find((s) => s.name === 'Pale Nebula')!.units).toBeNull();
  });
  it('mark every wormhole reservoir as dangerous and harmless nebulae as calm', () => {
    for (const s of GAS_SITES.filter((x) => x.kind === 'fullerite')) expect(s.threat).toBe('danger');
    expect(GAS_SITES.find((s) => s.name === 'Bright Nebula')!.threat).toBe('calm');
  });
  it('are found by the scanner name and by region', () => {
    expect(findGasSites('Vital Core Reservoir').map((s) => s.name)).toEqual(['Vital Core Reservoir']);
    expect(findGasSites('Feythabolis').length).toBeGreaterThan(1);
    expect(searchReference('Bright Nebula').other.some((h) => h.kind === 'Газовий сайт' && h.focus === 'Bright Nebula')).toBe(true);
  });
});

describe('gas yield', () => {
  it('fits scoops on frigates and harvesters on barges only', () => {
    expect(gasModulesFor(ship('Venture'))).toEqual(GAS_SCOOPS);
    expect(gasModulesFor(ship('Retriever'))).toEqual(GAS_HARVESTERS);
  });
  it('applies the role yield bonus and the skill cycle reduction', () => {
    const v = ship('Venture');
    const m = scoop('Gas Cloud Scoop I');
    const y = gasYield({ ship: v, module: m, count: 2, skills: { 'Gas Cloud Harvesting': 2, 'Mining Frigate': 4 } });
    expect(y.perCycle).toBeCloseTo(m.amount * 2);
    expect(y.cycle).toBeCloseTo(m.cycle * 0.8);
    expect(y.perHour).toBeCloseTo((2 * y.perCycle * 3600) / y.cycle);
    expect(y.share).toBe(1);
  });
  it('allows one module per skill level', () => {
    const y = gasYield({ ship: ship('Venture'), module: scoop('Gas Cloud Scoop I'), count: 5, skills: { 'Gas Cloud Harvesting': 1 } });
    expect(y).toMatchObject({ count: 1, limit: 1 });
  });
  it('counts residue as gas that leaves the cloud', () => {
    const y = gasYield({ ship: ship('Venture'), module: scoop("'Crop' Gas Cloud Scoop"), count: 1, skills: { 'Gas Cloud Harvesting': 1 } });
    expect(y.share).toBeCloseTo(1 / 3);
    expect(y.drainPerHour).toBeCloseTo(y.perHour * 3);
  });
  it('harvests the dearest cloud first and stops at the time limit', () => {
    const y = { perHour: 600, drainPerHour: 600, share: 1 };
    const plan = planSite([{ typeId: 1, m3: 600, iskPerM3: 10 }, { typeId: 2, m3: 600, iskPerM3: 100 }], y, 30);
    expect(plan).toMatchObject({ minutes: 120, m3: 1200, m3InTime: 300, value: 66_000, valueInTime: 30_000, unpriced: 0 });
  });
});
